/** Cài đặt giao diện theo tài khoản */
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
const T = { primary: '#1e63b5', text: '#111111', muted: '#555555', gradient: { enabled: true, colors: ['#1e63b5', '#0f766e', '#12805c'], angle: 90, sidebar: true, header: true, background: false }, bg: { image: '/bg/mau-1.jpg', blur: 4, overlay: 0.4, tone: 'dark' } };
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456']]) tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
});
test.after(async () => { await pool.query('UPDATE users SET ui_theme = NULL'); server.close(); await pool.end(); });
test('Lưu giao diện theo từng tài khoản, chặn dữ liệu xấu, khôi phục mặc định', async () => {
  assert.equal((await api('nv', '/auth/theme')).body.theme, null);
  assert.equal((await api('nv', '/auth/theme', 'PUT', { theme: T })).status, 200);
  assert.deepEqual((await api('nv', '/auth/theme')).body.theme, T);
  assert.equal((await api('admin', '/auth/theme')).body.theme, null, 'tài khoản khác không bị ảnh hưởng');
  // ảnh tải lên dạng data URL hợp lệ
  const up = { ...T, bg: { ...T.bg, image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' } };
  assert.equal((await api('nv', '/auth/theme', 'PUT', { theme: up })).status, 200);
  // chặn chèn CSS / URL ngoài / màu sai
  for (const bad of [{ ...T, bg: { ...T.bg, image: 'x"); background:url(http://evil' } }, { ...T, bg: { ...T.bg, image: 'https://evil.com/a.jpg' } }, { ...T, primary: 'red;}' }, { ...T, gradient: { ...T.gradient, colors: ['#000000'] } }]) {
    assert.equal((await api('nv', '/auth/theme', 'PUT', { theme: bad })).status, 400);
  }
  assert.equal((await api('nv', '/auth/theme', 'PUT', { theme: null })).status, 200);
  assert.equal((await api('nv', '/auth/theme')).body.theme, null);
});
