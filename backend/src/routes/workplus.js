/** Work+: số liệu nhanh + kết nối WhatsApp (lấy tin giao việc / nhắc đến tôi để chuyển thành công việc) */
const router = require('express').Router();
const crypto = require('crypto');
const path = require('path');
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');

const DEFAULT_KEYWORDS = ['giao', 'nhờ', 'làm giúp', 'xử lý', 'deadline', 'hạn', 'gấp', 'khẩn', 'cần', 'kiểm tra', 'báo cáo', 'gửi', 'hoàn thành', 'triển khai', 'chuẩn bị', 'liên hệ', 'phụ trách'];
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const digits = (s) => String(s || '').replace(/\D/g, '');
const phoneTail = (s) => digits(s).slice(-9); // 9 số cuối: 0912… = 84912…

async function getSetting(key) { const r = (await query('SELECT value FROM settings WHERE key = $1', [key])).rows[0]; try { return r ? JSON.parse(r.value) : null; } catch { return null; } }
async function setSetting(key, v) { await query('INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, JSON.stringify(v)]); }

async function profileOf(u) {
  const p = (await getSetting(`wa_profile:${u.id}`)) || {};
  const given = u.full_name.trim().split(/\s+/).pop();
  return {
    phone: p.phone ?? u.phone ?? '',
    names: p.names?.length ? p.names : [u.full_name, given].filter((x, i, a) => x && a.indexOf(x) === i),
    keywords: p.keywords?.length ? p.keywords : DEFAULT_KEYWORDS,
    include_assign_all: !!p.include_assign_all,
    days: p.days || 30,
  };
}

/** Tin có nhắc đến người này không? (@tên, @số điện thoại, hoặc gọi đủ họ tên) */
function matchFor(prof, text) {
  const t = norm(text);
  const tail = phoneTail(prof.phone);
  const mention = prof.names.some((n) => {
    const x = norm(n).trim(); if (x.length < 2) return false;
    const esc = x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`@\\s?${esc}(?![a-z0-9])`).test(t) || (x.includes(' ') && new RegExp(`(^|[^a-z0-9])${esc}(?![a-z0-9])`).test(t));
  }) || (tail.length === 9 && digits(text.replace(/[^@\d\s+]/g, ' ').split('@').slice(1).join(' ')).includes(tail));
  const assign = prof.keywords.some((k) => { const x = norm(k).trim(); return x && new RegExp(`(^|[^a-z0-9])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(t); });
  if (mention) return assign ? 'assign' : 'mention';
  if (assign && prof.include_assign_all) return 'assign';
  return null;
}
const isMe = (prof, sender) => { const s = norm(sender).trim(); return ['ban', 'you', 'toi'].includes(s) || prof.names.some((n) => norm(n).trim() === s) || (phoneTail(sender).length === 9 && phoneTail(sender) === phoneTail(prof.phone)); };
const NOTICE = ['thong bao', 'kinh gui', 'quyet dinh', 'lich hop', 'cuoc hop', 'moi hop', 'cong van', 'ke hoach', 'luu y', 'khan', 'yeu cau', 'quy dinh', 'chi dao', 'tran trong'];
const isNotice = (text) => { const t = norm(text); return NOTICE.some((k) => t.includes(k)) || t.length > 400; };
// không lưu tin chứa mật khẩu / mã đăng nhập
const hasSecret = (t) => /(pass(word)?|mật khẩu|mat khau|\bmk\b|otp)\s*[:=]/i.test(String(t || ''));
const dedupKey = (...a) => crypto.createHash('sha256').update(a.join('|')).digest('hex').slice(0, 40);

/* ---------------- đọc file "Xuất đoạn chat" của WhatsApp (.txt / .zip) ---------------- */
const HEAD = /^‎?\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp][Mm]|SA|CH|sáng|chiều)?\]?\s*(?:[-–]\s*)?(.*)$/u;
function parseExport(text) {
  const out = []; let cur = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/[‎‏‪-‮]/g, '');
    const m = HEAD.exec(line);
    if (m) {
      const rest = m[8];
      const i = rest.indexOf(': ');
      if (i <= 0 || i > 80) { cur = null; continue; } // dòng hệ thống (tạo nhóm, thêm người…)
      let [d, mo, y, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'].map(Number);
      if (y < 100) y += 2000;
      if (mo > 12 && d <= 12) [d, mo] = [mo, d]; // định dạng tháng/ngày
      const ap = (m[7] || '').toLowerCase();
      if (['pm', 'ch', 'chiều'].includes(ap) && h < 12) h += 12;
      if (['am', 'sa', 'sáng'].includes(ap) && h === 12) h = 0;
      cur = { sent_at: new Date(y, mo - 1, d, h, mi, se), sender: rest.slice(0, i).trim(), body: rest.slice(i + 2) };
      out.push(cur);
    } else if (cur) cur.body += `\n${line}`;
  }
  return out.filter((x) => x.body && !/^<?(Media omitted|Đã bỏ qua tệp phương tiện|image omitted|video omitted|Tin nhắn này đã bị xóa|This message was deleted)>?$/i.test(x.body.trim()));
}

/* ---------------- WhatsApp Cloud API (Meta) – webhook công khai ---------------- */
router.get('/wa/webhook', ah(async (req, res) => {
  const cfg = (await getSetting('wa_cloud')) || {};
  if (cfg.enabled && req.query['hub.mode'] === 'subscribe' && cfg.verify_token && req.query['hub.verify_token'] === cfg.verify_token) return res.send(String(req.query['hub.challenge'] || ''));
  res.sendStatus(403);
}));
router.post('/wa/webhook', ah(async (req, res) => {
  const cfg = (await getSetting('wa_cloud')) || {};
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const sig = String(req.get('x-hub-signature-256') || '');
  const want = 'sha256=' + crypto.createHmac('sha256', cfg.app_secret || '').update(raw).digest('hex');
  if (!cfg.enabled || !cfg.app_secret || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return res.sendStatus(401);
  res.sendStatus(200); // trả lời Meta ngay, xử lý sau
  let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return; }
  const users = (await query('SELECT id, full_name, phone FROM users WHERE is_active')).rows;
  const profs = await Promise.all(users.map(async (u) => ({ u, p: await profileOf(u) })));
  for (const e of body.entry || []) for (const ch of e.changes || []) {
    const v = ch.value || {};
    const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
    for (const m of v.messages || []) {
      const text = m.text?.body || m.image?.caption || m.document?.caption || m.video?.caption || '';
      if (!text) continue;
      const sentAt = new Date(Number(m.timestamp) * 1000);
      const senderName = names[m.from] || m.from;
      const chat = m.group_id ? `Nhóm WhatsApp ${m.group_id}` : 'Số WhatsApp doanh nghiệp';
      const owners = [];
      for (const { u, p } of profs) {
        if (phoneTail(p.phone) && phoneTail(p.phone) === phoneTail(m.from)) continue; // không lấy tin mình gửi… (trừ khi gửi riêng cho số doanh nghiệp, xử lý bên dưới)
        const r = matchFor(p, text); if (r) owners.push([u, r]);
      }
      if (!owners.length && !m.group_id) { const self = profs.find(({ p }) => phoneTail(p.phone) && phoneTail(p.phone) === phoneTail(m.from)); if (self) owners.push([self.u, 'direct']); }
      for (const [u, reason] of owners) {
        const r = await query(`INSERT INTO wa_messages(owner_id, source, dedup, chat_name, sender_name, sender_phone, body, sent_at, reason)
          VALUES ($1,'cloud',$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`, [u.id, dedupKey('cloud', m.id), chat, senderName, m.from, text.slice(0, 5000), sentAt, reason]);
        if (r.rowCount) await notify([u.id], `WhatsApp: ${senderName} ${reason === 'direct' ? 'gửi' : 'nhắc đến bạn'}: ${text.replace(/\s+/g, ' ').slice(0, 70)}`, '/workplus?view=whatsapp');
      }
    }
  }
}));

router.use(requireAuth);
router.use(requireApp('work'));

/* ---------------- số liệu cho thanh bên Work+ ---------------- */
router.get('/overview', ah(async (req, res) => {
  const u = req.user.id;
  const { rows: [r] } = await query(`SELECT
      COUNT(*) FILTER (WHERE assignee_id = $1 AND status IN ('todo','in_progress','review'))::int AS mine_open,
      COUNT(*) FILTER (WHERE assignee_id = $1 AND status IN ('todo','in_progress','review') AND due_date < CURRENT_DATE)::int AS mine_overdue,
      COUNT(*) FILTER (WHERE assigner_id = $1 AND assignee_id <> $1 AND status IN ('todo','in_progress','review'))::int AS assigned_open,
      COUNT(*) FILTER (WHERE assigner_id = $1 AND assignee_id <> $1 AND status = 'review')::int AS assigned_review,
      (SELECT COUNT(*)::int FROM task_followers f JOIN tasks x ON x.id = f.task_id WHERE f.user_id = $1 AND x.status IN ('todo','in_progress','review')) AS following_open,
      (SELECT COUNT(*)::int FROM wa_messages w WHERE w.owner_id = $1 AND w.status = 'new') AS wa_new,
      (SELECT COUNT(*)::int FROM wa_messages w WHERE w.owner_id = $1 AND w.status = 'new' AND w.category = 'me') AS wa_new_me,
      (SELECT COUNT(*)::int FROM wa_messages w WHERE w.owner_id = $1 AND w.status = 'new' AND w.category = 'group') AS wa_new_group
    FROM tasks`, [u]);
  res.json({ ...r, wa_last_sync: await getSetting(`wa_last_sync:${u}`) });
}));

/* ---------------- hồ sơ nhận diện của tôi trên WhatsApp ---------------- */
router.get('/wa/profile', ah(async (req, res) => res.json({ ...(await profileOf(req.user)), default_keywords: DEFAULT_KEYWORDS })));
router.put('/wa/profile', ah(async (req, res) => {
  const b = validate(z.object({
    phone: z.string().max(30).default(''), names: z.array(z.string().trim().min(2).max(80)).max(10).default([]),
    keywords: z.array(z.string().trim().min(1).max(40)).max(50).default([]), include_assign_all: z.boolean().default(false), days: z.number().int().min(1).max(3650).default(30),
  }), req.body);
  await setSetting(`wa_profile:${req.user.id}`, b);
  res.json(await profileOf(req.user));
}));

/* ---------------- nhập file xuất đoạn chat ---------------- */
router.post('/wa/import', ah(async (req, res) => {
  const b = validate(z.object({ file_name: z.string().max(255), content: z.string().max(50_000_000), chat_name: z.string().max(200).optional() }), req.body);
  let buf = Buffer.from(b.content, 'base64');
  let text;
  if (buf[0] === 0x50 && buf[1] === 0x4b) { // .zip (iPhone: _chat.txt)
    const AdmZip = require('adm-zip');
    const entry = new AdmZip(buf).getEntries().find((e) => /\.txt$/i.test(e.entryName));
    if (!entry) throw httpError(400, 'Trong file zip không có đoạn chat (.txt)');
    text = entry.getData().toString('utf8');
  } else text = buf.toString('utf8');
  buf = null;
  const msgs = parseExport(text);
  if (!msgs.length) throw httpError(400, 'Không đọc được tin nhắn – hãy dùng chức năng "Xuất đoạn chat" của WhatsApp (chọn "Không kèm phương tiện")');
  const chat = (b.chat_name || path.basename(b.file_name).replace(/\.(txt|zip)$/i, '').replace(/^(WhatsApp Chat with|WhatsApp Chat -|Đoạn chat WhatsApp với|Chat WhatsApp với)\s*/i, '')).slice(0, 200) || 'WhatsApp';
  const prof = await profileOf(req.user);
  const since = Date.now() - prof.days * 86400000;
  const isGroup = new Set(msgs.map((x) => x.sender)).size >= 3; // nhóm: từ 3 người gửi trở lên
  let found = 0; let added = 0;
  for (const m of msgs) {
    if (m.sent_at.getTime() < since || isMe(prof, m.sender) || hasSecret(m.body)) continue;
    let reason = matchFor(prof, m.body); let cat = 'me';
    if (!reason && isGroup && isNotice(m.body)) { reason = 'notice'; cat = 'group'; }
    if (!reason) continue;
    found++;
    const r = await query(`INSERT INTO wa_messages(owner_id, source, dedup, chat_name, sender_name, body, sent_at, reason, category)
      VALUES ($1,'import',$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`, [req.user.id, dedupKey(chat, m.sender, m.sent_at.toISOString(), m.body), chat, m.sender.slice(0, 200), m.body.slice(0, 5000), m.sent_at, reason, cat]);
    added += r.rowCount;
  }
  res.json({ total: msgs.length, found, added, chat, days: prof.days });
}));

/* ---------------- nhận tin do Claude in Chrome đọc từ WhatsApp Web của chính người dùng ---------------- */
router.post('/wa/ingest', ah(async (req, res) => {
  const b = validate(z.object({
    messages: z.array(z.object({
      chat_name: z.string().max(200).default('WhatsApp'), sender_name: z.string().max(200).default(''), sender_phone: z.string().max(30).optional(),
      body: z.string().min(1).max(5000), sent_at: z.string().max(40).optional(), ext_id: z.string().max(200).optional(),
      kind: z.enum(['mention', 'direct', 'group']).optional(), // Chrome tự phân loại: có @ nhắc tôi / chat riêng với tôi / tin trong nhóm
    })).max(500),
    keep_all: z.boolean().default(false), // true: tin đã được lọc sẵn theo tên/SĐT trên WhatsApp – giữ hết
  }), req.body);
  const prof = await profileOf(req.user);
  let found = 0; let added = 0; const counts = { me: 0, group: 0 };
  for (const m of b.messages) {
    if (isMe(prof, m.sender_name) || hasSecret(m.body) || /^(Cuộc gọi|Missed (voice|video) call)/i.test(m.body)) continue;
    const hit = matchFor(prof, m.body);
    let reason = null; let cat = 'me';
    if (m.kind === 'direct') reason = hit === 'assign' ? 'assign' : 'direct';
    else if (hit || m.kind === 'mention') reason = hit === 'assign' ? 'assign' : 'mention';
    else if (m.kind === 'group' && (b.keep_all || isNotice(m.body))) { reason = 'notice'; cat = 'group'; }
    else if (b.keep_all) reason = 'mention';
    if (!reason) continue;
    found++;
    const at = m.sent_at && !Number.isNaN(Date.parse(m.sent_at)) ? new Date(m.sent_at) : null;
    const r = await query(`INSERT INTO wa_messages(owner_id, source, dedup, chat_name, sender_name, sender_phone, body, sent_at, reason, category)
      VALUES ($1,'chrome',$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
      [req.user.id, dedupKey(m.ext_id || '', m.chat_name, m.sender_name, at ? at.toISOString() : '', m.body), m.chat_name, m.sender_name || 'Không rõ', m.sender_phone || null, m.body, at, reason, cat]);
    added += r.rowCount; if (r.rowCount) counts[cat]++;
  }
  await setSetting(`wa_last_sync:${req.user.id}`, { at: new Date().toISOString(), total: b.messages.length, added });
  if (counts.me) await notify([req.user.id], `WhatsApp: ${counts.me} tin mới nhắc đến / nhắn cho bạn`, '/workplus?view=whatsapp');
  if (counts.group) await notify([req.user.id], `WhatsApp: ${counts.group} thông báo mới từ các nhóm`, '/workplus?view=wa-group');
  res.json({ total: b.messages.length, found, added, counts });
}));

/* ---------------- hộp tin ---------------- */
router.get('/wa/messages', ah(async (req, res) => {
  const params = [req.user.id]; const where = ['w.owner_id = $1'];
  if (['me', 'group'].includes(req.query.cat)) { params.push(req.query.cat); where.push(`w.category = $${params.length}`); }
  if (['new', 'task', 'ignored'].includes(req.query.status)) { params.push(req.query.status); where.push(`w.status = $${params.length}`); }
  if (req.query.sender) { params.push(`%${String(req.query.sender).slice(0, 100)}%`); where.push(`(w.sender_name ILIKE $${params.length} OR w.sender_phone ILIKE $${params.length})`); }
  if (req.query.chat) { params.push(String(req.query.chat).slice(0, 200)); where.push(`w.chat_name = $${params.length}`); }
  if (req.query.q) { params.push(`%${String(req.query.q).slice(0, 100)}%`); where.push(`w.body ILIKE $${params.length}`); }
  const { rows } = await query(`SELECT w.*, t.title AS task_title, t.status AS task_status FROM wa_messages w LEFT JOIN tasks t ON t.id = w.task_id
    WHERE ${where.join(' AND ')} ORDER BY w.sent_at DESC NULLS LAST, w.id DESC LIMIT 300`, params);
  res.json(rows);
}));
async function mine(req) {
  const { rows: [w] } = await query('SELECT * FROM wa_messages WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
  if (!w) throw httpError(404, 'Không tìm thấy tin nhắn');
  return w;
}
router.get('/wa/facets', ah(async (req, res) => {
  const cat = ['me', 'group'].includes(req.query.cat) ? req.query.cat : null;
  const [s, c] = await Promise.all([
    query(`SELECT sender_name AS name, MAX(sender_phone) AS phone, COUNT(*)::int AS n FROM wa_messages WHERE owner_id = $1 AND ($2::text IS NULL OR category = $2) GROUP BY sender_name ORDER BY n DESC LIMIT 100`, [req.user.id, cat]),
    query(`SELECT chat_name AS name, COUNT(*)::int AS n FROM wa_messages WHERE owner_id = $1 AND ($2::text IS NULL OR category = $2) GROUP BY chat_name ORDER BY n DESC LIMIT 100`, [req.user.id, cat]),
  ]);
  res.json({ senders: s.rows, chats: c.rows });
}));
router.post('/wa/messages/:id(\\d+)/status', ah(async (req, res) => {
  const w = await mine(req);
  const { status } = validate(z.object({ status: z.enum(['new', 'ignored']) }), req.body);
  await query('UPDATE wa_messages SET status = $2 WHERE id = $1', [w.id, status]);
  res.json({ ok: true });
}));
router.post('/wa/messages/:id(\\d+)/link', ah(async (req, res) => {
  const w = await mine(req);
  const { task_id } = validate(z.object({ task_id: z.number().int() }), req.body);
  const { rows: [t] } = await query('SELECT id FROM tasks WHERE id = $1 AND (assigner_id = $2 OR assignee_id = $2)', [task_id, req.user.id]);
  if (!t) throw httpError(400, 'Công việc không hợp lệ');
  await query(`UPDATE wa_messages SET status = 'task', task_id = $2 WHERE id = $1`, [w.id, t.id]);
  res.json({ ok: true });
}));
router.delete('/wa/messages', ah(async (req, res) => {
  const r = await query(`DELETE FROM wa_messages WHERE owner_id = $1 AND status = 'ignored'`, [req.user.id]);
  res.json({ deleted: r.rowCount });
}));

/* ---------------- cấu hình WhatsApp Cloud API (quản trị) ---------------- */
router.get('/wa/cloud', ah(async (req, res) => {
  if (req.user.role !== 'admin') throw httpError(403, 'Chỉ quản trị hệ thống');
  const c = (await getSetting('wa_cloud')) || {};
  res.json({ enabled: !!c.enabled, verify_token: c.verify_token || '', has_secret: !!c.app_secret });
}));
router.put('/wa/cloud', ah(async (req, res) => {
  if (req.user.role !== 'admin') throw httpError(403, 'Chỉ quản trị hệ thống');
  const b = validate(z.object({ enabled: z.boolean(), verify_token: z.string().max(200), app_secret: z.string().max(200).optional() }), req.body);
  const c = (await getSetting('wa_cloud')) || {};
  await setSetting('wa_cloud', { enabled: b.enabled, verify_token: b.verify_token, app_secret: b.app_secret || c.app_secret || '' });
  res.json({ ok: true });
}));

module.exports = router;
module.exports.parseExport = parseExport;
module.exports.matchFor = matchFor;
