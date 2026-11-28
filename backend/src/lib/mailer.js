/**
 * Gửi email thông báo (giao việc, nhiệm vụ quy trình, sắp / quá hạn…)
 * Cấu hình .env (ưu tiên SMTP_*, không có thì dùng hộp thư Gmail chung GMAIL_USER / GMAIL_APP_PASSWORD):
 *   SMTP_HOST=smtp.gmail.com  SMTP_PORT=465  SMTP_USER=...  SMTP_PASS=...  SMTP_FROM="AMACCAO FLOW <...>"
 *   APP_URL=http://27.72.100.88:5545   (đường dẫn trong email)
 *   MAIL_NOTIFY=off  để tắt hẳn
 */
const tls = require('tls');
const { query } = require('../db');

let transport = null;
function cfg() {
  const user = process.env.SMTP_USER || process.env.GMAIL_USER;
  const pass = (process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !pass || process.env.MAIL_NOTIFY === 'off') return null;
  return { host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT) || 465, user, pass,
    from: process.env.SMTP_FROM || `"AMACCAO FLOW" <${user}>` };
}
function getTransport() {
  const c = cfg();
  if (!c) return null;
  if (!transport) {
    let ca;
    try { if (typeof tls.getCACertificates === 'function') ca = [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]; } catch { /* Node cũ */ }
    transport = require('nodemailer').createTransport({ host: c.host, port: c.port, secure: c.port === 465, auth: { user: c.user, pass: c.pass },
      tls: ca ? { ca } : undefined, pool: true, maxConnections: 2 });
  }
  return { t: transport, from: c.from };
}
const isConfigured = () => !!cfg();

// Thông báo "quan trọng" (mặc định mới gửi email): được giao việc / nhiệm vụ, trả lại, sắp đến hạn, quá hạn, chờ duyệt
const IMPORTANT = /(giao việc|giao nhiệm vụ|chuyển cho bạn|trả lại cho bạn|giao cho bạn|chuyển giao|đến hạn|quá hạn|chờ nghiệm thu|chờ duyệt|cần duyệt|cần bạn|mời bạn)/i;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Gửi email cho người nhận thông báo theo cài đặt của từng người (không chặn luồng chính) */
function emailNotify(userIds, title, link) {
  const m = getTransport();
  if (!m || !userIds.length) return;
  setImmediate(async () => {
    try {
      const { rows } = await query(`SELECT email, full_name, email_notify FROM users WHERE id = ANY($1) AND is_active AND email IS NOT NULL AND email <> ''`, [userIds]);
      const base = (process.env.APP_URL || 'http://27.72.100.88:5545').replace(/\/$/, '');
      const url = base && link ? base + link : null;
      for (const u of rows) {
        if (u.email_notify === 'off' || (u.email_notify !== 'all' && !IMPORTANT.test(title))) continue;
        await m.t.sendMail({
          from: m.from, to: u.email, subject: `[AMACCAO FLOW] ${title}`.slice(0, 200),
          text: `Chào ${u.full_name},\n\n${title}\n${url ? `\nXem chi tiết: ${url}\n` : ''}\n— AMACCAO FLOW (tắt email tại Tài khoản của tôi)`,
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><p>Chào ${esc(u.full_name)},</p><p style="font-size:15px"><b>${esc(title)}</b></p>
            ${url ? `<p><a href="${esc(url)}" style="background:#302e6d;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none">Mở trong AMACCAO FLOW</a></p>` : ''}
            <p style="color:#888;font-size:12px">Email tự động từ AMACCAO FLOW. Tắt / chọn loại email tại Tài khoản của tôi.</p></div>`,
        }).catch((e) => console.warn('[mail]', u.email, e.message));
      }
    } catch (e) { console.warn('[mail]', e.message); }
  });
}
async function sendTest(to) {
  const m = getTransport();
  if (!m) throw Object.assign(new Error('Chưa cấu hình email gửi (SMTP_USER/SMTP_PASS hoặc GMAIL_USER/GMAIL_APP_PASSWORD trong .env)'), { status: 400 });
  await m.t.sendMail({ from: m.from, to, subject: '[AMACCAO FLOW] Email thử', text: 'Email thông báo của AMACCAO FLOW đã hoạt động.' });
}
module.exports = { emailNotify, sendTest, isConfigured };
