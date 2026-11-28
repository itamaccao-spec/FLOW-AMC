// Bật / tắt ứng dụng & tính năng toàn hệ thống
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
const { clearSettingsCache } = require('../src/lib/util');

let server; let base; const tokens = {};
async function api(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (res.headers.get('content-type') || '').includes('json') ? await res.json() : null };
}
const reset = async () => { await pool.query(`DELETE FROM settings WHERE key = 'features_off'`); clearSettingsCache(); };
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  await reset();
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456']]) tokens[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
});
test.after(async () => { await reset(); server.close(); await pool.end(); });

test('Tắt WhatsApp: chặn API WhatsApp, Work+ khác vẫn chạy; bật lại dùng như cũ', async () => {
  assert.equal((await api('nv', 'PUT', '/features', { off: ['wa'] })).status, 403); // chỉ admin
  let r = await api('admin', 'PUT', '/features', { off: ['wa', 'khong-co'] });
  assert.equal(r.status, 200); assert.deepEqual(r.body.off, ['wa']);
  r = await api('admin', 'GET', '/workplus/wa/messages');
  assert.equal(r.status, 403); assert.equal(r.body.feature_off, 'wa'); // kể cả admin
  assert.equal((await api('admin', 'GET', '/workplus/overview')).status, 200);
  assert.equal((await api('admin', 'GET', '/tasks')).status, 200);
  const me = (await api('nv', 'GET', '/auth/me')).body;
  assert.deepEqual(me.features_off, ['wa']);
  assert.ok(me.features_off_ui[0].ui.includes('/workplus?view=whatsapp'));
  await api('admin', 'PUT', '/features', { off: [] });
  assert.notEqual((await api('admin', 'GET', '/workplus/wa/messages')).status, 403);
});

test('Tắt cả ứng dụng thì tính năng con tắt theo; Hỏi AI tắt riêng', async () => {
  let r = await api('admin', 'PUT', '/features', { off: ['work', 'ai_ask'] });
  assert.ok(r.body.effective.includes('wa') && r.body.effective.includes('fin_report'));
  assert.equal((await api('admin', 'GET', '/tasks')).status, 403);
  assert.equal((await api('admin', 'GET', '/fin-reports/templates')).status, 403);
  assert.equal((await api('admin', 'POST', '/payables/ai-ask', { question: 'x' })).body.feature_off, 'ai_ask');
  assert.notEqual((await api('admin', 'GET', '/payables')).status, 403);
  assert.equal((await api('admin', 'GET', '/auth/me')).status, 200); // đăng nhập / hồ sơ không bao giờ bị chặn
  assert.equal((await api('admin', 'GET', '/features')).status, 200);
  await api('admin', 'PUT', '/features', { off: [] });
  assert.equal((await api('admin', 'GET', '/tasks')).status, 200);
});
