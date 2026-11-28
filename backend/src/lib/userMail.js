const { query } = require('../db');
const { open } = require('./secretBox');
const COLS = 'email, secret_enc, kind, imap_host, imap_port, imap_secure, imap_folders, tls_insecure';
/** Chuyển dòng DB → tài khoản IMAP dùng cho gmailSync */
function toAccount(g, pass) {
  const acc = { user: g.email, pass, kind: g.kind || 'gmail' };
  if (acc.kind === 'imap') {
    Object.assign(acc, {
      host: g.imap_host, port: g.imap_port || (g.imap_secure === false ? 143 : 993), secure: g.imap_secure !== false,
      insecure: !!g.tls_insecure, folders: String(g.imap_folders || 'INBOX').split(',').map((s) => s.trim()).filter(Boolean),
    });
  }
  return acc;
}
/** Email người dùng đã kết nối (Gmail hoặc mail công ty IMAP) → tài khoản hoặc null */
async function mailAccount(userId) {
  const { rows: [g] } = await query(`SELECT ${COLS} FROM user_mail_accounts WHERE user_id = $1`, [userId]);
  if (!g) return null;
  let pass;
  try { pass = open(g.secret_enc); } catch {
    throw Object.assign(new Error('Không giải mã được mật khẩu email đã lưu (khóa bảo mật máy chủ đã đổi). Vui lòng kết nối lại email ở trang Tài khoản của tôi.'), { status: 400 });
  }
  return toAccount(g, pass);
}
module.exports = { mailAccount, toAccount };
