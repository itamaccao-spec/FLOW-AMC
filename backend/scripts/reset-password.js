/** Đặt lại mật khẩu 1 tài khoản AMACCAO FLOW (chạy trên máy chủ): node scripts/reset-password.js <ten-dang-nhap> */
require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');
(async () => {
  const user = process.argv[2] || 'admin';
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((r) => rl.question(q, r));
  const { rows: [u] } = await pool.query('SELECT id, username, full_name, is_active, totp_enabled FROM users WHERE lower(username) = lower($1)', [user]);
  if (!u) { console.log(`Không có tài khoản "${user}"`); process.exit(1); }
  console.log(`Tài khoản: ${u.username} – ${u.full_name}`);
  const p1 = await ask('Mật khẩu mới (tối thiểu 8 ký tự): ');
  const p2 = await ask('Nhập lại mật khẩu mới: ');
  const mfa = u.totp_enabled ? (await ask('Đặt lại xác thực 2 lớp (khi mất điện thoại)? (c/k): ')).trim().toLowerCase() === 'c' : false;
  rl.close();
  if (p1.length < 8) { console.log('Mật khẩu quá ngắn'); process.exit(1); }
  if (p1 !== p2) { console.log('Hai lần nhập không khớp'); process.exit(1); }
  await pool.query(`UPDATE users SET password_hash = $1, is_active = TRUE, failed_logins = 0, lock_count = 0, locked_until = NULL
     ${mfa ? ', totp_secret = NULL, totp_enabled = FALSE, totp_last_step = NULL' : ''} WHERE id = $2`, [await bcrypt.hash(p1, 10), u.id]);
  console.log('✓ Đã đặt lại mật khẩu và mở khóa tài khoản.' + (mfa ? ' Lần đăng nhập tới sẽ quét lại mã QR.' : ''));
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
