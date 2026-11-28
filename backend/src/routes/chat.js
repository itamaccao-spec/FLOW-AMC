/** Chat nội bộ giữa các tài khoản (kiểu Messenger): 1-1, nhóm, ảnh/tệp, đã xem, đang soạn; thời gian thực qua SSE */
const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');

const DIR = process.env.UPLOAD_DIR ? path.join(process.env.UPLOAD_DIR, 'chat') : path.join(__dirname, '..', '..', 'uploads', 'chat');
fs.mkdirSync(DIR, { recursive: true });
const SECRET = process.env.JWT_SECRET || 'dev';
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url').slice(0, 32);
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* ---------------- thời gian thực (SSE, chạy trong 1 tiến trình) ---------------- */
const subs = new Map(); // userId -> Set<res>
function publish(userIds, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const id of new Set(userIds)) for (const res of subs.get(id) || []) res.write(msg);
}
const memberIds = async (cid) => (await query('SELECT user_id FROM chat_members WHERE conversation_id = $1', [cid])).rows.map((r) => r.user_id);

// EventSource không gửi được header đăng nhập -> dùng mã ngắn hạn có chữ ký
router.get('/stream', (req, res) => {
  const [uid, exp, sig] = String(req.query.t || '').split('.');
  if (!uid || !(Number(exp) > Date.now() / 1000) || !safeEq(String(sig || ''), hmac(`chat:${uid}:${exp}`))) return res.status(401).end();
  const id = Number(uid);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  if (!subs.has(id)) subs.set(id, new Set());
  subs.get(id).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); subs.get(id)?.delete(res); });
});

/* ---------------- xem tệp (link có chữ ký) ---------------- */
const fileUrl = (mid) => { const e = Math.ceil(Date.now() / 3.6e6) * 3600 + 12 * 3600; return `/api/chat/file/${mid}?e=${e}&s=${hmac(`chatf:${mid}:${e}`)}`; };
router.get('/file/:id(\\d+)', ah(async (req, res) => {
  const id = Number(req.params.id); const e = Number(req.query.e);
  if (!(e > Date.now() / 1000) || !safeEq(String(req.query.s || ''), hmac(`chatf:${id}:${e}`))) throw httpError(403, 'Liên kết đã hết hạn – tải lại trang');
  const { rows: [m] } = await query('SELECT kind, file_name, mime, stored FROM chat_messages WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!m?.stored) throw httpError(404, 'Không tìm thấy tệp');
  res.setHeader('Content-Disposition', `${m.kind === 'file' || req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(m.file_name)}`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.type(m.mime);
  res.sendFile(path.join(DIR, path.basename(m.stored)));
}));

router.use(requireAuth);

router.get('/stream-token', (req, res) => {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  res.json({ token: `${req.user.id}.${exp}.${hmac(`chat:${req.user.id}:${exp}`)}` });
});

async function member(user, cid) {
  const { rows: [m] } = await query(`SELECT m.*, c.is_group, c.title FROM chat_members m JOIN chat_conversations c ON c.id = m.conversation_id
    WHERE m.conversation_id = $1 AND m.user_id = $2`, [cid, user.id]);
  if (!m) throw httpError(404, 'Không tìm thấy cuộc trò chuyện');
  return m;
}
const outMsg = (m) => ({
  id: Number(m.id), conversation_id: m.conversation_id, sender_id: m.sender_id, sender_name: m.sender_name, kind: m.kind,
  body: m.deleted_at ? null : m.body, deleted: !!m.deleted_at, created_at: m.created_at,
  ...(m.stored && !m.deleted_at ? { file_name: m.file_name, mime: m.mime, size: Number(m.size), url: fileUrl(m.id) } : {}),
});
const preview = (m) => (!m ? '' : m.deleted ? 'Tin nhắn đã bị thu hồi' : m.kind === 'image' ? '[Hình ảnh]' : m.kind === 'video' ? '[Video]' : m.kind === 'file' ? `[Tệp] ${m.file_name || ''}` : (m.body || ''));

/* ---------------- danh bạ ---------------- */
router.get('/users', ah(async (req, res) => {
  const q = `%${String(req.query.q || '').trim().slice(0, 60)}%`;
  const { rows } = await query(`SELECT u.id, u.full_name, u.position, c.name AS company_name, d.name AS department_name
    FROM users u LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.is_active AND u.id <> $1 AND (u.full_name ILIKE $2 OR u.username ILIKE $2 OR d.name ILIKE $2)
    ORDER BY (u.department_id = $3) DESC NULLS LAST, u.full_name LIMIT 30`, [req.user.id, q, req.user.department_id || 0]);
  res.json(rows);
}));

/* ---------------- danh sách cuộc trò chuyện ---------------- */
async function conversations(user, onlyId) {
  const params = [user.id];
  let extra = '';
  if (onlyId) { params.push(onlyId); extra = 'AND c.id = $2'; }
  const { rows } = await query(`
    SELECT c.id, c.is_group, c.title, c.last_message_at, m.last_read_id,
      (SELECT COUNT(*)::int FROM chat_messages x WHERE x.conversation_id = c.id AND x.id > m.last_read_id AND x.sender_id IS DISTINCT FROM $1) AS unread,
      (SELECT row_to_json(z) FROM (SELECT x.id, x.sender_id, x.kind, x.body, x.file_name, x.deleted_at IS NOT NULL AS deleted, x.created_at, u.full_name AS sender_name
         FROM chat_messages x LEFT JOIN users u ON u.id = x.sender_id WHERE x.conversation_id = c.id ORDER BY x.id DESC LIMIT 1) z) AS last,
      (SELECT json_agg(json_build_object('id', u.id, 'full_name', u.full_name, 'position', u.position, 'last_read_id', mm.last_read_id, 'is_admin', mm.is_admin, 'online', u.last_seen_at > NOW() - INTERVAL '5 minutes') ORDER BY u.full_name)
         FROM chat_members mm JOIN users u ON u.id = mm.user_id WHERE mm.conversation_id = c.id) AS members
    FROM chat_conversations c JOIN chat_members m ON m.conversation_id = c.id AND m.user_id = $1
    WHERE TRUE ${extra} ORDER BY c.last_message_at DESC LIMIT 100`, params);
  return rows.map((c) => {
    const others = c.members.filter((x) => x.id !== user.id);
    return {
      ...c, last_read_id: Number(c.last_read_id),
      name: c.is_group ? (c.title || others.map((x) => x.full_name.split(' ').pop()).join(', ') || 'Nhóm') : (others[0]?.full_name || 'Chỉ mình tôi'),
      peer: c.is_group ? null : others[0] || null,
      last: c.last ? { ...c.last, text: preview(c.last) } : null,
      members: c.members.map((x) => ({ ...x, last_read_id: Number(x.last_read_id) })),
    };
  });
}
router.get('/conversations', ah(async (req, res) => res.json(await conversations(req.user))));
router.get('/conversations/:id(\\d+)', ah(async (req, res) => {
  await member(req.user, Number(req.params.id));
  res.json((await conversations(req.user, Number(req.params.id)))[0]);
}));
router.get('/unread', ah(async (req, res) => {
  const { rows: [r] } = await query(`SELECT COUNT(DISTINCT m.conversation_id)::int AS conversations, COUNT(x.id)::int AS messages
    FROM chat_members m JOIN chat_messages x ON x.conversation_id = m.conversation_id AND x.id > m.last_read_id AND x.sender_id IS DISTINCT FROM m.user_id
    WHERE m.user_id = $1`, [req.user.id]);
  res.json(r);
}));

router.post('/conversations', ah(async (req, res) => {
  const b = validate(z.object({ user_ids: z.array(z.number().int()).min(1).max(200), title: z.string().trim().max(150).optional(), group: z.boolean().default(false) }), req.body);
  const ids = [...new Set(b.user_ids.filter((x) => x !== req.user.id))];
  if (!ids.length) throw httpError(400, 'Chọn người để nhắn tin');
  const { rows: ok } = await query('SELECT id FROM users WHERE id = ANY($1) AND is_active', [ids]);
  if (ok.length !== ids.length) throw httpError(400, 'Có tài khoản không tồn tại hoặc đã khóa');
  if (!b.group && ids.length === 1) {
    const key = [req.user.id, ids[0]].sort((x, y) => x - y).join(':');
    const id = await tx(async (c) => {
      const { rows: [ex] } = await c.query('SELECT id FROM chat_conversations WHERE direct_key = $1', [key]);
      if (ex) return ex.id;
      const { rows: [n] } = await c.query('INSERT INTO chat_conversations(is_group, direct_key, created_by) VALUES (FALSE, $1, $2) RETURNING id', [key, req.user.id]);
      await c.query('INSERT INTO chat_members(conversation_id, user_id) VALUES ($1,$2),($1,$3)', [n.id, req.user.id, ids[0]]);
      return n.id;
    });
    return res.json({ id });
  }
  const id = await tx(async (c) => {
    const { rows: [n] } = await c.query('INSERT INTO chat_conversations(is_group, title, created_by) VALUES (TRUE, $1, $2) RETURNING id', [b.title || null, req.user.id]);
    await c.query('INSERT INTO chat_members(conversation_id, user_id, is_admin) VALUES ($1,$2,TRUE)', [n.id, req.user.id]);
    await c.query('INSERT INTO chat_members(conversation_id, user_id) SELECT $1, unnest($2::int[])', [n.id, ids]);
    await c.query(`INSERT INTO chat_messages(conversation_id, sender_id, kind, body) VALUES ($1, $2, 'system', $3)`, [n.id, req.user.id, `${req.user.full_name} đã tạo nhóm`]);
    return n.id;
  });
  publish([req.user.id, ...ids], 'conversation', { id });
  res.status(201).json({ id });
}));

/* ---------------- nhóm: đổi tên, thêm người, rời nhóm ---------------- */
async function systemMsg(cid, user, text) {
  const { rows: [m] } = await query(`INSERT INTO chat_messages(conversation_id, sender_id, kind, body) VALUES ($1,$2,'system',$3) RETURNING *`, [cid, user.id, text]);
  await query('UPDATE chat_conversations SET last_message_at = NOW() WHERE id = $1', [cid]);
  publish(await memberIds(cid), 'message', outMsg({ ...m, sender_name: user.full_name }));
}
router.put('/conversations/:id(\\d+)', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  if (!m.is_group) throw httpError(400, 'Chỉ đổi tên được nhóm');
  const { title } = validate(z.object({ title: z.string().trim().min(1, 'Nhập tên nhóm').max(150) }), req.body);
  await query('UPDATE chat_conversations SET title = $2 WHERE id = $1', [m.conversation_id, title]);
  await systemMsg(m.conversation_id, req.user, `${req.user.full_name} đã đổi tên nhóm thành "${title}"`);
  res.json({ ok: true });
}));
router.post('/conversations/:id(\\d+)/members', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  if (!m.is_group) throw httpError(400, 'Chỉ thêm người được vào nhóm');
  const { user_ids } = validate(z.object({ user_ids: z.array(z.number().int()).min(1).max(200) }), req.body);
  const { rows } = await query(`INSERT INTO chat_members(conversation_id, user_id) SELECT $1, u.id FROM users u WHERE u.id = ANY($2::int[]) AND u.is_active
    ON CONFLICT DO NOTHING RETURNING user_id`, [m.conversation_id, user_ids]);
  if (rows.length) {
    const names = (await query('SELECT full_name FROM users WHERE id = ANY($1)', [rows.map((r) => r.user_id)])).rows.map((r) => r.full_name);
    await systemMsg(m.conversation_id, req.user, `${req.user.full_name} đã thêm ${names.join(', ')} vào nhóm`);
    publish(rows.map((r) => r.user_id), 'conversation', { id: m.conversation_id });
  }
  res.json({ added: rows.length });
}));
router.delete('/conversations/:id(\\d+)/members/me', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  if (!m.is_group) throw httpError(400, 'Không thể rời cuộc trò chuyện 1-1');
  await query('DELETE FROM chat_members WHERE conversation_id = $1 AND user_id = $2', [m.conversation_id, req.user.id]);
  await systemMsg(m.conversation_id, req.user, `${req.user.full_name} đã rời nhóm`);
  res.json({ ok: true });
}));

/* ---------------- tin nhắn ---------------- */
router.get('/conversations/:id(\\d+)/messages', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  const params = [m.conversation_id];
  let w = '';
  if (req.query.before) { params.push(Number(req.query.before)); w = `AND x.id < $${params.length}`; }
  const { rows } = await query(`SELECT x.*, u.full_name AS sender_name FROM chat_messages x LEFT JOIN users u ON u.id = x.sender_id
    WHERE x.conversation_id = $1 ${w} ORDER BY x.id DESC LIMIT 41`, params);
  res.json({ items: rows.slice(0, 40).reverse().map(outMsg), more: rows.length > 40 });
}));

async function saveMessage(user, cid, fields) {
  const { rows: [x] } = await query(`INSERT INTO chat_messages(conversation_id, sender_id, kind, body, file_name, mime, size, stored)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [cid, user.id, fields.kind, fields.body || null, fields.file_name || null, fields.mime || null, fields.size || null, fields.stored || null]);
  await query('UPDATE chat_conversations SET last_message_at = NOW() WHERE id = $1', [cid]);
  await query('UPDATE chat_members SET last_read_id = $3 WHERE conversation_id = $1 AND user_id = $2', [cid, user.id, x.id]);
  const msg = outMsg({ ...x, sender_name: user.full_name });
  publish(await memberIds(cid), 'message', msg);
  return msg;
}
router.post('/conversations/:id(\\d+)/messages', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  const { body } = validate(z.object({ body: z.string().trim().min(1, 'Nhập tin nhắn').max(5000) }), req.body);
  res.status(201).json(await saveMessage(req.user, m.conversation_id, { kind: 'text', body }));
}));

const TYPES = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/gif': ['image', '.gif'], 'image/webp': ['image', '.webp'],
  'video/mp4': ['video', '.mp4'], 'video/webm': ['video', '.webm'], 'video/quicktime': ['video', '.mov'],
  'application/pdf': ['file', '.pdf'], 'application/msword': ['file', '.doc'], 'application/vnd.ms-excel': ['file', '.xls'], 'application/vnd.ms-powerpoint': ['file', '.ppt'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['file', '.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['file', '.xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['file', '.pptx'],
  'application/zip': ['file', '.zip'], 'application/x-zip-compressed': ['file', '.zip'], 'application/vnd.rar': ['file', '.rar'], 'application/x-rar-compressed': ['file', '.rar'], 'text/plain': ['file', '.txt'],
};
const BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([k, [, e]]) => [e, k]));
const MAXMB = { image: 20, video: 200, file: 50 };
router.post('/conversations/:id(\\d+)/upload', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  let name = 'tep';
  try { name = decodeURIComponent(String(req.get('x-file-name') || 'tep')); } catch { /* giữ mặc định */ }
  name = name.replace(/[\\/\r\n"]/g, '_').slice(0, 200);
  let mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[mime]) mime = BY_EXT[path.extname(name).toLowerCase()] || mime;
  if (!TYPES[mime]) throw httpError(400, 'Không hỗ trợ định dạng này (ảnh, video MP4, PDF, Word, Excel, PowerPoint, ZIP)');
  const [kind, ext] = TYPES[mime];
  const max = MAXMB[kind] * 1048576;
  if (Number(req.get('content-length') || 0) > max) throw httpError(413, `Tệp vượt quá ${MAXMB[kind]}MB`);
  const stored = crypto.randomUUID() + ext;
  const file = path.join(DIR, stored);
  const size = await new Promise((ok, fail) => {
    let n = 0; const out = fs.createWriteStream(file);
    req.on('data', (ch) => { n += ch.length; if (n > max) { req.unpipe(out); out.destroy(); fs.unlink(file, () => {}); fail(httpError(413, `Tệp vượt quá ${MAXMB[kind]}MB`)); req.resume(); } });
    req.on('error', fail); out.on('error', fail); out.on('finish', () => ok(n));
    req.pipe(out);
  });
  if (!size) { fs.unlink(file, () => {}); throw httpError(400, 'Tệp rỗng'); }
  res.status(201).json(await saveMessage(req.user, m.conversation_id, { kind, file_name: name, mime, size, stored }));
}));

router.delete('/messages/:id(\\d+)', ah(async (req, res) => {
  const { rows: [x] } = await query('SELECT * FROM chat_messages WHERE id = $1', [req.params.id]);
  if (!x || x.sender_id !== req.user.id || x.kind === 'system') throw httpError(403, 'Chỉ thu hồi được tin nhắn của mình');
  await query('UPDATE chat_messages SET deleted_at = NOW() WHERE id = $1', [x.id]);
  if (x.stored) fs.promises.unlink(path.join(DIR, path.basename(x.stored))).catch(() => {});
  publish(await memberIds(x.conversation_id), 'recall', { id: Number(x.id), conversation_id: x.conversation_id });
  res.json({ ok: true });
}));

router.post('/conversations/:id(\\d+)/read', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  const { rows: [r] } = await query(`UPDATE chat_members SET last_read_id = GREATEST(last_read_id, (SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE conversation_id = $1))
    WHERE conversation_id = $1 AND user_id = $2 RETURNING last_read_id`, [m.conversation_id, req.user.id]);
  publish(await memberIds(m.conversation_id), 'read', { conversation_id: m.conversation_id, user_id: req.user.id, last_read_id: Number(r.last_read_id) });
  res.json({ ok: true });
}));
router.post('/conversations/:id(\\d+)/typing', ah(async (req, res) => {
  const m = await member(req.user, Number(req.params.id));
  publish((await memberIds(m.conversation_id)).filter((x) => x !== req.user.id), 'typing', { conversation_id: m.conversation_id, user_id: req.user.id, name: req.user.full_name });
  res.json({ ok: true });
}));

module.exports = router;
