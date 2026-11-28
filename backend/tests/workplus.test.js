/** Work+ và WhatsApp */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const app = require('../src/index');
const { pool } = require('../src/db');
const { parseExport } = require('../src/routes/workplus');
let server; let base; const tok = {}; const me = {};
async function api(who, path, method = 'GET', body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${tok[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['tp', 'tp.cntt', '123456']]) {
    tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
    me[k] = (await api(k, '/auth/me')).body;
  }
});
test.after(async () => { await pool.query('DELETE FROM wa_messages'); await pool.query(`DELETE FROM settings WHERE key LIKE 'wa_%'`); server.close(); await pool.end(); });

test('Đọc file xuất đoạn chat WhatsApp (Android, iPhone, nhiều dòng, dòng hệ thống)', () => {
  const a = parseExport('20/11/2026, 09:15 - Bạn đã tạo nhóm\n20/11/2026, 09:16 - Nguyễn Văn Sếp: @Sơn kiểm tra giúp anh\nbáo cáo tuần nhé\n20/11/2026, 21:05 - Lan: <Media omitted>');
  assert.equal(a.length, 1); assert.equal(a[0].sender, 'Nguyễn Văn Sếp'); assert.match(a[0].body, /báo cáo tuần/); assert.equal(a[0].sent_at.getHours(), 9);
  const b = parseExport('[20/11/2026, 2:05:09 CH] Sếp: Gửi file');
  assert.equal(b[0].sent_at.getHours(), 14);
});

test('Nhập đoạn chat → hộp tin nhắc đến tôi → chuyển thành công việc', async () => {
  const given = me.nv.full_name.split(' ').pop();
  const d = new Date(); const day = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  const txt = [
    `${day}, 08:00 - Trưởng phòng: @${given} chuẩn bị báo cáo doanh thu, hạn thứ 6 nhé`,
    `${day}, 08:01 - Trưởng phòng: Cả nhà ăn trưa chưa`,
    `${day}, 08:02 - ${me.nv.full_name}: Dạ em nhận @Trưởng phòng`,
    `${day}, 08:03 - Kế toán: ${me.nv.full_name} ơi xem lại hồ sơ`,
    `01/01/2020, 08:00 - Trưởng phòng: @${given} việc cũ quá hạn lấy`,
  ].join('\n');
  const r = await api('nv', '/workplus/wa/import', 'POST', { file_name: 'WhatsApp Chat with Phòng CNTT.txt', content: Buffer.from(txt).toString('base64') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.added, 2); assert.equal(r.body.chat, 'Phòng CNTT');
  assert.equal((await api('nv', '/workplus/wa/import', 'POST', { file_name: 'x.txt', content: Buffer.from(txt).toString('base64'), chat_name: 'Phòng CNTT' })).body.added, 0, 'không nhập trùng');
  const list = (await api('nv', '/workplus/wa/messages?status=new')).body;
  assert.equal(list.length, 2);
  const assign = list.find((x) => x.reason === 'assign'); assert.ok(assign); assert.match(assign.body, /doanh thu/);
  assert.equal((await api('tp', '/workplus/wa/messages')).body.length, 0, 'hộp tin riêng từng người');
  const t = await api('nv', '/tasks', 'POST', { title: 'Chuẩn bị báo cáo doanh thu', assignee_id: me.nv.id });
  assert.equal((await api('nv', `/workplus/wa/messages/${assign.id}/link`, 'POST', { task_id: t.body.id })).status, 200);
  assert.equal((await api('tp', `/workplus/wa/messages/${assign.id}/link`, 'POST', { task_id: t.body.id })).status, 404);
  const ov = (await api('nv', '/workplus/overview')).body;
  assert.equal(ov.wa_new, 1); assert.ok(ov.mine_open >= 1);
  await pool.query('DELETE FROM tasks WHERE id = $1', [t.body.id]);
});

test('Webhook WhatsApp Cloud API: kiểm token, chữ ký, ghi tin nhắc đến người dùng', async () => {
  assert.equal((await api('nv', '/workplus/wa/cloud', 'PUT', { enabled: true, verify_token: 'x' })).status, 403);
  await api('admin', '/workplus/wa/cloud', 'PUT', { enabled: true, verify_token: 'amc-verify', app_secret: 'bimat123' });
  assert.equal((await fetch(`${base}/workplus/wa/webhook?hub.mode=subscribe&hub.verify_token=amc-verify&hub.challenge=42`).then((r) => r.text())), '42');
  assert.equal((await fetch(`${base}/workplus/wa/webhook?hub.mode=subscribe&hub.verify_token=sai&hub.challenge=42`)).status, 403);
  await api('nv', '/workplus/wa/profile', 'PUT', { phone: '0912345678', names: [me.nv.full_name], keywords: [] });
  const body = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '84988888888', profile: { name: 'Giám đốc' } }], messages: [{ id: 'wamid.1', from: '84988888888', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Giao @84912345678 lập kế hoạch bảo trì tháng 12' } }] } }] }] });
  const send = (sig) => fetch(`${base}/workplus/wa/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body });
  assert.equal((await send('sha256=sai')).status, 401);
  assert.equal((await send('sha256=' + crypto.createHmac('sha256', 'bimat123').update(body).digest('hex'))).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const list = (await api('nv', '/workplus/wa/messages')).body;
  assert.ok(list.some((x) => x.source === 'cloud' && /bảo trì/.test(x.body) && x.reason === 'assign'));
});

test('Nhận tin do Claude in Chrome đọc từ WhatsApp Web + lọc theo người gửi / nhóm', async () => {
  await pool.query(`DELETE FROM settings WHERE key = $1`, [`wa_profile:${me.nv.id}`]);
  const given = me.nv.full_name.split(' ').pop();
  const msgs = [
    { chat_name: 'Ban điều hành', sender_name: 'Giám đốc', sender_phone: '+84 988 888 888', body: `@${given} gửi anh kế hoạch quý 1 trước thứ 6`, sent_at: new Date().toISOString(), ext_id: 'a1' },
    { chat_name: 'Ban điều hành', sender_name: 'Giám đốc', body: 'Cả nhà nghỉ lễ vui vẻ', ext_id: 'a2' },
    { chat_name: 'Kỹ thuật', sender_name: 'Kỹ sư Lâm', body: `${me.nv.full_name} check lại máy bơm`, ext_id: 'a3' },
    { chat_name: 'Kỹ thuật', sender_name: me.nv.full_name, body: `@${given} tự nhắc`, ext_id: 'a4' },
  ];
  const r = await api('nv', '/workplus/wa/ingest', 'POST', { messages: msgs });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.added, 2);
  assert.equal((await api('nv', '/workplus/wa/ingest', 'POST', { messages: msgs })).body.added, 0, 'không trùng');
  assert.equal((await api('nv', '/workplus/wa/ingest', 'POST', { messages: [msgs[1]], keep_all: true })).body.added, 1, 'giữ hết khi đã lọc sẵn');
  const bySender = (await api('nv', '/workplus/wa/messages?sender=' + encodeURIComponent('988 888'))).body;
  assert.equal(bySender.length, 1);
  const byChat = (await api('nv', '/workplus/wa/messages?chat=' + encodeURIComponent('Kỹ thuật'))).body;
  assert.equal(byChat.length, 1); assert.equal(byChat[0].source, 'chrome');
  const f = (await api('nv', '/workplus/wa/facets')).body;
  assert.ok(f.senders.some((x) => x.name === 'Giám đốc' && x.n >= 2)); assert.ok(f.chats.some((x) => x.name === 'Kỹ thuật'));
});

test('Chia 2 mục: nhắc đến / nhắn cho tôi và thông báo từ các nhóm', async () => {
  await pool.query('DELETE FROM wa_messages');
  const r = await api('nv', '/workplus/wa/ingest', 'POST', { messages: [
    { chat_name: 'Hạnh Nhân Sự', sender_name: 'Hạnh Nhân Sự', body: 'Anh ơi gửi em bảng chấm công', kind: 'direct', ext_id: 'd1' },
    { chat_name: 'Điện rác - Phòng trung tâm', sender_name: 'Khánh Ly', body: 'THÔNG BÁO CUỘC HỌP Kính gửi các phòng, họp lúc 9h', kind: 'group', ext_id: 'g1' },
    { chat_name: 'Điện rác - Phòng trung tâm', sender_name: 'Khánh Ly', body: 'ok anh', kind: 'group', ext_id: 'g2' },
    { chat_name: 'VP Tập đoàn', sender_name: 'Thảo', body: 'nhờ anh xem lại quy trình', kind: 'mention', ext_id: 'm1' },
    { chat_name: 'Hạnh Nhân Sự', sender_name: 'Hạnh Nhân Sự', body: 'email mới: a@b.vn Pass: Abc123@ liên hệ anh', kind: 'direct', ext_id: 's1' },
    { chat_name: 'Thảo', sender_name: 'Thảo', body: 'Cuộc gọi thoại nhỡ', kind: 'direct', ext_id: 'c1' },
  ] });
  assert.deepEqual(r.body.counts, { me: 2, group: 1 });
  const me1 = (await api('nv', '/workplus/wa/messages?cat=me')).body;
  assert.equal(me1.length, 2); assert.ok(me1.some((x) => x.reason === 'direct'));
  const g = (await api('nv', '/workplus/wa/messages?cat=group')).body;
  assert.equal(g.length, 1); assert.equal(g[0].reason, 'notice');
  const ov = (await api('nv', '/workplus/overview')).body;
  assert.equal(ov.wa_new_me, 2); assert.equal(ov.wa_new_group, 1);
  assert.equal((await api('nv', '/workplus/wa/facets?cat=group')).body.chats[0].name, 'Điện rác - Phòng trung tâm');
});
