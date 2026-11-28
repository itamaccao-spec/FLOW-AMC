/** Nghỉ phép: đăng ký, duyệt, quỹ phép, đồng bộ chấm công */
const {
  LEAVE, ROLE_RANK, addDays, ah, can, fmt, getSettings, guard, httpError, inScope, intOpt,
  leaveBalance, loadEmp, notify, query, scopeSql, today, tx, validate, z,
} = require('./_shared');

const LEAVE_CODE = { annual: 'leave', sick: 'leave', wedding: 'leave', funeral: 'leave', maternity: 'leave', unpaid: 'unpaid', business: 'business', remote: 'remote', other: 'leave' };
/** Số ngày công trong khoảng (bỏ Chủ nhật; thứ 7 tính theo cấu hình) */
function workDays(from, to, half, sat) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow === 0) continue;
    n += dow === 6 ? sat : 1;
  }
  if (half !== 'full' && from === to) n = Math.min(n, 0.5);
  return n;
}
const leaveSchema = z.object({
  leave_type: z.enum(Object.keys(LEAVE)), from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  half: z.enum(['full', 'morning', 'afternoon']).default('full'), reason: z.string().trim().min(1, 'Nhập lý do').max(2000), handover_to: intOpt,
  user_id: intOpt, // HCNS tạo hộ
});
async function leaveApprovers(u) {
  // trưởng phòng; nếu người xin là trưởng phòng -> GĐ công ty; GĐ công ty -> Ban TGĐ
  const role = u.role;
  const q = role === 'employee' ? [`department_id = $1 AND role = 'manager'`, u.department_id]
    : role === 'manager' ? [`company_id = $1 AND role = 'company_director'`, u.company_id] : [`role = 'group_director' AND $1::int IS NOT NULL`, 1];
  const mgr = (await query(`SELECT direct_manager_id FROM employee_profiles WHERE user_id=$1`, [u.id])).rows[0]?.direct_manager_id;
  const ids = (await query(`SELECT id FROM users WHERE is_active AND ${q[0]}`, [q[1]])).rows.map((r) => r.id);
  return [...new Set([mgr, ...ids].filter((x) => x && x !== u.id))];
}
async function syncLeaveAttendance(c, l, actorId) {
  const s = await getSettings();
  const sat = Number(s.work_saturday ?? 0.5);
  for (let d = l.from_date; d <= l.to_date; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow === 0 || (dow === 6 && !sat)) continue;
    const code = l.half !== 'full' ? 'half' : LEAVE_CODE[l.leave_type];
    const value = ['business', 'remote'].includes(l.leave_type) ? (dow === 6 ? sat : 1) : l.half !== 'full' ? 0.5 : 0;
    await c.query(`INSERT INTO attendance(user_id, work_date, code, work_value, note, source, updated_by) VALUES ($1,$2,$3,$4,$5,'leave',$6)
                   ON CONFLICT (user_id, work_date) DO UPDATE SET code=EXCLUDED.code, work_value=EXCLUDED.work_value, note=EXCLUDED.note, source='leave', updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
    [l.user_id, d, code, value, LEAVE[l.leave_type], actorId]);
  }
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/leave', ah(async (req, res) => {
    const params = [];
    const where = [];
    if (req.query.mine === '1') { params.push(req.user.id); where.push(`l.user_id = $1`); }
    else {
      const sc = can(req.user, 'leave', 'view');
      where.push(scopeSql(req.user, sc, params));
    }
    const add = (cond, v) => { params.push(v); where.push(cond.replace('?', `$${params.length}`)); };
    if (req.query.status) add('l.status = ?', req.query.status);
    if (req.query.month) { add(`to_char(l.from_date,'YYYY-MM') <= ?`, req.query.month); add(`to_char(l.to_date,'YYYY-MM') >= ?`, req.query.month); }
    if (req.query.department_id) add('u.department_id = ?', req.query.department_id);
    const { rows } = await query(
      `SELECT l.*, u.full_name, u.employee_code, u.role, u.company_id, u.department_id, d.name AS department_name, a.full_name AS approver_name, h.full_name AS handover_name
         FROM leave_requests l JOIN users u ON u.id = l.user_id LEFT JOIN departments d ON d.id = u.department_id
         LEFT JOIN users a ON a.id = l.approver_id LEFT JOIN users h ON h.id = l.handover_to
        WHERE ${where.join(' AND ')} ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.from_date DESC LIMIT 1000`, params);
    const apSc = can(req.user, 'leave', 'approve');
    res.json({
      items: rows.map((r) => ({ ...r, type_label: LEAVE[r.leave_type], can_approve: r.status === 'pending' && r.user_id !== req.user.id && inScope(req.user, apSc, { id: r.user_id, company_id: r.company_id, department_id: r.department_id }) && (req.user.role === 'admin' || ROLE_RANK[r.role] < ROLE_RANK[req.user.role] || apSc === 'group' || apSc === 'company') })),
      balance: await leaveBalance(req.user.id),
      types: LEAVE,
    });
  }));
  router.post('/leave', ah(async (req, res) => {
    const b = validate(leaveSchema, req.body);
    if (b.to_date < b.from_date) throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
    let target = req.user;
    if (b.user_id && b.user_id !== req.user.id) {
      target = await loadEmp(b.user_id);
      guard(req.user, 'leave', 'edit', target);
    }
    const s = await getSettings();
    const days = workDays(b.from_date, b.to_date, b.half, Number(s.work_saturday ?? 0.5));
    if (days <= 0) throw httpError(400, 'Khoảng thời gian không có ngày làm việc');
    const dup = (await query(`SELECT 1 FROM leave_requests WHERE user_id=$1 AND status IN ('pending','approved') AND from_date <= $3 AND to_date >= $2`, [target.id, b.from_date, b.to_date])).rows[0];
    if (dup) throw httpError(409, 'Đã có đơn nghỉ trùng thời gian');
    if (b.leave_type === 'annual') {
      const bal = await leaveBalance(target.id, b.from_date.slice(0, 4));
      if (days > bal.remain) throw httpError(400, `Không đủ phép năm (còn ${bal.remain} ngày, xin ${days} ngày) – hãy chọn "Nghỉ không lương" cho phần vượt`);
    }
    const { rows } = await query(
      `INSERT INTO leave_requests(user_id, company_id, department_id, leave_type, from_date, to_date, half, days, reason, handover_to)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [target.id, target.company_id, target.department_id, b.leave_type, b.from_date, b.to_date, b.half, days, b.reason, b.handover_to]);
    await notify(await leaveApprovers(target), `${target.full_name} xin ${LEAVE[b.leave_type].toLowerCase()} ${days} ngày (${fmt(b.from_date)}${b.to_date !== b.from_date ? ' – ' + fmt(b.to_date) : ''})`, '/hrm/leave?tab=approve');
    res.status(201).json({ id: rows[0].id, days });
  }));
  router.post('/leave/:lid(\\d+)/:action(approve|reject|cancel)', ah(async (req, res) => {
    const l = (await query(`SELECT l.*, u.role, u.full_name FROM leave_requests l JOIN users u ON u.id = l.user_id WHERE l.id=$1`, [req.params.lid])).rows[0];
    if (!l) throw httpError(404, 'Không tìm thấy đơn');
    const note = (req.body?.note || '').slice(0, 2000) || null;
    if (req.params.action === 'cancel') {
      if (l.user_id !== req.user.id && !inScope(req.user, can(req.user, 'leave', 'edit'), { id: l.user_id, company_id: l.company_id, department_id: l.department_id })) throw httpError(403, 'Không thể hủy đơn này');
      if (!['pending', 'approved'].includes(l.status)) throw httpError(400, 'Đơn đã kết thúc');
      if (l.status === 'approved' && l.from_date <= today() && l.user_id === req.user.id) throw httpError(400, 'Đơn đã duyệt và đã tới ngày nghỉ – liên hệ HCNS để hủy');
      await tx(async (c) => {
        await c.query(`UPDATE leave_requests SET status='cancelled' WHERE id=$1`, [l.id]);
        if (l.status === 'approved') await c.query(`DELETE FROM attendance WHERE user_id=$1 AND work_date BETWEEN $2 AND $3 AND source='leave'`, [l.user_id, l.from_date, l.to_date]);
      });
      return res.json({ ok: true });
    }
    if (l.status !== 'pending') throw httpError(400, 'Đơn đã được xử lý');
    if (l.user_id === req.user.id) throw httpError(403, 'Không tự duyệt đơn của mình');
    const sc = can(req.user, 'leave', 'approve');
    if (!inScope(req.user, sc, { id: l.user_id, company_id: l.company_id, department_id: l.department_id })) throw httpError(403, 'Bạn không có quyền duyệt đơn này');
    if (req.user.role !== 'admin' && sc === 'department' && ROLE_RANK[l.role] >= ROLE_RANK[req.user.role]) throw httpError(403, 'Không duyệt được đơn của cấp ngang hoặc cao hơn');
    const ok = req.params.action === 'approve';
    await tx(async (c) => {
      await c.query(`UPDATE leave_requests SET status=$1, approver_id=$2, approved_at=NOW(), approver_note=$3 WHERE id=$4`, [ok ? 'approved' : 'rejected', req.user.id, note, l.id]);
      if (ok) await syncLeaveAttendance(c, l, req.user.id);
    });
    await notify([l.user_id], `${req.user.full_name} ${ok ? 'đã duyệt' : 'từ chối'} đơn ${LEAVE[l.leave_type].toLowerCase()} ${fmt(l.from_date)}${note ? ': ' + note : ''}`, '/hrm/leave');
    res.json({ ok: true });
  }));
};
