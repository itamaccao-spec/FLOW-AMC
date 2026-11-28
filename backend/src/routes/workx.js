/**
 * Base Work bổ sung: công việc lặp lại, nhãn, báo cáo hoàn thành (đúng hạn / muộn / quá hạn / thất bại...)
 */
const router = require('express').Router();
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, requireApp, scopeWhere, canManage } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { createFromRecurrence } = require('../lib/recurrence');

router.use(requireAuth);
router.use(requireApp('work'));

const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null);
const idOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);

/* ---------- Công việc lặp lại ---------- */
const recSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().max(20000).optional().nullable(),
  assignee_id: z.coerce.number().int(),
  project_id: idOpt,
  group_id: idOpt,
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).default([1, 2, 3, 4, 5]),
  month_day: z.coerce.number().int().min(1).max(31).optional().nullable(),
  due_days: z.coerce.number().int().min(0).max(365).default(0),
  checklist: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  start_date: dateOpt,
  end_date: dateOpt,
  is_active: z.boolean().default(true),
});
async function checkAssignee(user, id) {
  if (id === user.id) return;
  const a = (await query('SELECT company_id, department_id FROM users WHERE id=$1 AND is_active', [id])).rows[0];
  if (!a) throw httpError(400, 'Người thực hiện không tồn tại');
  if (!canManage(user, a.company_id, a.department_id)) throw httpError(403, 'Bạn chỉ giao việc lặp lại cho người trong phạm vi quản lý');
}
async function loadRec(user, id) {
  const r = (await query('SELECT * FROM task_recurrences WHERE id=$1', [id])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy công việc lặp lại');
  if (r.assigner_id !== user.id && user.role !== 'admin') throw httpError(403, 'Chỉ người tạo mới sửa được');
  return r;
}
router.get('/recurrences', ah(async (req, res) => {
  const params = [req.user.id];
  const { rows } = await query(
    `SELECT r.*, a.full_name AS assignee_name, g.full_name AS assigner_name, p.name AS project_name,
            (SELECT COUNT(*)::int FROM tasks t WHERE t.recurrence_id = r.id) AS created_count
       FROM task_recurrences r JOIN users a ON a.id = r.assignee_id JOIN users g ON g.id = r.assigner_id
       LEFT JOIN projects p ON p.id = r.project_id
      WHERE r.assigner_id = $1 OR r.assignee_id = $1 ${req.user.role === 'admin' ? 'OR TRUE' : ''}
      ORDER BY r.is_active DESC, r.id DESC`, params);
  res.json(rows);
}));
router.post('/recurrences', ah(async (req, res) => {
  const b = validate(recSchema, req.body);
  await checkAssignee(req.user, b.assignee_id);
  if (b.frequency === 'monthly' && !b.month_day) throw httpError(400, 'Chọn ngày trong tháng');
  if (b.frequency !== 'monthly' && !b.weekdays.length) throw httpError(400, 'Chọn ít nhất 1 ngày trong tuần');
  const { rows } = await query(
    `INSERT INTO task_recurrences(title, description, assigner_id, assignee_id, project_id, group_id, priority, frequency, weekdays,
        month_day, due_days, checklist, start_date, end_date, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13::date, CURRENT_DATE),$14,$15) RETURNING id`,
    [b.title, b.description || null, req.user.id, b.assignee_id, b.project_id, b.group_id, b.priority, b.frequency, b.weekdays,
     b.month_day || null, b.due_days, b.checklist, b.start_date, b.end_date, b.is_active]);
  res.status(201).json(rows[0]);
}));
router.put('/recurrences/:id(\\d+)', ah(async (req, res) => {
  const r = await loadRec(req.user, req.params.id);
  const b = validate(recSchema, req.body);
  await checkAssignee(req.user, b.assignee_id);
  await query(
    `UPDATE task_recurrences SET title=$1, description=$2, assignee_id=$3, project_id=$4, group_id=$5, priority=$6, frequency=$7,
        weekdays=$8, month_day=$9, due_days=$10, checklist=$11, start_date=COALESCE($12::date, start_date), end_date=$13, is_active=$14 WHERE id=$15`,
    [b.title, b.description || null, b.assignee_id, b.project_id, b.group_id, b.priority, b.frequency, b.weekdays, b.month_day || null,
     b.due_days, b.checklist, b.start_date, b.end_date, b.is_active, r.id]);
  res.json({ ok: true });
}));
router.delete('/recurrences/:id(\\d+)', ah(async (req, res) => {
  const r = await loadRec(req.user, req.params.id);
  await query('DELETE FROM task_recurrences WHERE id=$1', [r.id]);
  res.json({ ok: true });
}));
/** Tạo ngay 1 đầu việc từ mẫu lặp lại (hôm nay) */
router.post('/recurrences/:id(\\d+)/run', ah(async (req, res) => {
  const r = await loadRec(req.user, req.params.id);
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const id = await createFromRecurrence(r, today);
  if (!id) throw httpError(400, 'Người thực hiện không còn hoạt động');
  res.status(201).json({ id });
}));

/* ---------- Nhãn ---------- */
router.get('/labels', ah(async (req, res) => {
  const params = [];
  const w = scopeWhere(req.user, 't', params, 'assignee_id');
  params.push(req.user.id);
  const { rows } = await query(
    `SELECT l AS label, COUNT(*)::int AS n FROM tasks t, unnest(t.labels) l
      WHERE ${w} OR t.assigner_id = $${params.length} GROUP BY l ORDER BY n DESC, l LIMIT 200`, params);
  res.json(rows);
}));

/* ---------- Báo cáo hoàn thành ---------- */
router.get('/reports', ah(async (req, res) => {
  const by = ['project', 'department', 'user', 'company'].includes(req.query.group_by) ? req.query.group_by : 'user';
  const params = [];
  const where = [`(${scopeWhere(req.user, 't', params, 'assignee_id')} OR t.assigner_id = $${params.push(req.user.id)})`, 't.parent_id IS NULL'];
  if (req.query.from) { params.push(req.query.from); where.push(`COALESCE(t.due_date, t.created_at::date) >= $${params.length}::date`); }
  if (req.query.to) { params.push(req.query.to); where.push(`COALESCE(t.due_date, t.created_at::date) <= $${params.length}::date`); }
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`t.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`t.department_id = $${params.length}`); }
  if (req.query.project_id) { params.push(req.query.project_id); where.push(`t.project_id = $${params.length}`); }
  const key = { project: 't.project_id', department: 't.department_id', user: 't.assignee_id', company: 't.company_id' }[by];
  const name = {
    project: `COALESCE((SELECT name FROM projects WHERE id = t.project_id), '(Không thuộc dự án)')`,
    department: `COALESCE((SELECT name FROM departments WHERE id = t.department_id), '(Không phòng ban)')`,
    user: '(SELECT full_name FROM users WHERE id = t.assignee_id)',
    company: `COALESCE((SELECT name FROM companies WHERE id = t.company_id), '(Không công ty)')`,
  }[by];
  const { rows } = await query(
    `SELECT ${key} AS id, ${name} AS name,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE t.status = 'done' AND (t.due_date IS NULL OR t.completed_at::date <= t.due_date))::int AS done_on_time,
            COUNT(*) FILTER (WHERE t.status = 'done' AND t.due_date IS NOT NULL AND t.completed_at::date > t.due_date)::int AS done_late,
            COUNT(*) FILTER (WHERE t.status IN ('todo','in_progress') AND t.due_date < CURRENT_DATE)::int AS overdue,
            COUNT(*) FILTER (WHERE t.status IN ('todo','in_progress') AND (t.due_date IS NULL OR t.due_date >= CURRENT_DATE))::int AS doing,
            COUNT(*) FILTER (WHERE t.status = 'review')::int AS review,
            COUNT(*) FILTER (WHERE t.status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE t.status = 'cancelled')::int AS cancelled
       FROM tasks t WHERE ${where.join(' AND ')}
      GROUP BY 1, 2 ORDER BY total DESC, name`, params);
  res.json(rows);
}));

module.exports = router;
