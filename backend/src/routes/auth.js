const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { query } = require('../db');
const { signToken, requireAuth, ROLE_LABEL } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');

const jwt = require('jsonwebtoken');
const totp = require('../lib/totp');
const { loginLimiter, ipOf } = require('../lib/guard');

/* ---- Khóa tài khoản khi sai nhiều lần ----
 * Sai 5 lần liên tiếp → khóa 15 phút. Bị khóa lần thứ 3 liên tiếp → khóa đến khi quản trị mở. */
const MAX_FAIL = 5;
const LOCK_MIN = 15;
const MAX_LOCKS = 3;
// vai trò bắt buộc xác thực 2 lớp – mặc định TẮT; bật bằng .env MFA_ROLES=admin (máy chủ phải đúng giờ)
const mfaRoles = () => (process.env.MFA_ROLES ?? '').split(/[\s,]+/).filter(Boolean);
const DUMMY_HASH = bcrypt.hashSync('amaccao-dummy', 10);
const TICKET_SECRET = (process.env.JWT_SECRET || '') + ':mfa';

const fmtTime = (d) => new Date(d).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
function lockedMsg(u) {
  if (new Date(u.locked_until).getFullYear() > 9000) return 'Tài khoản đã bị khóa do nhập sai nhiều lần. Liên hệ quản trị hệ thống để mở khóa';
  return `Tài khoản tạm khóa đến ${fmtTime(u.locked_until)} do nhập sai ${MAX_FAIL} lần. Thử lại sau hoặc liên hệ quản trị`;
}
async function registerFail(u) {
  const { rows: [r] } = await query(
    `UPDATE users SET failed_logins = failed_logins + 1 WHERE id = $1 RETURNING failed_logins, lock_count`, [u.id]);
  if (r.failed_logins < MAX_FAIL) return `Sai thông tin đăng nhập. Còn ${MAX_FAIL - r.failed_logins} lần thử trước khi tài khoản bị khóa`;
  const permanent = r.lock_count + 1 >= MAX_LOCKS;
  const { rows: [l] } = await query(
    `UPDATE users SET failed_logins = 0, lock_count = lock_count + 1,
            locked_until = CASE WHEN $2 THEN '9999-12-31'::timestamptz ELSE NOW() + ($3 || ' minutes')::interval END
      WHERE id = $1 RETURNING locked_until`, [u.id, permanent, String(LOCK_MIN)]);
  return lockedMsg(l);
}
const isLocked = (u) => u.locked_until && new Date(u.locked_until) > new Date();

async function finishLogin(req, res, u, remember = false) {
  await query('UPDATE users SET failed_logins = 0, lock_count = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1', [u.id]);
  await logLogin(req, u.id, u.username, true);
  res.json({ token: signToken(u, remember), remember });
}
const logLogin = (req, uid, username, ok) => query(
  'INSERT INTO login_log(user_id, username, success, ip, user_agent) VALUES ($1,$2,$3,$4,$5)',
  [uid || null, String(username).slice(0, 60), ok, ipOf(req).slice(0, 60), String(req.headers['user-agent'] || '').slice(0, 300)]).catch(() => {});

router.post('/login', loginLimiter, ah(async (req, res) => {
  const { username, password, remember } = validate(
    z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200), remember: z.boolean().optional().default(false) }),
    req.body
  );
  const { rows } = await query(
    `SELECT id, username, password_hash, role, is_active, locked_until, totp_enabled, totp_secret
       FROM users WHERE lower(username) = lower($1)`, [username]);
  const u = rows[0];
  if (!u) {
    await bcrypt.compare(password, DUMMY_HASH); // cân bằng thời gian, không lộ tài khoản có tồn tại
    await logLogin(req, null, username, false);
    throw httpError(401, 'Sai tên đăng nhập hoặc mật khẩu');
  }
  if (isLocked(u)) { await logLogin(req, u.id, username, false); throw httpError(423, lockedMsg(u)); }
  if (!(await bcrypt.compare(password, u.password_hash))) {
    await logLogin(req, u.id, username, false);
    throw httpError(401, await registerFail(u));
  }
  if (!u.is_active) throw httpError(403, 'Tài khoản đã bị vô hiệu hóa');

  // Xác thực 2 lớp
  const needMfa = mfaRoles().includes(u.role);
  if (needMfa && u.totp_enabled && u.totp_secret) {
    const ticket = jwt.sign({ uid: u.id, step: 'verify', remember }, TICKET_SECRET, { expiresIn: '5m' });
    return res.json({ mfa: 'verify', ticket });
  }
  if (needMfa) {
    const secret = totp.newSecret();
    const ticket = jwt.sign({ uid: u.id, step: 'setup', secret, remember }, TICKET_SECRET, { expiresIn: '10m' });
    const uri = totp.uri(secret, u.username);
    const qr = await require('qrcode').toDataURL(uri, { margin: 1, width: 220 });
    return res.json({ mfa: 'setup', ticket, secret, uri, qr });
  }
  await finishLogin(req, res, u, remember);
}));

router.post('/mfa', loginLimiter, ah(async (req, res) => {
  const b = validate(z.object({ ticket: z.string().min(10).max(2000), code: z.string().trim().min(6).max(10) }), req.body);
  let t;
  try { t = jwt.verify(b.ticket, TICKET_SECRET); } catch { throw httpError(401, 'Phiên xác thực đã hết hạn, vui lòng đăng nhập lại'); }
  const { rows: [u] } = await query(
    'SELECT id, username, role, is_active, locked_until, totp_enabled, totp_secret, totp_last_step FROM users WHERE id = $1', [t.uid]);
  if (!u || !u.is_active) throw httpError(401, 'Tài khoản không còn hiệu lực');
  if (isLocked(u)) throw httpError(423, lockedMsg(u));
  const secret = t.step === 'setup' ? t.secret : u.totp_secret;
  if (!secret || (t.step === 'verify' && !u.totp_enabled)) throw httpError(400, 'Vui lòng đăng nhập lại');
  const step = totp.verify(secret, b.code, t.step === 'verify' ? u.totp_last_step : null);
  if (step == null) {
    await logLogin(req, u.id, u.username, false);
    throw httpError(401, (await registerFail(u)).replace('Sai thông tin đăng nhập', 'Mã xác thực không đúng'));
  }
  await query('UPDATE users SET totp_secret = $1, totp_enabled = TRUE, totp_last_step = $2 WHERE id = $3', [secret, step, u.id]);
  await finishLogin(req, res, u, !!t.remember);
}));

router.get('/me', requireAuth, ah(async (req, res) => {
  res.json({ ...req.user, role_label: ROLE_LABEL[req.user.role], perms: require('../lib/perm').permSummary(req.user), ...(await require('../lib/features').forUser()) });
}));

router.post('/change-password', requireAuth, ah(async (req, res) => {
  const { old_password, new_password } = validate(
    z.object({ old_password: z.string().min(1), new_password: z.string().min(8, 'tối thiểu 8 ký tự').max(200) }),
    req.body
  );
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(old_password, rows[0].password_hash))) throw httpError(400, 'Mật khẩu cũ không đúng');
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(new_password, 10), req.user.id]);
  res.json({ ok: true });
}));

// ---- Email nhận hóa đơn của từng người: Gmail (Mật khẩu ứng dụng) hoặc mail công ty qua IMAP ----
const { seal } = require('../lib/secretBox');
const MAIL_COLS = 'email, kind, imap_host, imap_port, imap_secure, imap_folders, tls_insecure, verified_at, last_sync_at, last_error';
router.get('/gmail', requireAuth, ah(async (req, res) => {
  const { rows: [g] } = await query(`SELECT ${MAIL_COLS} FROM user_mail_accounts WHERE user_id = $1`, [req.user.id]);
  res.json({ account: g || null, shared: req.user.role === 'admin' ? process.env.GMAIL_USER || null : null });
}));
/** Chặn trỏ máy chủ IMAP vào mạng nội bộ / máy chủ app (trừ quản trị) */
async function checkImapHost(host, user) {
  const dns = require('dns').promises;
  const net = require('net');
  let ips = [];
  try { ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address); } catch {
    throw httpError(400, `Không tìm thấy máy chủ mail "${host}". Kiểm tra lại tên máy chủ IMAP (xem trong cài đặt tài khoản Outlook).`);
  }
  const priv = (ip) => /^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|fc|fd|fe80:)/i.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^::ffff:(127|10|192\.168)\./i.test(ip);
  if (user.role !== 'admin' && ips.some(priv)) throw httpError(400, 'Máy chủ mail trỏ vào mạng nội bộ – chỉ quản trị được cấu hình máy chủ dạng này');
}
router.put('/gmail', requireAuth, loginLimiter, ah(async (req, res) => {
  const kind = req.body?.kind === 'imap' ? 'imap' : 'gmail';
  const G = require('../lib/gmailSync');
  if (kind === 'gmail') {
    const b = validate(z.object({
      email: z.string().trim().toLowerCase().email('email không hợp lệ').max(255),
      app_password: z.string().transform((v) => v.replace(/\s+/g, '')).pipe(z.string().regex(/^[a-zA-Z]{16}$/, 'Mật khẩu ứng dụng gồm 16 chữ cái (Google hiển thị dạng xxxx xxxx xxxx xxxx)')),
    }), req.body);
    await G.testLogin({ user: b.email, pass: b.app_password });
    await query(`INSERT INTO user_mail_accounts(user_id, email, secret_enc, verified_at, kind, imap_host, imap_port, imap_folders, tls_insecure) VALUES ($1,$2,$3,NOW(),'gmail',NULL,NULL,NULL,FALSE)
       ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, secret_enc = EXCLUDED.secret_enc, verified_at = NOW(), last_error = NULL,
         kind = 'gmail', imap_host = NULL, imap_port = NULL, imap_folders = NULL, tls_insecure = FALSE`,
    [req.user.id, b.email, seal(b.app_password)]);
    return res.json({ ok: true, email: b.email, kind });
  }
  const b = validate(z.object({
    email: z.string().trim().toLowerCase().email('email không hợp lệ').max(255),
    password: z.string().max(200).optional().default(''),
    host: z.string().trim().toLowerCase().regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'Tên máy chủ IMAP không hợp lệ (vd mail.amaccao.vn)').max(255),
    port: z.coerce.number().int().refine((v) => [993, 143].includes(v), 'Cổng IMAP là 993 (SSL) hoặc 143').default(993),
    folders: z.string().max(500).optional().default('INBOX'),
    insecure: z.boolean().optional().default(false),
  }), req.body);
  await checkImapHost(b.host, req.user);
  // để trống mật khẩu = giữ mật khẩu đã lưu (cùng hộp thư)
  let pass = b.password;
  if (!pass) {
    const cur = await require('../lib/userMail').mailAccount(req.user.id).catch(() => null);
    if (!cur || cur.kind !== 'imap' || cur.user !== b.email) throw httpError(400, 'Nhập mật khẩu email');
    pass = cur.pass;
  }
  const folders = b.folders.split(',').map((x) => x.trim()).filter(Boolean).join(', ') || 'INBOX';
  const acc = { kind: 'imap', user: b.email, pass, host: b.host, port: b.port, secure: b.port === 993, insecure: b.insecure, folders: folders.split(', ') };
  const t = await G.testLogin(acc);
  await query(`INSERT INTO user_mail_accounts(user_id, email, secret_enc, verified_at, kind, imap_host, imap_port, imap_secure, imap_folders, tls_insecure) VALUES ($1,$2,$3,NOW(),'imap',$4,$5,$6,$7,$8)
     ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, secret_enc = EXCLUDED.secret_enc, verified_at = NOW(), last_error = NULL,
       kind = 'imap', imap_host = EXCLUDED.imap_host, imap_port = EXCLUDED.imap_port, imap_secure = EXCLUDED.imap_secure, imap_folders = EXCLUDED.imap_folders, tls_insecure = EXCLUDED.tls_insecure`,
  [req.user.id, b.email, seal(pass), b.host, b.port, b.port === 993, folders, b.insecure]);
  res.json({ ok: true, email: b.email, kind, folders: t.folders });
}));
router.post('/gmail/test', requireAuth, loginLimiter, ah(async (req, res) => {
  const acc = await require('../lib/userMail').mailAccount(req.user.id);
  if (!acc) throw httpError(400, 'Bạn chưa kết nối email');
  let t;
  try { t = await require('../lib/gmailSync').testLogin(acc); } catch (e) {
    await query('UPDATE user_mail_accounts SET last_error = $1 WHERE user_id = $2', [e.message.slice(0, 1000), req.user.id]);
    throw e;
  }
  await query('UPDATE user_mail_accounts SET verified_at = NOW(), last_error = NULL WHERE user_id = $1', [req.user.id]);
  res.json({ ok: true, folders: t.folders });
}));
router.delete('/gmail', requireAuth, ah(async (req, res) => {
  await query('DELETE FROM user_mail_accounts WHERE user_id = $1', [req.user.id]);
  res.json({ ok: true });
}));

// ---- Email thông báo ----
router.get('/email-notify', requireAuth, ah(async (req, res) => {
  const { rows: [u] } = await query('SELECT email, email_notify FROM users WHERE id=$1', [req.user.id]);
  res.json({ ...u, server_ready: require('../lib/mailer').isConfigured() });
}));
router.put('/email-notify', requireAuth, ah(async (req, res) => {
  const b = validate(z.object({ email_notify: z.enum(['off', 'important', 'all']), email: z.string().trim().email('email không hợp lệ').max(255).optional().or(z.literal('')) }), req.body);
  await query('UPDATE users SET email_notify=$1, email=COALESCE(NULLIF($2, \'\'), email) WHERE id=$3', [b.email_notify, b.email || '', req.user.id]);
  res.json({ ok: true });
}));
router.post('/email-test', requireAuth, ah(async (req, res) => {
  const { rows: [u] } = await query('SELECT email FROM users WHERE id=$1', [req.user.id]);
  if (!u.email) throw httpError(400, 'Tài khoản của bạn chưa có email');
  await require('../lib/mailer').sendTest(u.email);
  res.json({ ok: true, email: u.email });
}));

// ---- Giao diện theo tài khoản ----
const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'màu không hợp lệ');
const IMG = z.string().max(3_500_000, 'ảnh nền quá lớn (tối đa ~2,5MB)').refine(
  (v) => v === '' || /^\/bg\/[a-z0-9-]+\.(jpg|png|webp)$/.test(v) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
  'ảnh nền không hợp lệ');
const themeSchema = z.object({
  primary: HEX, text: HEX, muted: HEX,
  gradient: z.object({
    enabled: z.boolean(), colors: z.array(HEX).min(2).max(3), angle: z.number().int().min(0).max(360),
    sidebar: z.boolean(), header: z.boolean(), background: z.boolean(),
  }),
  bg: z.object({ image: IMG, blur: z.number().min(0).max(20), overlay: z.number().min(0).max(0.9), tone: z.enum(['light', 'dark']) }),
});

router.get('/theme', requireAuth, ah(async (req, res) => {
  const { rows } = await query('SELECT ui_theme FROM users WHERE id = $1', [req.user.id]);
  res.json({ theme: rows[0]?.ui_theme || null });
}));
router.put('/theme', requireAuth, ah(async (req, res) => {
  const theme = req.body?.theme === null ? null : validate(themeSchema, req.body?.theme);
  await query('UPDATE users SET ui_theme = $1 WHERE id = $2', [theme ? JSON.stringify(theme) : null, req.user.id]);
  res.json({ ok: true, theme });
}));

// ---- Ghim ứng dụng / mục menu ----
router.get('/pins', requireAuth, ah(async (req, res) => {
  const { rows } = await query('SELECT ui_pins FROM users WHERE id = $1', [req.user.id]);
  res.json({ pins: rows[0]?.ui_pins || [] });
}));
router.put('/pins', requireAuth, ah(async (req, res) => {
  const { pins } = validate(z.object({ pins: z.array(z.string().max(120).regex(/^(\/[\w\-/?=&.]*|group:[^<>"'`\\]{1,100})$/u, 'mục ghim không hợp lệ')).max(20) }), req.body);
  await query('UPDATE users SET ui_pins = $1 WHERE id = $2', [JSON.stringify([...new Set(pins)]), req.user.id]);
  res.json({ pins: [...new Set(pins)] });
}));

module.exports = router;
