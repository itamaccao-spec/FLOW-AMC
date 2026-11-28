/** Kiểm tra bảo mật & sức khỏe hệ thống (chỉ quản trị) */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
let server; let base; const tok = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
}
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456']]) tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
});
test.after(async () => { server.close(); await pool.end(); });
test('Chạy kiểm tra: phát hiện mật khẩu mặc định của admin, HTTP, ghi lịch sử, báo cáo; nhân viên bị chặn', async () => {
  assert.equal((await api('nv', 'POST', '/admin/security/scan', {})).status, 403);
  const r = await api('admin', 'POST', '/admin/security/scan', { skip_deps: true });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.ok(r.body.score >= 0 && r.body.score <= 100);
  const titles = r.body.findings.map((f) => f.title).join('\n');
  assert.match(titles, /quản trị.*mật khẩu yếu|mật khẩu yếu hoặc mặc định/);
  assert.match(titles, /HTTP/);
  assert.match(titles, /Chạy thử \d+ chức năng chính/);
  assert.match(titles, /Cơ sở dữ liệu hoạt động/);
  assert.doesNotMatch(titles, /SQL injection/, 'mã nguồn không còn chỗ ghép chuỗi SQL từ người dùng');
  const h = await api('admin', 'GET', '/admin/security/scans'); assert.ok(h.body.length >= 1);
  const rep = await api('admin', 'GET', `/admin/security/scans/${r.body.id}/report`); assert.match(rep.body, /BÁO CÁO KIỂM TRA BẢO MẬT/);
  assert.equal((await api('admin', 'GET', '/admin/security/errors')).status, 200);
});
