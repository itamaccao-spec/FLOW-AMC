/** Bảo mật đăng nhập: khóa sau 5 lần sai, xác thực 2 lớp bắt buộc cho admin */
require('dotenv').config();
process.env.MFA_ROLES = 'admin';
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
const totp = require('../src/lib/totp');

let server; let base;
async function post(path, body, token) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const reset = () => pool.query(`UPDATE users SET failed_logins = 0, lock_count = 0, locked_until = NULL, totp_secret = NULL, totp_enabled = FALSE, totp_last_step = NULL
  WHERE username IN ('admin','nv.cntt1')`);

test.before(async () => { await reset(); server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`; });
test.after(async () => { await reset(); server.close(); await pool.end(); });

test('TOTP khớp chuẩn RFC 6238', () => {
  // vector chuẩn: secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ), T=59s → 287082
  assert.equal(totp.code('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');
});

test('Sai 5 lần → khóa tài khoản, admin mở khóa', async () => {
  for (let i = 1; i <= 4; i++) {
    const r = await post('/auth/login', { username: 'nv.cntt1', password: 'sai' + i });
    assert.equal(r.status, 401); assert.match(r.body.error, new RegExp(`Còn ${5 - i} lần`));
  }
  const r5 = await post('/auth/login', { username: 'nv.cntt1', password: 'sai5' });
  assert.match(r5.body.error, /tạm khóa/);
  const ok = await post('/auth/login', { username: 'nv.cntt1', password: '123456' });
  assert.equal(ok.status, 423, 'đúng mật khẩu vẫn bị chặn khi đang khóa');
  await pool.query("UPDATE users SET locked_until = NULL WHERE username = 'nv.cntt1'");
  const ok2 = await post('/auth/login', { username: 'nv.cntt1', password: '123456' });
  assert.equal(ok2.status, 200); assert.ok(ok2.body.token);
  const { rows: [u] } = await pool.query("SELECT failed_logins, lock_count FROM users WHERE username = 'nv.cntt1'");
  assert.deepEqual([u.failed_logins, u.lock_count], [0, 0]);
});

test('Khóa lần 3 liên tiếp → khóa đến khi quản trị mở', async () => {
  await pool.query("UPDATE users SET lock_count = 2 WHERE username = 'nv.cntt1'");
  for (let i = 0; i < 5; i++) await post('/auth/login', { username: 'nv.cntt1', password: 'x' });
  const r = await post('/auth/login', { username: 'nv.cntt1', password: '123456' });
  assert.equal(r.status, 423); assert.match(r.body.error, /Liên hệ quản trị/);
  await reset();
});

test('Admin bắt buộc 2FA: thiết lập bằng QR rồi các lần sau phải nhập mã', async () => {
  const r1 = await post('/auth/login', { username: 'admin', password: 'Admin@123' });
  assert.equal(r1.status, 200); assert.equal(r1.body.mfa, 'setup'); assert.ok(!r1.body.token);
  assert.match(r1.body.qr, /^data:image\/png;base64,/);
  const bad = await post('/auth/mfa', { ticket: r1.body.ticket, code: '000000' });
  assert.equal(bad.status, 401);
  const ok = await post('/auth/mfa', { ticket: r1.body.ticket, code: totp.code(r1.body.secret, totp.stepNow()) });
  assert.equal(ok.status, 200); assert.ok(ok.body.token);

  const r2 = await post('/auth/login', { username: 'admin', password: 'Admin@123' });
  assert.equal(r2.body.mfa, 'verify'); assert.ok(!r2.body.secret, 'không lộ lại khóa bí mật');
  // mã vừa dùng không dùng lại được
  const replay = await post('/auth/mfa', { ticket: r2.body.ticket, code: totp.code(r1.body.secret, totp.stepNow()) });
  assert.equal(replay.status, 401);
  const forged = await post('/auth/mfa', { ticket: r2.body.ticket.slice(0, -3) + 'abc', code: '123456' });
  assert.equal(forged.status, 401);

  // quản trị đặt lại 2FA của người khác + mở khóa
  const res = await post('/account/users/' + (await pool.query("SELECT id FROM users WHERE username='nv.cntt1'")).rows[0].id + '/unlock', {}, ok.body.token);
  assert.equal(res.status, 200);
});
