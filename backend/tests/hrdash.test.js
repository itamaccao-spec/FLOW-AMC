/** Dashboard báo cáo nhân sự */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
let server; let base; const tok = {};
async function api(who, path, method = 'GET', body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['tp', 'tp.cntt', '123456']]) tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
});
test.after(async () => { await pool.query(`DELETE FROM settings WHERE key LIKE 'hr_dash:%'`); server.close(); await pool.end(); });
test('Số liệu tổng hợp khớp với danh sách chi tiết; phạm vi theo quyền; lưu cấu hình', async () => {
  const d = await api('admin', '/hrm/dash/data?year=2026&month=2026-11');
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.ok(d.body.kpi.total > 10); assert.equal(d.body.trend.length, 12);
  for (const [metric, n] of [['total', d.body.kpi.total], ['new_year', d.body.kpi.new_year], ['resign_year', d.body.kpi.resign_year], ['birthday', d.body.kpi.birthday]]) {
    const l = await api('admin', `/hrm/dash/list?metric=${metric}&year=2026&month=2026-11`);
    assert.equal(l.status, 200); assert.equal(l.body.length, n, metric);
  }
  const c = d.body.byCompany[0];
  assert.equal((await api('admin', `/hrm/dash/list?metric=company&key=${c.key}`)).body.length, c.n);
  const a = d.body.ages.find((x) => x.n > 0) || d.body.ages[0];
  assert.equal((await api('admin', `/hrm/dash/list?metric=age&key=${encodeURIComponent(a.key)}`)).body.length, a.n);
  assert.equal(d.body.ages.reduce((s, x) => s + x.n, 0), d.body.kpi.total);
  // khoảng tháng tùy chọn + cùng kỳ năm trước + lọc phòng ban
  const r = await api('admin', '/hrm/dash/data?year=2026&month=2026-11&from=2025-06&to=2026-11&cmp=yoy');
  assert.equal(r.body.trend.length, 18); assert.equal(r.body.trend[0].month, '2025-06'); assert.ok('headcount_prev' in r.body.trend[0]);
  assert.equal(r.body.trend.find((x) => x.month === '2026-06').headcount_prev, r.body.trend[0].headcount);
  assert.equal((await api('admin', '/hrm/dash/data?from=2020-01&to=2026-11')).body.trend.length, 36);
  const dp = d.body.byDept[0];
  assert.equal((await api('admin', `/hrm/dash/data?department_id=${dp.key}`)).body.kpi.total, dp.n);
  const tp = await api('tp', '/hrm/dash/data');
  assert.ok(tp.body.kpi.total < d.body.kpi.total, 'trưởng phòng chỉ thấy phòng mình');
  assert.equal((await api('nv', '/hrm/dash/data')).body.kpi.total, 1);
  assert.equal((await api('admin', '/hrm/dash/config', 'PUT', { tabs: { overview: ['total'] } })).status, 200);
  assert.deepEqual((await api('admin', '/hrm/dash/config')).body, { tabs: { overview: ['total'] } });
});
