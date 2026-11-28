/**
 * Bảng điều khiển - số liệu theo phạm vi vai trò
 */
const router = require('express').Router();
const { query } = require('../db');
const { requireAuth, scopeWhere, ROLE_RANK } = require('../lib/auth');
const { ah } = require('../lib/util');
const { today, getPeriod, addDays } = require('../lib/period');

const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

router.use(requireAuth);

router.get('/', ah(async (req, res) => {
  const u = req.user;
  const d = req.query.date || today();
  const isD = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
  const day = getPeriod('daily', d);
  const week = getPeriod('weekly', d);
  const month = getPeriod('monthly', d);

  // ---- Cá nhân ----
  const mine = (await query(
    `SELECT type, id, status FROM reports WHERE user_id=$1 AND
       ((type='daily' AND period_start=$2) OR (type='weekly' AND period_start=$3) OR (type='monthly' AND period_start=$4))`,
    [u.id, day.start, week.start, month.start]
  )).rows;
  const myTasks = (await query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('todo','in_progress')) AS open,
            COUNT(*) FILTER (WHERE status = 'review') AS review,
            COUNT(*) FILTER (WHERE status IN ('todo','in_progress') AND due_date < CURRENT_DATE) AS overdue,
            COUNT(*) FILTER (WHERE status = 'done' AND completed_at >= date_trunc('month', CURRENT_DATE)) AS done_month
       FROM tasks WHERE assignee_id=$1`,
    [u.id]
  )).rows[0];
  const result = {
    date: d,
    periods: { day, week, month },
    personal: {
      reports: Object.fromEntries(['daily', 'weekly', 'monthly'].map((t) => [t, mine.find((m) => m.type === t) || null])),
      tasks: myTasks,
    },
  };

  if (ROLE_RANK[u.role] < ROLE_RANK.manager) return res.json(result);

  // ---- Quản lý ----
  // bộ lọc tương tác: khoảng thời gian, ngày chọn, công ty, phòng ban (luôn trong phạm vi quyền)
  const to = isD(req.query.to) && req.query.to <= today() ? req.query.to : day.start;
  let from = isD(req.query.from) && req.query.from <= to ? req.query.from : addDays(to, -13);
  if (from < addDays(to, -91)) from = addDays(to, -91);
  const sel = isD(req.query.day) && req.query.day >= from && req.query.day <= to ? req.query.day : to;
  const fc = Number(req.query.company_id) || null; const fd = Number(req.query.department_id) || null;
  const flt = (a, params) => {
    const w = [];
    if (fc) { params.push(fc); w.push(`${a}.company_id = $${params.length}`); }
    if (fd) { params.push(fd); w.push(`${a}.department_id = $${params.length}`); }
    return w.length ? ` AND ${w.join(' AND ')}` : '';
  };
  const up = [];
  const uScope = scopeWhere(u, 'u', up, 'id') + flt('u', up);

  // Tỷ lệ nộp báo cáo ngày theo phòng ban
  const p1 = [...up, sel, from, to];
  const byDept = (await query(
    `SELECT d.id, d.name AS department_name, c.id AS company_id, c.name AS company_name,
            COUNT(DISTINCT u.id) AS members,
            (SELECT COUNT(*) FROM reports rr JOIN users uu ON uu.id = rr.user_id WHERE rr.type = 'daily' AND rr.status <> 'draft'
               AND uu.department_id = d.id AND uu.is_active AND uu.role IN ('employee','manager') AND rr.period_start BETWEEN $${p1.length - 1} AND $${p1.length}) AS range_submitted,
            COUNT(r.id) FILTER (WHERE r.status <> 'draft') AS submitted,
            COUNT(r.id) FILTER (WHERE r.status = 'approved') AS approved,
            COUNT(r.id) FILTER (WHERE r.is_late) AS late
       FROM users u
       JOIN departments d ON d.id = u.department_id
       JOIN companies c ON c.id = u.company_id
       LEFT JOIN reports r ON r.user_id = u.id AND r.type = 'daily' AND r.period_start = $${p1.length - 2}
      WHERE u.is_active AND u.role IN ('employee','manager') AND ${uScope}
      GROUP BY d.id, d.name, c.id, c.name, c.sort_order, d.sort_order
      ORDER BY c.sort_order, d.sort_order, d.name`,
    p1
  )).rows;

  // Xu hướng 14 ngày
  const p2 = [...up, addDays(from, -(dayDiff(from, to) + 1)), to];
  const trendRows = (await query(
    `SELECT r.period_start AS date, COUNT(*) FILTER (WHERE r.status <> 'draft') AS submitted,
            COUNT(*) FILTER (WHERE r.is_late) AS late
       FROM reports r JOIN users u ON u.id = r.user_id
      WHERE r.type='daily' AND r.period_start BETWEEN $${p2.length - 1} AND $${p2.length} AND ${uScope}
      GROUP BY r.period_start`,
    p2
  )).rows;
  const trend = [];
  for (let dt = from; dt <= to; dt = addDays(dt, 1)) {
    const r = trendRows.find((x) => x.date === dt);
    trend.push({ date: dt, submitted: r ? r.submitted : 0, late: r ? r.late : 0 });
  }
  // so sánh với khoảng liền trước cùng độ dài
  const prev = trendRows.filter((x) => x.date < from).reduce((a, r) => ({ submitted: a.submitted + r.submitted, late: a.late + r.late }), { submitted: 0, late: 0 });
  const workdays = trend.filter((t) => new Date(`${t.date}T00:00:00Z`).getUTCDay() !== 0).length || 1;

  // Đầu việc trong phạm vi
  const tp = [];
  const tScope = scopeWhere(u, 't', tp, 'assignee_id') + flt('t', tp);
  const taskStats = (await query(
    `SELECT COUNT(*) FILTER (WHERE status='todo') AS todo,
            COUNT(*) FILTER (WHERE status='in_progress') AS in_progress,
            COUNT(*) FILTER (WHERE status='review') AS review,
            COUNT(*) FILTER (WHERE status='done') AS done,
            COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review') AND due_date < CURRENT_DATE) AS overdue
       FROM tasks t WHERE ${tScope}`,
    tp
  )).rows[0];
  const overdueTasks = (await query(
    `SELECT t.id, t.title, t.due_date, t.progress, t.priority, a.full_name AS assignee_name, d.name AS department_name
       FROM tasks t JOIN users a ON a.id = t.assignee_id LEFT JOIN departments d ON d.id = t.department_id
      WHERE ${tScope} AND t.status IN ('todo','in_progress','review') AND t.due_date < CURRENT_DATE
      ORDER BY t.due_date LIMIT 10`,
    tp
  )).rows;

  // Báo cáo chờ mình duyệt
  const rp = [];
  const rScope = scopeWhere(u, 'r', rp);
  rp.push(u.id, ROLE_RANK[u.role]);
  const pendingReview = (await query(
    `SELECT COUNT(*) AS n FROM reports r JOIN users au ON au.id = r.user_id
      WHERE r.status='submitted' AND ${rScope} AND r.user_id <> $${rp.length - 1}
        AND (CASE au.role WHEN 'employee' THEN 1 WHEN 'manager' THEN 2 WHEN 'company_director' THEN 3 ELSE 4 END) < $${rp.length}`,
    rp
  )).rows[0].n;

  // Báo cáo phòng ban chờ Ban GĐ cho ý kiến
  let pendingDeptReports = 0;
  if (ROLE_RANK[u.role] >= ROLE_RANK.company_director) {
    const dp = [];
    let cond = 'TRUE';
    if (u.role === 'company_director') { dp.push(u.company_id); cond = 'company_id = $1'; }
    pendingDeptReports = (await query(`SELECT COUNT(*) AS n FROM department_reports WHERE status='submitted' AND ${cond}`, dp)).rows[0].n;
  }

  const totals = byDept.reduce((a, r) => ({
    members: a.members + r.members, submitted: a.submitted + r.submitted, late: a.late + r.late,
  }), { members: 0, submitted: 0, late: 0 });
  const rangeTot = trend.reduce((a, r) => ({ submitted: a.submitted + r.submitted, late: a.late + r.late }), { submitted: 0, late: 0 });

  result.management = {
    today: totals,
    range: { from, to, day: sel, days: trend.length, workdays, ...rangeTot,
      rate: totals.members ? Math.round((rangeTot.submitted / (totals.members * workdays)) * 100) : 0, prev },
    byDepartment: byDept.map((r) => ({ ...r, rate: r.members ? Math.round((r.submitted / r.members) * 100) : 0,
      range_rate: r.members ? Math.round((r.range_submitted / (r.members * workdays)) * 100) : 0 })),
    trend: trend.map((t) => ({ ...t, members: totals.members, rate: totals.members ? Math.round((t.submitted / totals.members) * 100) : 0 })),
    taskStats,
    overdueTasks,
    pendingReview,
    pendingDeptReports,
  };
  res.json(result);
}));

/** Chi tiết một ngày: ai đã nộp / chưa nộp (bấm vào biểu đồ) */
router.get('/day-detail', ah(async (req, res) => {
  const u = req.user;
  if (ROLE_RANK[u.role] < ROLE_RANK.manager) return res.status(403).json({ error: 'Không có quyền' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : today();
  const p = [];
  let w = scopeWhere(u, 'u', p, 'id');
  for (const k of ['company_id', 'department_id']) if (Number(req.query[k])) { p.push(Number(req.query[k])); w += ` AND u.${k} = $${p.length}`; }
  p.push(date);
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.position, d.name AS department_name, c.name AS company_name,
            r.id AS report_id, r.status, r.is_late, r.submitted_at
       FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN reports r ON r.user_id = u.id AND r.type = 'daily' AND r.period_start = $${p.length}
      WHERE u.is_active AND u.role IN ('employee','manager') AND ${w}
      ORDER BY (r.id IS NULL OR r.status = 'draft') DESC, c.sort_order, d.sort_order, u.full_name LIMIT 2000`, p);
  res.json({ date, items: rows });
}));

module.exports = router;
