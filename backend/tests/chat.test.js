/** Chat nội bộ + ghim ứng dụng */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const app = require('../src/index');
const { pool } = require('../src/db');
let server; let base; let root; const tok = {}; const me = {};
async function api(who, path, method = 'GET', body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
test.before(async () => {
  server = app.listen(0); root = `http://127.0.0.1:${server.address().port}`; base = root + '/api';
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['vh', 'nv.vh1', '123456'], ['tp', 'tp.cntt', '123456']]) {
    tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
    me[k] = (await api(k, '/auth/me')).body;
  }
});
test.after(async () => { await pool.query('DELETE FROM chat_conversations'); await pool.query(`UPDATE users SET ui_pins = '[]'`); server.closeAllConnections?.(); server.close(); await pool.end(); });

test('Ghim ứng dụng theo tài khoản', async () => {
  assert.deepEqual((await api('nv', '/auth/pins')).body.pins, []);
  assert.equal((await api('nv', '/auth/pins', 'PUT', { pins: ['group:Công nợ', 'group:Nhân sự', 'group:Công nợ'] })).status, 200);
  assert.deepEqual((await api('nv', '/auth/pins')).body.pins, ['group:Công nợ', 'group:Nhân sự']);
  assert.equal((await api('nv', '/auth/pins', 'PUT', { pins: ['javascript:alert(1)', 'group:<script>'] })).status, 400);
  assert.deepEqual((await api('vh', '/auth/pins')).body.pins, []);
});

test('Chat 1-1, nhóm, tệp, đã xem, thu hồi, thời gian thực', async () => {
  // nhận sự kiện thời gian thực của vh
  const t = (await api('vh', '/chat/stream-token')).body.token;
  const events = [];
  const sse = http.get(`${root}/api/chat/stream?t=${t}`, (res) => { res.setEncoding('utf8'); res.on('data', (d) => events.push(d)); });
  assert.equal((await fetch(`${root}/api/chat/stream?t=${t}x`)).status, 401);
  await new Promise((r) => setTimeout(r, 200));
  const a = await api('nv', '/chat/conversations', 'POST', { user_ids: [me.vh.id] });
  const b = await api('vh', '/chat/conversations', 'POST', { user_ids: [me.nv.id] });
  assert.equal(a.body.id, b.body.id, 'không tạo trùng chat 1-1');
  const cid = a.body.id;
  const m1 = await api('nv', `/chat/conversations/${cid}/messages`, 'POST', { body: 'Chào anh, gửi em báo cáo nhé' });
  assert.equal(m1.status, 201);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(events.join('').includes('Chào anh'), 'vh nhận tin ngay');
  assert.equal((await api('vh', '/chat/unread')).body.messages, 1);
  assert.equal((await api('tp', `/chat/conversations/${cid}/messages`)).status, 404, 'người ngoài không đọc được');
  // tệp
  const up = await fetch(`${base}/chat/conversations/${cid}/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tok.vh}`, 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent('Báo cáo.pdf') }, body: Buffer.from('%PDF-1.4 test') }).then((r) => r.json());
  assert.equal(up.kind, 'file'); assert.equal((await fetch(root + up.url)).status, 200);
  assert.equal((await fetch(`${base}/chat/conversations/${cid}/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tok.vh}`, 'Content-Type': 'text/html', 'X-File-Name': 'x.html' }, body: '<script>' })).status, 400);
  // đã xem
  await api('vh', `/chat/conversations/${cid}/read`, 'POST', {});
  assert.equal((await api('vh', '/chat/unread')).body.messages, 0);
  const list = (await api('nv', '/chat/conversations')).body;
  const c = list.find((x) => x.id === cid);
  assert.equal(c.name, me.vh.full_name); assert.equal(c.unread, 1); assert.ok(c.last.text.includes('[Tệp]'));
  assert.ok(c.members.find((x) => x.id === me.vh.id).last_read_id >= up.id);
  // thu hồi
  assert.equal((await api('nv', `/chat/messages/${up.id}`, 'DELETE')).status, 403, 'không thu hồi tin người khác');
  assert.equal((await api('vh', `/chat/messages/${up.id}`, 'DELETE')).status, 200);
  assert.equal((await fetch(root + up.url)).status, 404);
  const msgs = (await api('nv', `/chat/conversations/${cid}/messages`)).body.items;
  assert.equal(msgs.at(-1).deleted, true);
  // nhóm
  const g = await api('nv', '/chat/conversations', 'POST', { user_ids: [me.vh.id, me.tp.id], group: true, title: 'Dự án nhà máy' });
  assert.equal(g.status, 201);
  assert.ok((await api('tp', '/chat/conversations')).body.some((x) => x.id === g.body.id && x.is_group && x.name === 'Dự án nhà máy'));
  await api('tp', `/chat/conversations/${g.body.id}/members/me`, 'DELETE');
  assert.equal((await api('tp', `/chat/conversations/${g.body.id}/messages`)).status, 404);
  assert.equal((await api('nv', '/chat/users?q=' + encodeURIComponent(me.vh.full_name.split(' ').pop()))).body.some((u) => u.id === me.vh.id), true);
  sse.destroy();
});
