/**
 * Báo cáo tổng hợp phòng ban: Trưởng phòng lập (tự tổng hợp từ báo cáo nhân viên) -> gửi Ban Giám đốc
 * Ban GĐ (Giám đốc công ty / Ban TGĐ tập đoàn) xem và cho ý kiến chỉ đạo.
 */
const router = require('express').Router();
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, canManage } = require('../lib/auth');
const { ah, validate, httpError, notify, directorsOf } = require('../lib/util');
const { getPeriod, periodLabel, today } = require('../lib/period');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('report'));

const TYPE_LABEL = { daily: 'ngày', weekly: 'tuần', monthly: 'tháng' };

/** Ai được lập báo cáo cho phòng: trưởng phòng của phòng đó hoặc admin */
const canAuthor = (user, deptId) => (user.role === 'manager' && user.department_id === deptId) || user.role === 'admin';
/** Ai được cho ý kiến: GĐ công ty, Ban TGĐ, admin */
const canAcknowledge = (user, companyId) =>
  ['group_director', 'admin'].includes(user.role) || (user.role === 'company_director' && user.company_id === companyId);

async function getDept(id) {
  const { rows } = await query(
    'SELECT d.*, c.name AS company_name FROM departments d JOIN companies c ON c.id = d.company_id WHERE d.id=$1',
    [id]
  );
  if (!rows[0]) throw httpError(404, 'Không tìm thấy phòng ban');
  return rows[0];
}

/** Tổng hợp số liệu tự động cho 1 phòng trong 1 kỳ */
async function aggregate(deptId, type, start, end) {
  const members = (await query(
    `SELECT u.id, u.full_name, u.position, u.role,
            r.id AS report_id, r.status, r.is_late, r.rating, r.summary, r.issues, r.proposals, r.next_plan
       FROM users u
       LEFT JOIN reports r ON r.user_id = u.id AND r.type = $2 AND r.period_start = $3 AND r.status <> 'draft'
      WHERE u.department_id = $1 AND u.is_active AND u.role IN ('employee','manager')
      ORDER BY u.role DESC, u.full_name`,
    [deptId, type, start]
  )).rows;
  const reportIds = members.filter((m) => m.report_id).map((m) => m.report_id);
  const items = reportIds.length
    ? (await query(
      `SELECT ri.report_id, ri.content, ri.result, ri.progress, ri.hours FROM report_items ri
        WHERE ri.report_id = ANY($1) ORDER BY ri.report_id, ri.sort_order`, [reportIds])).rows
    : [];
  const tasks = (await query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review')) AS open,
            COUNT(*) FILTER (WHERE status = 'done' AND completed_at::date BETWEEN $2 AND $3) AS done_in_period,
            COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review') AND due_date < CURRENT_DATE) AS overdue,
            COUNT(*) FILTER (WHERE status = 'review') AS waiting_review
       FROM tasks WHERE department_id = $1`,
    [deptId, start, end]
  )).rows[0];
  const submitted = members.filter((m) => m.report_id);
  const ratings = submitted.filter((m) => m.rating).map((m) => m.rating);
  return {
    stats: {
      members: members.length,
      submitted: submitted.length,
      approved: submitted.filter((m) => m.status === 'approved').length,
      late: submitted.filter((m) => m.is_late).length,
      missing: members.filter((m) => !m.report_id).map((m) => m.full_name),
      avg_rating: ratings.length ? +(ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2) : null,
      total_hours: +items.reduce((a, i) => a + (i.hours || 0), 0).toFixed(2),
      tasks,
    },
    members: members.map((m) => ({ ...m, items: items.filter((i) => i.report_id === m.report_id) })),
  };
}

/** Bản thảo gợi ý: tự gom nội dung báo cáo nhân viên */
router.get('/compose', ah(async (req, res) => {
  const deptId = parseInt(req.query.department_id || req.user.department_id, 10);
  const type = req.query.type || 'weekly';
  const dept = await getDept(deptId);
  if (!canManage(req.user, dept.company_id, dept.id)) throw httpError(403, 'Không có quyền');
  const p = getPeriod(type, req.query.date || today());
  const agg = await aggregate(deptId, type, p.start, p.end);
  const existing = (await query('SELECT id, status FROM department_reports WHERE department_id=$1 AND type=$2 AND period_start=$3',
    [deptId, type, p.start])).rows[0] || null;

  const join = (field) => agg.members.filter((m) => m[field]).map((m) => `- ${m.full_name}: ${m[field]}`).join('\n');
  const achievements = agg.members
    .filter((m) => m.items.length)
    .map((m) => `${m.full_name}:\n` + m.items.map((i) => `  • ${i.content}${i.result ? ' → ' + i.result : ''}${i.progress != null ? ` (${i.progress}%)` : ''}`).join('\n'))
    .join('\n');
  res.json({
    department: dept,
    period: p,
    existing,
    ...agg,
    draft: {
      summary: `${dept.name} – ${p.label}: ${agg.stats.submitted}/${agg.stats.members} nhân sự đã nộp báo cáo` +
        `${agg.stats.late ? `, ${agg.stats.late} nộp muộn` : ''}. Đầu việc: ${agg.stats.tasks.open} đang mở, ` +
        `${agg.stats.tasks.done_in_period} hoàn thành trong kỳ, ${agg.stats.tasks.overdue} quá hạn.`,
      achievements,
      issues: join('issues'),
      proposals: join('proposals'),
      next_plan: join('next_plan'),
    },
  });
}));

router.get('/', ah(async (req, res) => {
  const params = [];
  const where = [];
  const u = req.user;
  if (u.role === 'employee') throw httpError(403, 'Không có quyền');
  if (u.role === 'manager') { params.push(u.department_id); where.push(`dr.department_id = $${params.length}`); }
  else if (u.role === 'company_director') { params.push(u.company_id); where.push(`dr.company_id = $${params.length}`); }
  // Ban GĐ không thấy bản nháp
  if (u.role !== 'manager' && u.role !== 'admin') where.push(`dr.status <> 'draft'`);
  const add = (cond, val) => { params.push(val); where.push(cond.replace('?', `$${params.length}`)); };
  if (req.query.type) add('dr.type = ?', req.query.type);
  if (req.query.status) add('dr.status = ?', req.query.status);
  if (req.query.company_id) add('dr.company_id = ?', req.query.company_id);
  if (req.query.department_id) add('dr.department_id = ?', req.query.department_id);
  const { rows } = await query(
    `SELECT dr.id, dr.department_id, dr.company_id, dr.type, dr.period_start, dr.period_end, dr.status,
            dr.submitted_at, dr.acknowledged_at, dr.stats, left(dr.summary, 250) AS summary_short,
            d.name AS department_name, c.name AS company_name, u.full_name AS created_by_name,
            a.full_name AS acknowledged_by_name
       FROM department_reports dr
       JOIN departments d ON d.id = dr.department_id
       JOIN companies c ON c.id = dr.company_id
       JOIN users u ON u.id = dr.created_by
       LEFT JOIN users a ON a.id = dr.acknowledged_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY dr.period_start DESC, c.sort_order, d.sort_order
      LIMIT 300`,
    params
  );
  res.json(rows.map((r) => ({ ...r, period_label: periodLabel(r.type, r.period_start) })));
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const { rows } = await query(
    `SELECT dr.*, d.name AS department_name, c.name AS company_name, u.full_name AS created_by_name,
            a.full_name AS acknowledged_by_name
       FROM department_reports dr
       JOIN departments d ON d.id = dr.department_id
       JOIN companies c ON c.id = dr.company_id
       JOIN users u ON u.id = dr.created_by
       LEFT JOIN users a ON a.id = dr.acknowledged_by
      WHERE dr.id = $1`,
    [req.params.id]
  );
  const r = rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy báo cáo');
  if (!canManage(req.user, r.company_id, r.department_id)) throw httpError(403, 'Không có quyền');
  if (r.status === 'draft' && !canAuthor(req.user, r.department_id)) throw httpError(403, 'Báo cáo chưa được gửi');
  const agg = await aggregate(r.department_id, r.type, r.period_start, r.period_end);
  res.json({
    ...r,
    period_label: periodLabel(r.type, r.period_start),
    members: agg.members.map(({ id, full_name, position, report_id, status, is_late, rating }) =>
      ({ id, full_name, position, report_id, status, is_late, rating })),
    permissions: {
      edit: canAuthor(req.user, r.department_id) && r.status === 'draft',
      acknowledge: canAcknowledge(req.user, r.company_id) && r.status === 'submitted',
      delete: canAuthor(req.user, r.department_id) && r.status === 'draft',
    },
  });
}));

const drSchema = z.object({
  department_id: z.coerce.number().int().optional(),
  type: z.enum(['daily', 'weekly', 'monthly']).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  summary: z.string().max(50000).optional().nullable(),
  achievements: z.string().max(50000).optional().nullable(),
  issues: z.string().max(50000).optional().nullable(),
  proposals: z.string().max(50000).optional().nullable(),
  next_plan: z.string().max(50000).optional().nullable(),
  submit: z.boolean().optional().default(false),
});

async function afterSubmit(id, dept, type, start, user) {
  const targets = [...(await directorsOf(dept.company_id))];
  await notify(targets.filter((x) => x !== user.id),
    `${dept.name} gửi báo cáo ${TYPE_LABEL[type]} – ${periodLabel(type, start)}`, `/dept-reports/${id}`);
}

router.post('/', ah(async (req, res) => {
  const b = validate(drSchema, req.body);
  const deptId = b.department_id || req.user.department_id;
  if (!deptId || !b.type) throw httpError(400, 'Thiếu phòng ban hoặc loại báo cáo');
  if (!canAuthor(req.user, deptId)) throw httpError(403, 'Chỉ trưởng phòng mới lập báo cáo phòng');
  const dept = await getDept(deptId);
  const p = getPeriod(b.type, b.date || today());
  const agg = await aggregate(deptId, b.type, p.start, p.end);
  const { rows } = await query(
    `INSERT INTO department_reports(department_id, company_id, type, period_start, period_end, summary, achievements,
                                    issues, proposals, next_plan, stats, status, created_by, submitted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [deptId, dept.company_id, b.type, p.start, p.end, b.summary || null, b.achievements || null, b.issues || null,
     b.proposals || null, b.next_plan || null, JSON.stringify(agg.stats), b.submit ? 'submitted' : 'draft',
     req.user.id, b.submit ? new Date() : null]
  );
  if (b.submit) await afterSubmit(rows[0].id, dept, b.type, p.start, req.user);
  res.status(201).json({ id: rows[0].id });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const b = validate(drSchema, req.body);
  const r = (await query('SELECT * FROM department_reports WHERE id=$1', [req.params.id])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy');
  if (!canAuthor(req.user, r.department_id) || r.status !== 'draft') throw httpError(403, 'Không thể sửa báo cáo này');
  const agg = await aggregate(r.department_id, r.type, r.period_start, r.period_end);
  await query(
    `UPDATE department_reports SET summary=$1, achievements=$2, issues=$3, proposals=$4, next_plan=$5, stats=$6,
            status = CASE WHEN $7 THEN 'submitted' ELSE status END,
            submitted_at = CASE WHEN $7 THEN NOW() ELSE submitted_at END, updated_at=NOW()
      WHERE id=$8`,
    [b.summary || null, b.achievements || null, b.issues || null, b.proposals || null, b.next_plan || null,
     JSON.stringify(agg.stats), b.submit, r.id]
  );
  if (b.submit) await afterSubmit(r.id, await getDept(r.department_id), r.type, r.period_start, req.user);
  res.json({ id: r.id });
}));

router.post('/:id(\\d+)/acknowledge', ah(async (req, res) => {
  const { comment } = validate(z.object({ comment: z.string().max(10000).optional().nullable() }), req.body);
  const r = (await query('SELECT * FROM department_reports WHERE id=$1', [req.params.id])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy');
  if (!canAcknowledge(req.user, r.company_id) || r.status !== 'submitted') throw httpError(403, 'Không thể thực hiện');
  await query(
    `UPDATE department_reports SET status='acknowledged', acknowledged_by=$1, acknowledged_at=NOW(), director_comment=$2,
            updated_at=NOW() WHERE id=$3`,
    [req.user.id, comment || null, r.id]
  );
  await notify([r.created_by], `${req.user.full_name} đã xem và cho ý kiến báo cáo ${TYPE_LABEL[r.type]} của phòng`, `/dept-reports/${r.id}`);
  res.json({ ok: true });
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const r = (await query('SELECT * FROM department_reports WHERE id=$1', [req.params.id])).rows[0];
  if (!r || !canAuthor(req.user, r.department_id) || r.status !== 'draft') throw httpError(403, 'Không thể xóa');
  await query('DELETE FROM department_reports WHERE id=$1', [r.id]);
  res.json({ ok: true });
}));

module.exports = router;
