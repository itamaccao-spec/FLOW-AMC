/** Bảng tin nội bộ */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
let server; let base; let root; const tok = {};
async function api(who, path, method = 'GET', body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
const upload = (who, name, type, buf) => fetch(base + '/feed/upload', { method: 'POST', headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name), Authorization: `Bearer ${tok[who]}` }, body: buf }).then(async (r) => ({ status: r.status, body: await r.json() }));
test.before(async () => {
  server = app.listen(0); root = `http://127.0.0.1:${server.address().port}`; base = root + '/api';
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['vh', 'nv.vh1', '123456'], ['tgd', 'tgd', '123456']]) tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
});
test.after(async () => { await pool.query('DELETE FROM feed_posts'); await pool.query('DELETE FROM feed_media'); server.close(); await pool.end(); });

test('Đăng bài kèm ảnh, phạm vi người xem, tương tác, xác nhận đã đọc', async () => {
  assert.equal((await api('nv', '/feed/meta')).body.can_post, false);
  assert.equal((await api('tgd', '/feed/meta')).body.can_post, true);
  assert.equal((await upload('nv', 'a.png', 'image/png', Buffer.from('x'))).status, 403, 'nhân viên không được tải lên');
  assert.equal((await upload('admin', 'virus.html', 'text/html', Buffer.from('<script>'))).status, 400, 'chặn HTML');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const m = await upload('admin', 'Ảnh lễ kỷ niệm.png', 'image/png', png);
  assert.equal(m.status, 200, JSON.stringify(m.body)); assert.equal(m.body.kind, 'image');
  // link ảnh có chữ ký: xem được không cần đăng nhập, sửa chữ ký thì bị chặn
  const img = await fetch(root + m.body.url); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(root + m.body.url.replace(/s=./, 's=A'))).status, 403);
  // bài chỉ cho công ty 1, cần xác nhận
  const p = await api('admin', '/feed', 'POST', { kind: 'decision', title: 'Quyết định về giờ làm việc', body: 'Áp dụng từ 01/12', audience: { all: false, company_ids: [1] }, require_ack: true, media_ids: [m.body.id] });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const id = p.body.id;
  const list = await api('nv', '/feed');
  const it = list.body.items.find((x) => x.id === id);
  assert.ok(it); assert.equal(it.media.length, 1); assert.equal(it.kind_label, 'Quyết định'); assert.equal(it.can_edit, false);
  assert.ok(!(await api('vh', '/feed')).body.items.some((x) => x.id === id), 'công ty khác không thấy');
  assert.equal((await api('vh', `/feed/${id}`)).status, 404);
  // thông báo đã gửi tới người trong phạm vi
  const { rows } = await pool.query(`SELECT COUNT(*)::int n FROM notifications WHERE link = $1`, [`/?post=${id}`]);
  assert.ok(rows[0].n > 0);
  // tương tác
  assert.deepEqual((await api('nv', `/feed/${id}/react`, 'POST', { type: 'love' })).body.reactions, { love: 1 });
  assert.equal((await api('nv', `/feed/${id}/comments`, 'POST', { body: 'Đã nắm' })).status, 201);
  assert.equal((await api('nv', '/feed/side')).body.pending_ack.length, 1);
  await api('nv', '/feed/seen', 'POST', { ids: [id] });
  await api('nv', `/feed/${id}/ack`, 'POST', {});
  assert.equal((await api('nv', '/feed/side')).body.pending_ack.length, 0);
  assert.equal((await api('nv', `/feed/${id}/readers`)).status, 403);
  const rd = await api('admin', `/feed/${id}/readers`);
  assert.ok(rd.body.find((u) => u.full_name && u.acked_at));
  assert.ok(rd.body.every((u) => u.company_name !== undefined));
  const one = (await api('nv', `/feed/${id}`)).body;
  assert.equal(one.ack_count, 1); assert.equal(one.comment_count, 1); assert.ok(one.my_ack);
  // khóa bình luận: nhân viên không bình luận / không tự khóa được; vẫn xóa được bình luận của mình
  assert.equal((await api('nv', `/feed/${id}/lock-comments`, 'POST', { locked: true })).status, 403);
  assert.equal((await api('admin', `/feed/${id}/lock-comments`, 'POST', { locked: true })).status, 200);
  assert.equal((await api('nv', `/feed/${id}/comments`, 'POST', { body: 'thêm' })).status, 400);
  const cm = (await api('nv', `/feed/${id}/comments`)).body[0];
  assert.equal((await api('vh', `/feed/comments/${cm.id}`, 'DELETE')).status, 404, 'người ngoài phạm vi không xóa được');
  assert.equal((await api('nv', `/feed/comments/${cm.id}`, 'DELETE')).status, 200);
  await api('admin', `/feed/${id}/lock-comments`, 'POST', { locked: false });
  assert.equal((await api('nv', `/feed/${id}/comments`, 'POST', { body: 'mở lại' })).status, 201);
  const c2 = (await api('nv', `/feed/${id}/comments`)).body[0];
  assert.equal((await api('admin', `/feed/comments/${c2.id}`, 'DELETE')).status, 200, 'người đăng / admin xóa được bình luận của người khác');
  // nhân viên không sửa / xóa được bài
  assert.equal((await api('nv', `/feed/${id}`, 'DELETE')).status, 403);
  // ghim + xóa → tệp bị xóa
  await api('admin', `/feed/${id}/pin`, 'POST', { pinned: true });
  assert.equal((await api('nv', '/feed')).body.pinned[0].id, id);
  assert.equal((await api('admin', `/feed/${id}`, 'DELETE')).status, 200);
  assert.equal((await fetch(root + m.body.url)).status, 404);
});
