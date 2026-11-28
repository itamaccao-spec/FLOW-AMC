/**
 * Dashboard báo cáo nhân sự: số liệu tổng hợp + danh sách chi tiết khi bấm vào từng chỉ số.
 * Phạm vi dữ liệu theo quyền xem hồ sơ nhân sự (hrm_profile.view).
 */
const router = require('express').Router();
const { query } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, httpError } = require('../lib/util');
const { can, scopeSql } = require('../lib/perm');

router.use(requireAuth);
router.use(requireApp('hrm'));

const AGE = [['<25', 'Dưới 25', 0, 25], ['25-34', '25–34', 25, 35], ['35-44', '35–44', 35, 45], ['45-54', '45–54', 45, 55], ['55+', 'Từ 55', 55, 200]];
const SEN = [['<1', 'Dưới 1 năm', 0, 12], ['1-3', '1–3 năm', 12, 36], ['3-5', '3–5 năm', 36, 60], ['5-10', '5–10 năm', 60, 120], ['10+', 'Trên 10 năm', 120, 10000]];
const STATUS = { probation: 'Thử việc', working: 'Đang làm việc', maternity: 'Nghỉ thai sản', suspended: 'Tạm nghỉ', resigned: 'Đã nghỉ việc' };
const EMP_TYPE = { fulltime: 'Toàn thời gian', parttime: 'Bán thời gian', probation: 'Thử việc', intern: 'Thực tập', seasonal: 'Thời vụ', collaborator: 'Cộng tác viên' };
const GENDER = { male: 'Nam', female: 'Nữ', other: 'Khác' };

/** Bảng nhân sự cơ sở (CTE) theo phạm vi quyền + bộ lọc công ty / phòng ban */
function base(req) {
  const sc = can(req.user, 'hrm_profile', 'view');
  if (!sc) throw httpError(403, 'Bạn không có quyền xem báo cáo nhân sự');
  const params = [];
  const where = [scopeSql(req.user, sc, params), `u.username <> 'admin'`];
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  const cte = `WITH e AS (
    SELECT u.id, u.full_name, u.employee_code, u.position, u.company_id, u.department_id, c.name AS company_name, d.name AS department_name,
           p.gender, p.birth_date, p.hire_date, p.official_date, p.resign_date, p.resign_reason, p.probation_end, p.education_level, p.employment_type,
           p.id_expiry_date, p.work_location, COALESCE(p.work_status, 'working') AS status,
           COALESCE(p.hire_date, u.created_at::date) AS start_date,
           (COALESCE(p.work_status, 'working') <> 'resigned') AS active,
           EXTRACT(YEAR FROM age(CURRENT_DATE, p.birth_date))::int AS age,
           (EXTRACT(YEAR FROM age(CURRENT_DATE, COALESCE(p.hire_date, u.created_at::date))) * 12 + EXTRACT(MONTH FROM age(CURRENT_DATE, COALESCE(p.hire_date, u.created_at::date))))::int AS months,
           k.end_date AS contract_end, k.start_date AS contract_start, k.base_type AS contract_kind, k.type_name AS contract_type
      FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN LATERAL (SELECT ec.end_date, ec.start_date, COALESCE(t.base_type, ec.contract_type) AS base_type, t.name AS type_name FROM employee_contracts ec
        LEFT JOIN contract_types t ON t.id = ec.type_id WHERE ec.user_id = u.id AND ec.status = 'active' AND ec.contract_type <> 'appendix' ORDER BY ec.start_date DESC LIMIT 1) k ON TRUE
     WHERE ${where.join(' AND ')})`;
  return { cte, params };
}

router.get('/data', ah(async (req, res) => {
  const { cte, params } = base(req);
  const year = Number(req.query.year) || new Date().getFullYear();
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
  const q = (sql, extra = []) => query(`${cte} ${sql}`, [...params, ...extra]).then((r) => r.rows);
  const P = params.length;
  const [kpi] = await q(`SELECT
      COUNT(*) FILTER (WHERE active)::int AS total,
      COUNT(*) FILTER (WHERE active AND status = 'probation')::int AS probation,
      COUNT(*) FILTER (WHERE active AND status = 'maternity')::int AS maternity,
      COUNT(*) FILTER (WHERE to_char(start_date, 'YYYY-MM') = $${P + 1})::int AS new_month,
      COUNT(*) FILTER (WHERE EXTRACT(YEAR FROM start_date) = $${P + 2})::int AS new_year,
      COUNT(*) FILTER (WHERE status = 'resigned' AND to_char(resign_date, 'YYYY-MM') = $${P + 1})::int AS resign_month,
      COUNT(*) FILTER (WHERE status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = $${P + 2})::int AS resign_year,
      ROUND(AVG(age) FILTER (WHERE active AND age IS NOT NULL), 1) AS avg_age,
      ROUND(AVG(months) FILTER (WHERE active) / 12.0, 1) AS avg_years,
      COUNT(*) FILTER (WHERE active AND birth_date IS NULL)::int AS no_birth,
      COUNT(*) FILTER (WHERE active AND gender = 'female')::int AS female,
      COUNT(*) FILTER (WHERE active AND contract_end IS NULL AND contract_kind IS NULL)::int AS no_contract,
      COUNT(*) FILTER (WHERE active AND contract_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 30)::int AS contract_30,
      COUNT(*) FILTER (WHERE active AND contract_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 60)::int AS contract_60,
      COUNT(*) FILTER (WHERE active AND contract_end < CURRENT_DATE)::int AS contract_expired,
      COUNT(*) FILTER (WHERE active AND probation_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 15)::int AS probation_end,
      COUNT(*) FILTER (WHERE active AND EXTRACT(MONTH FROM birth_date) = EXTRACT(MONTH FROM CURRENT_DATE))::int AS birthday,
      COUNT(*) FILTER (WHERE active AND id_expiry_date < CURRENT_DATE + 60)::int AS cccd_exp,
      COUNT(*) FILTER (WHERE active AND months BETWEEN 0 AND 2)::int AS onboarding
    FROM e`, [month, year]);
  // tỷ lệ nghỉ việc năm = nghỉ trong năm / bình quân (đầu năm + hiện tại)
  const startYear = (await q(`SELECT COUNT(*)::int n FROM e WHERE start_date < make_date($${P + 1}::int, 1, 1) AND (status <> 'resigned' OR resign_date >= make_date($${P + 1}::int, 1, 1))`, [year]))[0].n;
  kpi.turnover = startYear + kpi.total ? Math.round((kpi.resign_year / ((startYear + kpi.total) / 2)) * 1000) / 10 : 0;
  // biến động theo tháng: mặc định cả năm; có thể chọn từ tháng – đến tháng (tối đa 36 tháng), kèm cùng kỳ năm trước
  const isM = (x) => /^\d{4}-\d{2}$/.test(x || '');
  let tFrom = isM(req.query.from) ? req.query.from : `${year}-01`;
  const tTo = isM(req.query.to) && req.query.to >= tFrom ? req.query.to : isM(req.query.from) ? month : `${year}-12`;
  const mi = (x) => Number(x.slice(0, 4)) * 12 + Number(x.slice(5)) - 1;
  if (mi(tTo) - mi(tFrom) > 35) { const k = mi(tTo) - 35; tFrom = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`; }
  const one = (m) => `(SELECT COUNT(*)::int FROM e WHERE to_char(start_date, 'YYYY-MM') = to_char(${m}, 'YYYY-MM')) AS joined,
      (SELECT COUNT(*)::int FROM e WHERE status = 'resigned' AND to_char(resign_date, 'YYYY-MM') = to_char(${m}, 'YYYY-MM')) AS left_count,
      (SELECT COUNT(*)::int FROM e WHERE start_date <= (${m} + INTERVAL '1 month - 1 day')::date AND (status <> 'resigned' OR resign_date > (${m} + INTERVAL '1 month - 1 day')::date)) AS headcount`;
  const yoy = req.query.cmp === 'yoy';
  const trend = await q(`SELECT to_char(m, 'YYYY-MM') AS month, ${one('m')}
      ${yoy ? `, pv.joined AS joined_prev, pv.left_count AS left_prev, pv.headcount AS headcount_prev` : ''}
    FROM generate_series(to_date($${P + 1}, 'YYYY-MM'), to_date($${P + 2}, 'YYYY-MM'), INTERVAL '1 month') m
    ${yoy ? `CROSS JOIN LATERAL (SELECT ${one(`(m - INTERVAL '1 year')`)}) pv` : ''}`, [tFrom, tTo]);
  const group = (expr, filter = 'active') => q(`SELECT ${expr} AS key, COUNT(*)::int AS n FROM e WHERE ${filter} GROUP BY 1 ORDER BY n DESC`);
  const byCompany = await q(`SELECT company_id AS key, COALESCE(company_name, '(Chưa gán)') AS label, COUNT(*) FILTER (WHERE active)::int AS n,
      COUNT(*) FILTER (WHERE EXTRACT(YEAR FROM start_date) = $${P + 1})::int AS joined, COUNT(*) FILTER (WHERE status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = $${P + 1})::int AS left_count
      FROM e GROUP BY 1, 2 HAVING COUNT(*) FILTER (WHERE active) > 0 OR COUNT(*) FILTER (WHERE status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = $${P + 1}) > 0 ORDER BY n DESC`, [year]);
  const byDept = await q(`SELECT department_id AS key, COALESCE(department_name, '(Chưa gán)') || CASE WHEN company_name IS NOT NULL THEN ' · ' || company_name ELSE '' END AS label, COUNT(*)::int AS n
      FROM e WHERE active GROUP BY 1, 2 ORDER BY n DESC LIMIT 20`);
  const ageCase = `CASE ${AGE.map(([k, , a, b]) => `WHEN age >= ${a} AND age < ${b} THEN '${k}'`).join(' ')} ELSE 'none' END`;
  const senCase = `CASE ${SEN.map(([k, , a, b]) => `WHEN months >= ${a} AND months < ${b} THEN '${k}'`).join(' ')} ELSE 'none' END`;
  const label = (rows, map) => rows.map((r) => ({ ...r, label: map[r.key] || (r.key == null || r.key === 'none' ? 'Chưa có dữ liệu' : r.key) }));
  const order = (rows, list) => list.map(([k, l]) => ({ key: k, label: l, n: rows.find((r) => r.key === k)?.n || 0 })).concat(rows.filter((r) => r.key === 'none').map((r) => ({ ...r, label: 'Chưa có ngày sinh' })));
  const ages = order(await group(ageCase), AGE);
  const seniority = order(await group(senCase), SEN).map((r) => (r.key === 'none' ? { ...r, label: 'Chưa có ngày vào' } : r));
  const gender = label(await group(`COALESCE(gender, 'none')`), GENDER);
  const status = label(await group('status', 'TRUE'), STATUS);
  const empType = label(await group(`COALESCE(employment_type, 'none')`), EMP_TYPE);
  const edu = label(await group(`COALESCE(NULLIF(education_level, ''), 'none')`), {});
  const contracts = label(await group(`COALESCE(contract_type, 'none')`), { none: 'Chưa có hợp đồng' });
  const reasons = label(await q(`SELECT COALESCE(NULLIF(LEFT(resign_reason, 60), ''), 'none') AS key, COUNT(*)::int AS n FROM e WHERE status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = $${P + 1} GROUP BY 1 ORDER BY n DESC LIMIT 10`, [year]), { none: 'Không ghi lý do' });
  const location = label(await group(`COALESCE(NULLIF(work_location, ''), 'none')`), { none: 'Chưa có' });
  // chấm công tháng + lương kỳ gần nhất
  const att = (await q(`SELECT COUNT(*) FILTER (WHERE a.code IN ('x','late','business','remote','half'))::int AS present, COUNT(*) FILTER (WHERE a.code = 'late')::int AS late,
      COUNT(*) FILTER (WHERE a.code IN ('leave'))::int AS leave, COUNT(*) FILTER (WHERE a.code IN ('absent','unpaid'))::int AS absent, COUNT(DISTINCT a.user_id)::int AS people
      FROM attendance a JOIN e ON e.id = a.user_id WHERE to_char(a.work_date, 'YYYY-MM') = $${P + 1}`, [month]))[0];
  const pay = (await q(`SELECT pp.month, COUNT(*)::int AS people, SUM((i.calc->>'gross')::numeric)::bigint AS gross, SUM((i.calc->>'net')::numeric)::bigint AS net,
      SUM((i.calc->>'company_cost')::numeric)::bigint AS cost, ROUND(AVG(NULLIF((i.calc->>'gross')::numeric, 0)))::bigint AS avg_gross
      FROM payroll_items i JOIN payroll_periods pp ON pp.id = i.period_id JOIN e ON e.id = i.user_id GROUP BY pp.month ORDER BY pp.month DESC LIMIT 12`)).reverse();
  res.json({ year, month, range: { from: tFrom, to: tTo, cmp: yoy ? 'yoy' : null }, kpi, trend, byCompany, byDept, ages, seniority, gender, status, empType, edu, contracts, reasons, location, att, pay });
}));

/** Danh sách chi tiết theo chỉ số được bấm */
router.get('/list', ah(async (req, res) => {
  const { cte, params } = base(req);
  const m = String(req.query.metric || 'total'); const k = req.query.key;
  const year = Number(req.query.year) || new Date().getFullYear();
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
  const ex = []; const p = (v) => { ex.push(v); return `$${params.length + ex.length}`; };
  const range = (list, col) => { const r = list.find(([x]) => x === k); return r ? `${col} >= ${r[2]} AND ${col} < ${r[3]}` : `${col} IS NULL`; };
  const W = {
    total: () => 'active', probation: () => `active AND status = 'probation'`, maternity: () => `active AND status = 'maternity'`, female: () => `active AND gender = 'female'`,
    new_month: () => `to_char(start_date, 'YYYY-MM') = ${p(month)}`, new_year: () => `EXTRACT(YEAR FROM start_date) = ${p(year)}`,
    resign_month: () => `status = 'resigned' AND to_char(resign_date, 'YYYY-MM') = ${p(month)}`, resign_year: () => `status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = ${p(year)}`,
    no_contract: () => 'active AND contract_end IS NULL AND contract_kind IS NULL', contract_30: () => 'active AND contract_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 30',
    contract_60: () => 'active AND contract_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 60', contract_expired: () => 'active AND contract_end < CURRENT_DATE',
    probation_end: () => 'active AND probation_end BETWEEN CURRENT_DATE AND CURRENT_DATE + 15', birthday: () => 'active AND EXTRACT(MONTH FROM birth_date) = EXTRACT(MONTH FROM CURRENT_DATE)',
    cccd_exp: () => 'active AND id_expiry_date < CURRENT_DATE + 60', no_birth: () => 'active AND birth_date IS NULL', onboarding: () => 'active AND months BETWEEN 0 AND 2',
  }[m];
  let where = W ? W() : null;
  if (!where) {
    if (m === 'company') where = k ? `active AND company_id = ${p(Number(k))}` : 'active AND company_id IS NULL';
    else if (m === 'company_join') where = `${k ? `company_id = ${p(Number(k))}` : 'company_id IS NULL'} AND EXTRACT(YEAR FROM start_date) = ${p(year)}`;
    else if (m === 'company_left') where = `${k ? `company_id = ${p(Number(k))}` : 'company_id IS NULL'} AND status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = ${p(year)}`;
    else if (m === 'dept') where = k ? `active AND department_id = ${p(Number(k))}` : 'active AND department_id IS NULL';
    else if (m === 'age') where = `active AND ${range(AGE, 'age')}`;
    else if (m === 'seniority') where = `active AND ${range(SEN, 'months')}`;
    else if (m === 'gender') where = k === 'none' ? 'active AND gender IS NULL' : `active AND gender = ${p(k)}`;
    else if (m === 'status') where = `status = ${p(k)}`;
    else if (m === 'emp_type') where = k === 'none' ? 'active AND employment_type IS NULL' : `active AND employment_type = ${p(k)}`;
    else if (m === 'edu') where = k === 'none' ? `active AND NULLIF(education_level, '') IS NULL` : `active AND education_level = ${p(k)}`;
    else if (m === 'location') where = k === 'none' ? `active AND NULLIF(work_location, '') IS NULL` : `active AND work_location = ${p(k)}`;
    else if (m === 'contract') where = k === 'none' ? 'active AND contract_type IS NULL' : `active AND contract_type = ${p(k)}`;
    else if (m === 'joined') where = `to_char(start_date, 'YYYY-MM') = ${p(k)}`;
    else if (m === 'left') where = `status = 'resigned' AND to_char(resign_date, 'YYYY-MM') = ${p(k)}`;
    else if (m === 'reason') where = `status = 'resigned' AND EXTRACT(YEAR FROM resign_date) = ${p(year)} AND ${k === 'none' ? `NULLIF(resign_reason, '') IS NULL` : `LEFT(resign_reason, 60) = ${p(k)}`}`;
    else throw httpError(400, 'Chỉ số không hợp lệ');
  }
  const { rows } = await query(`${cte} SELECT id, full_name, employee_code, position, company_name, department_name, status, gender, birth_date, age, start_date, months,
      resign_date, resign_reason, contract_type, contract_end, probation_end, id_expiry_date, education_level FROM e WHERE ${where} ORDER BY company_name NULLS LAST, department_name NULLS LAST, full_name LIMIT 3000`,
  [...params, ...ex]);
  res.json(rows.map((r) => ({ ...r, status_label: STATUS[r.status] || r.status, gender_label: GENDER[r.gender] || '' })));
}));

/** Cấu hình dashboard theo người dùng (chỉ số nào hiện, thứ tự) */
router.get('/config', ah(async (req, res) => {
  const v = (await query(`SELECT value FROM settings WHERE key = $1`, [`hr_dash:${req.user.id}`])).rows[0]?.value
    || (await query(`SELECT value FROM settings WHERE key = 'hr_dash:default'`)).rows[0]?.value;
  res.json(v ? JSON.parse(v) : null);
}));
router.put('/config', ah(async (req, res) => {
  const body = JSON.stringify(req.body || {});
  if (body.length > 20000) throw httpError(400, 'Cấu hình quá lớn');
  const key = req.query.default === '1' && req.user.role === 'admin' ? 'hr_dash:default' : `hr_dash:${req.user.id}`;
  await query(`INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, body]);
  res.json({ ok: true });
}));

module.exports = router;
