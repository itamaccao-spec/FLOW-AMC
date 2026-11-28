/** Mã chấm công (mã máy chấm công của từng nhân sự) */
const {
  EMP_FROM, ah, can, httpError, inScope, need, query, scopeSql, validate, z,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ===================== MÃ CHẤM CÔNG (mã máy chấm công của từng nhân sự) ===================== */
  router.get('/timesheet-codes', need('attendance', 'view'), ah(async (req, res) => {
    const params = [];
    const where = [scopeSql(req.user, can(req.user, 'attendance', 'view'), params), `u.username <> 'admin'`, `COALESCE(p.work_status,'working') <> 'resigned'`];
    const { rows } = await query(`SELECT u.id, u.full_name, u.employee_code, u.position, d.name AS department_name, c.name AS company_name,
         p.office, p.timesheet_code, p.hire_date ${EMP_FROM} WHERE ${where.join(' AND ')} ORDER BY p.office NULLS LAST, u.full_name`, params);
    res.json({ rows, can_edit: !!can(req.user, 'attendance', 'edit') });
  }));
  router.put('/timesheet-codes/:uid(\\d+)', need('attendance', 'edit'), ah(async (req, res) => {
    const b = validate(z.object({ code: z.string().trim().max(60).nullable() }), req.body);
    const uid = Number(req.params.uid);
    const { rows: [t] } = await query(`SELECT u.id, u.company_id, u.department_id, p.office FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE u.id = $1`, [uid]);
    if (!t || !inScope(req.user, can(req.user, 'attendance', 'edit'), t)) throw httpError(404, 'Không tìm thấy nhân sự');
    const code = b.code || null;
    if (code) {
      const { rows: dup } = await query(`SELECT u.full_name FROM employee_profiles p JOIN users u ON u.id = p.user_id
         WHERE lower(p.timesheet_code) = lower($1) AND p.user_id <> $2 AND COALESCE(p.office,'') = COALESCE($3,'') AND COALESCE(p.work_status,'working') <> 'resigned'`, [code, uid, t.office]);
      if (dup.length) throw httpError(409, `Mã ${code} đã gán cho ${dup[0].full_name}${t.office ? ` (cùng văn phòng ${t.office})` : ''}`);
    }
    await query(`INSERT INTO employee_profiles(user_id, timesheet_code) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET timesheet_code = EXCLUDED.timesheet_code, updated_at = NOW()`, [uid, code]);
    res.json({ ok: true });
  }));
};
