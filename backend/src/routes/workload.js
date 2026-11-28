/**
 * Workload: khối lượng công việc từng người (tham khảo 1Office "Theo dõi workload")
 *  - Số việc đang mở / quá hạn / đến hạn 7 ngày / chờ nghiệm thu / hoàn thành trong kỳ
 *  - Cảnh báo quá tải khi số việc mở > settings.workload_max_tasks
 *  - Lịch theo ngày: số việc đang chạy mỗi ngày (heatmap)
 */
const router = require('express').Router();
const { query } = require('../db');
const { requireAuth, requireRole, scopeWhere } = require('../lib/auth');
const { ah, getSettings } = require('../lib/util');
const { today, addDays } = require('../lib/period');
const { runReminders } = require('../lib/reminders');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('work'));

router.get('/', ah(async (req, res) => {
  const settings = await getSettings();
  const max = parseInt(settings.workload_max_tasks || '10', 10);
  const d = today();
  const from = req.query.from || addDays(d, -30);
  const to = req.query.to || addDays(d, 13);
  const params = [d, from, to];
  const where = ['u.is_active', scopeWhere(req.user, 'u', params, 'id')];
  if (req.user.role === 'employee') { params.push(req.user.id); where.push(`u.id = $${params.length}`); }
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  if (req.query.project_id) {
    params.push(req.query.project_id);
    where.push(`u.id IN (SELECT user_id FROM project_members WHERE project_id = $${params.length})`);
  }
  const projFilter = req.query.project_id ? `AND t.project_id = ${parseInt(req.query.project_id, 10)}` : '';
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.position, u.role, d.name AS department_name, c.name AS company_name,
            COUNT(t.id) FILTER (WHERE t.status IN ('todo','in_progress')) AS open,
            COUNT(t.id) FILTER (WHERE t.status = 'in_progress') AS in_progress,
            COUNT(t.id) FILTER (WHERE t.status IN ('todo','in_progress') AND t.due_date < $1::date) AS overdue,
            COUNT(t.id) FILTER (WHERE t.status IN ('todo','in_progress') AND t.due_date BETWEEN $1::date AND $1::date + 7) AS due_7d,
            COUNT(t.id) FILTER (WHERE t.status = 'review') AS review,
            COUNT(t.id) FILTER (WHERE t.status = 'done' AND t.completed_at::date BETWEEN $2::date AND $3::date) AS done_period,
            COALESCE(SUM(t.weight) FILTER (WHERE t.status IN ('todo','in_progress')), 0) AS open_weight,
            COALESCE(ROUND(AVG(t.progress) FILTER (WHERE t.status IN ('todo','in_progress'))), 0) AS avg_progress
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN tasks t ON t.assignee_id = u.id AND t.parent_id IS NULL ${projFilter}
      WHERE ${where.join(' AND ')}
      GROUP BY u.id, d.name, c.name, c.sort_order, d.sort_order
      ORDER BY c.sort_order, c.name, d.sort_order, d.name, open DESC, u.full_name`,
    params
  );
  // Lịch: số việc đang chạy theo ngày trong [today, today+13]
  const ids = rows.map((r) => r.id);
  const days = Array.from({ length: 14 }, (_, i) => addDays(d, i));
  const daily = {};
  if (ids.length) {
    const tasks = (await query(
      `SELECT assignee_id, COALESCE(start_date, created_at::date) AS s, COALESCE(due_date, $2::date) AS e
         FROM tasks t WHERE assignee_id = ANY($1) AND status IN ('todo','in_progress') AND parent_id IS NULL ${projFilter}`,
      [ids, days[days.length - 1]]
    )).rows;
    for (const t of tasks) {
      const arr = (daily[t.assignee_id] ||= days.map(() => 0));
      days.forEach((day, i) => { if (day >= t.s && day <= t.e) arr[i]++; });
    }
  }
  const items = rows.map((r) => ({
    ...r,
    overloaded: r.open > max,
    load_pct: Math.round((r.open / max) * 100),
    daily: daily[r.id] || days.map(() => 0),
  }));
  res.json({
    max,
    days,
    summary: {
      people: items.length,
      overloaded: items.filter((i) => i.overloaded).length,
      idle: items.filter((i) => i.open === 0).length,
      open: items.reduce((a, b) => a + b.open, 0),
      overdue: items.reduce((a, b) => a + b.overdue, 0),
    },
    items,
  });
}));

/** Chạy nhắc việc ngay (admin) */
router.post('/run-reminders', requireRole('admin'), ah(async (req, res) => {
  res.json(await runReminders({ force: true, date: req.body?.date, time: req.body?.time }));
}));

module.exports = router;
