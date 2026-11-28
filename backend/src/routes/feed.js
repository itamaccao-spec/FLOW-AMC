/** Bảng tin nội bộ AMACCAO – thông báo, quyết định, tin tức truyền thông (ảnh / video / tệp) */
const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');

const DIR = process.env.UPLOAD_DIR ? path.join(process.env.UPLOAD_DIR, 'feed') : path.join(__dirname, '..', '..', 'uploads', 'feed');
fs.mkdirSync(DIR, { recursive: true });
const SECRET = process.env.JWT_SECRET || 'dev';

const KINDS = { news: 'Tin tức', announcement: 'Thông báo', decision: 'Quyết định', event: 'Sự kiện', celebrate: 'Chúc mừng' };
// Định dạng cho phép: mime -> [loại, đuôi]
const TYPES = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/gif': ['image', '.gif'], 'image/webp': ['image', '.webp'],
  'video/mp4': ['video', '.mp4'], 'video/webm': ['video', '.webm'], 'video/quicktime': ['video', '.mov'],
  'application/pdf': ['file', '.pdf'], 'application/msword': ['file', '.doc'], 'application/vnd.ms-excel': ['file', '.xls'], 'application/vnd.ms-powerpoint': ['file', '.ppt'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['file', '.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['file', '.xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['file', '.pptx'],
  'application/zip': ['file', '.zip'], 'application/x-zip-compressed': ['file', '.zip'], 'application/x-rar-compressed': ['file', '.rar'], 'application/vnd.rar': ['file', '.rar'], 'text/plain': ['file', '.txt'],
};
const BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([m, [, e]]) => [e, m]));
Object.assign(BY_EXT, { '.jpeg': 'image/jpeg', '.m4v': 'video/mp4' });
const LIMIT = { image: 20, video: Number(process.env.FEED_VIDEO_MB || 500), file: 50 }; // MB

const canPost = (u) => u.role === 'admin' || u.role === 'group_director' || (u.app_admin || []).includes('feed');
const isMod = (u, p) => u.role === 'admin' || (canPost(u) && p.author_id === u.id);

/* ---- link xem ảnh/video có chữ ký (thẻ <img>/<video> không gửi được token đăng nhập) ---- */
const sign = (id, exp) => crypto.createHmac('sha256', SECRET).update(`feed:${id}:${exp}`).digest('base64url').slice(0, 32);
const mediaUrl = (id) => { const e = Math.ceil(Date.now() / 3.6e6) * 3600 + 12 * 3600; return `/api/feed/media/${id}?e=${e}&s=${sign(id, e)}`; };

router.get('/media/:id(\\d+)', ah(async (req, res) => {
  const id = Number(req.params.id); const e = Number(req.query.e);
  const s = String(req.query.s || '');
  const ok = e > Date.now() / 1000 && s.length === 32 && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(sign(id, e)));
  if (!ok) throw httpError(403, 'Liên kết đã hết hạn – tải lại trang');
  const { rows: [m] } = await query('SELECT kind, file_name, mime, stored FROM feed_media WHERE id = $1', [id]);
  if (!m) throw httpError(404, 'Không tìm thấy tệp');
  const disp = m.kind === 'file' || req.query.download ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${disp}; filename*=UTF-8''${encodeURIComponent(m.file_name)}`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.type(m.mime);
  res.sendFile(path.join(DIR, path.basename(m.stored)));
}));

router.use(requireAuth);
router.use(requireApp('feed'));

/* ---- phạm vi người xem ---- */
function visible(user, params, a = 'p') {
  if (user.role === 'admin') return 'TRUE';
  params.push(user.id, user.company_id || 0, user.department_id || 0);
  const n = params.length;
  return `(${a}.audience->>'all' = 'true' OR ${a}.author_id = $${n - 2}
    OR COALESCE(${a}.audience->'company_ids', '[]') @> jsonb_build_array($${n - 1}::int)
    OR COALESCE(${a}.audience->'department_ids', '[]') @> jsonb_build_array($${n}::int))`;
}
async function getPost(user, id) {
  const params = [id];
  const { rows: [p] } = await query(`SELECT p.* FROM feed_posts p WHERE p.id = $1 AND ${visible(user, params)}`, params);
  if (!p) throw httpError(404, 'Bài viết không tồn tại hoặc bạn không có quyền xem');
  return p;
}
/** Người nhận theo đối tượng (để gửi thông báo / thống kê đã đọc) */
async function audienceUsers(aud) {
  if (aud.all) return (await query('SELECT id, full_name, company_id, department_id FROM users WHERE is_active ORDER BY full_name')).rows;
  return (await query(`SELECT id, full_name, company_id, department_id FROM users WHERE is_active AND (company_id = ANY($1::int[]) OR department_id = ANY($2::int[])) ORDER BY full_name`,
    [aud.company_ids || [], aud.department_ids || []])).rows;
}

const SELECT = `
  SELECT p.*, u.full_name AS author_name, u.position AS author_position, c.name AS author_company,
    (SELECT COUNT(*)::int FROM feed_comments k WHERE k.post_id = p.id) AS comment_count,
    (SELECT COUNT(*)::int FROM feed_reads r WHERE r.post_id = p.id AND r.user_id <> p.author_id) AS view_count,
    (SELECT COUNT(*)::int FROM feed_reads r WHERE r.post_id = p.id AND r.acked_at IS NOT NULL) AS ack_count,
    (SELECT COALESCE(jsonb_object_agg(t, n), '{}') FROM (SELECT type t, COUNT(*)::int n FROM feed_reactions x WHERE x.post_id = p.id GROUP BY type) z) AS reactions,
    (SELECT type FROM feed_reactions x WHERE x.post_id = p.id AND x.user_id = $1) AS my_reaction,
    (SELECT seen_at FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1) AS my_seen,
    (SELECT acked_at FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1) AS my_ack
  FROM feed_posts p JOIN users u ON u.id = p.author_id LEFT JOIN companies c ON c.id = u.company_id`;

async function decorate(user, posts) {
  if (!posts.length) return posts;
  const ids = posts.map((p) => p.id);
  const [media, comments, names] = await Promise.all([
    query('SELECT id, post_id, kind, file_name, mime, size FROM feed_media WHERE post_id = ANY($1) ORDER BY sort, id', [ids]),
    query(`SELECT * FROM (SELECT k.id, k.post_id, k.user_id, k.body, k.created_at, u.full_name, ROW_NUMBER() OVER (PARTITION BY k.post_id ORDER BY k.id DESC) rn
             FROM feed_comments k JOIN users u ON u.id = k.user_id WHERE k.post_id = ANY($1)) z WHERE rn <= 2 ORDER BY id`, [ids]),
    query(`SELECT 'c' t, id, name FROM companies UNION ALL SELECT 'd', id, name FROM departments`),
  ]);
  const nm = Object.fromEntries(names.rows.map((r) => [r.t + r.id, r.name]));
  return posts.map((p) => {
    const a = p.audience || {};
    const label = a.all ? 'Toàn tập đoàn' : [...(a.company_ids || []).map((i) => nm['c' + i]), ...(a.department_ids || []).map((i) => nm['d' + i])].filter(Boolean).join(', ');
    return {
      ...p, kind_label: KINDS[p.kind], audience_label: label || 'Riêng', can_edit: isMod(user, p),
      media: media.rows.filter((m) => m.post_id === p.id).map((m) => ({ ...m, url: mediaUrl(m.id) })),
      comments: comments.rows.filter((c) => c.post_id === p.id).map(({ rn, ...c }) => ({ ...c, can_delete: c.user_id === user.id || isMod(user, p) })),
    };
  });
}

router.get('/meta', (req, res) => res.json({ can_post: canPost(req.user), kinds: KINDS, limits: LIMIT }));

router.get('/', ah(async (req, res) => {
  const u = req.user;
  const params = [u.id];
  const where = [visible(u, params)];
  if (KINDS[req.query.kind]) { params.push(req.query.kind); where.push(`p.kind = $${params.length}`); }
  if (req.query.filter === 'unread') where.push('NOT EXISTS (SELECT 1 FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1)');
  if (req.query.filter === 'ack') where.push('p.require_ack AND NOT EXISTS (SELECT 1 FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1 AND r.acked_at IS NOT NULL)');
  if (req.query.q) { params.push(`%${String(req.query.q).slice(0, 100)}%`); where.push(`(p.title ILIKE $${params.length} OR p.body ILIKE $${params.length})`); }
  const limit = Math.min(Number(req.query.limit) || 10, 30);
  let pinned = [];
  const usePinned = !req.query.before && !req.query.filter && !req.query.q;
  if (usePinned) pinned = (await query(`${SELECT} WHERE ${where.join(' AND ')} AND p.pinned ORDER BY p.created_at DESC LIMIT 5`, params)).rows;
  if (req.query.filter === 'pinned') where.push('p.pinned');
  else if (usePinned) where.push('NOT p.pinned');
  if (req.query.before) { params.push(Number(req.query.before)); where.push(`p.id < $${params.length}`); }
  params.push(limit + 1);
  const { rows } = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT $${params.length}`, params);
  const more = rows.length > limit;
  const items = rows.slice(0, limit);
  res.json({ pinned: await decorate(u, pinned), items: await decorate(u, items), next: more ? items[items.length - 1].id : null });
}));

router.get('/side', ah(async (req, res) => {
  const u = req.user;
  const params = [u.id];
  const vis = visible(u, params);
  const [birth, ack, tasks, unread] = await Promise.all([
    query(`SELECT u.id, u.full_name, d.name AS department_name, EXTRACT(DAY FROM e.birth_date)::int AS day,
             (EXTRACT(DAY FROM e.birth_date) = EXTRACT(DAY FROM CURRENT_DATE)) AS today
           FROM users u JOIN employee_profiles e ON e.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id
           WHERE u.is_active AND EXTRACT(MONTH FROM e.birth_date) = EXTRACT(MONTH FROM CURRENT_DATE)
             AND ($1::int IS NULL OR u.company_id = $1) ORDER BY day, u.full_name LIMIT 30`, [u.company_id || null]),
    query(`SELECT p.id, p.title, p.kind, p.created_at FROM feed_posts p WHERE ${vis} AND p.require_ack AND p.author_id <> $1
             AND NOT EXISTS (SELECT 1 FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1 AND r.acked_at IS NOT NULL) ORDER BY p.id DESC LIMIT 10`, params),
    query(`SELECT COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review'))::int AS open,
                  COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review') AND due_date < CURRENT_DATE)::int AS overdue
           FROM tasks WHERE assignee_id = $1`, [u.id]),
    query(`SELECT COUNT(*)::int AS n FROM feed_posts p WHERE ${vis} AND NOT EXISTS (SELECT 1 FROM feed_reads r WHERE r.post_id = p.id AND r.user_id = $1)`, params),
  ]);
  res.json({ birthdays: birth.rows, pending_ack: ack.rows, tasks: tasks.rows[0], unread: unread.rows[0].n });
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  const { rows } = await query(`${SELECT} WHERE p.id = $2`, [req.user.id, p.id]);
  res.json((await decorate(req.user, rows))[0]);
}));

/* ---- tải tệp lên (ảnh / video / tài liệu) – nhận luồng nhị phân, ghi thẳng ra đĩa ---- */
async function removeFiles(rows) { for (const r of rows) fs.promises.unlink(path.join(DIR, path.basename(r.stored))).catch(() => {}); }
router.post('/upload', ah(async (req, res) => {
  if (!canPost(req.user)) throw httpError(403, 'Bạn không có quyền đăng bài');
  let name = 'tep';
  try { name = decodeURIComponent(String(req.get('x-file-name') || 'tep')); } catch { /* giữ mặc định */ }
  name = name.replace(/[\\/\r\n"]/g, '_').slice(0, 200);
  const ext = path.extname(name).toLowerCase();
  let mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[mime]) mime = BY_EXT[ext] || mime;
  if (!TYPES[mime]) throw httpError(400, `Không hỗ trợ định dạng "${ext || mime}". Chấp nhận: ảnh JPG/PNG/GIF/WEBP, video MP4/WEBM/MOV, tài liệu PDF/Word/Excel/PowerPoint/ZIP`);
  const [kind, sext] = TYPES[mime];
  const max = LIMIT[kind] * 1024 * 1024;
  if (Number(req.get('content-length') || 0) > max) throw httpError(413, `Tệp vượt quá ${LIMIT[kind]}MB`);
  const stored = crypto.randomUUID() + sext;
  const file = path.join(DIR, stored);
  const size = await new Promise((ok, fail) => {
    let n = 0; const out = fs.createWriteStream(file);
    req.on('data', (ch) => { n += ch.length; if (n > max) { req.unpipe(out); out.destroy(); fs.unlink(file, () => {}); fail(httpError(413, `Tệp vượt quá ${LIMIT[kind]}MB`)); req.resume(); } });
    req.on('error', fail); out.on('error', fail);
    out.on('finish', () => ok(n));
    req.pipe(out);
  });
  if (!size) { fs.unlink(file, () => {}); throw httpError(400, 'Tệp rỗng'); }
  const { rows: [m] } = await query(`INSERT INTO feed_media(uploader_id, kind, file_name, mime, size, stored) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, kind, file_name, mime, size`,
    [req.user.id, kind, name, mime, size, stored]);
  // dọn tệp tải lên mà không đăng bài sau 1 ngày
  const old = await query(`DELETE FROM feed_media WHERE post_id IS NULL AND created_at < NOW() - INTERVAL '1 day' RETURNING stored`);
  removeFiles(old.rows);
  res.json({ ...m, url: mediaUrl(m.id) });
}));

/* ---- đăng / sửa / xóa bài ---- */
const postSchema = z.object({
  kind: z.enum(Object.keys(KINDS)).default('news'),
  title: z.string().trim().max(300).optional().nullable(),
  body: z.string().max(20000).default(''),
  audience: z.object({ all: z.boolean().default(true), company_ids: z.array(z.number().int()).default([]), department_ids: z.array(z.number().int()).default([]) }).prefault({}),
  pinned: z.boolean().default(false),
  require_ack: z.boolean().default(false),
  allow_comments: z.boolean().default(true),
  media_ids: z.array(z.number().int()).max(30).default([]),
  notify: z.boolean().default(true),
});
function checkBody(b) {
  if (!b.body.trim() && !b.title && !b.media_ids.length) throw httpError(400, 'Bài viết chưa có nội dung');
  if (!b.audience.all && !b.audience.company_ids.length && !b.audience.department_ids.length) throw httpError(400, 'Chọn đối tượng xem bài (toàn tập đoàn hoặc công ty / phòng ban)');
  if (b.audience.all) { b.audience.company_ids = []; b.audience.department_ids = []; }
}
async function attach(c, userId, postId, ids) {
  for (const [i, id] of ids.entries()) {
    const r = await c.query('UPDATE feed_media SET post_id = $1, sort = $2 WHERE id = $3 AND (post_id IS NULL AND uploader_id = $4 OR post_id = $1)', [postId, i, id, userId]);
    if (!r.rowCount) throw httpError(400, 'Tệp đính kèm không hợp lệ');
  }
}

router.post('/', ah(async (req, res) => {
  if (!canPost(req.user)) throw httpError(403, 'Bạn không có quyền đăng bài');
  const b = validate(postSchema, req.body); checkBody(b);
  const post = await tx(async (c) => {
    const { rows: [p] } = await c.query(`INSERT INTO feed_posts(author_id, kind, title, body, audience, pinned, require_ack, allow_comments) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.id, b.kind, b.title || null, b.body, JSON.stringify(b.audience), b.pinned, b.require_ack, b.allow_comments]);
    await attach(c, req.user.id, p.id, b.media_ids);
    await c.query('INSERT INTO feed_reads(post_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, req.user.id]);
    return p;
  });
  if (b.notify) {
    const who = (await audienceUsers(b.audience)).map((x) => x.id).filter((id) => id !== req.user.id);
    const head = b.title || b.body.replace(/\s+/g, ' ').slice(0, 80) || 'Bài viết mới';
    await notify(who, `${KINDS[b.kind]} mới${b.require_ack ? ' (cần xác nhận)' : ''}: ${head}`, `/?post=${post.id}`);
  }
  res.status(201).json({ id: post.id });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!isMod(req.user, p)) throw httpError(403, 'Chỉ người đăng hoặc quản trị được sửa');
  const b = validate(postSchema, req.body); checkBody(b);
  const gone = await tx(async (c) => {
    await c.query(`UPDATE feed_posts SET kind=$2, title=$3, body=$4, audience=$5, pinned=$6, require_ack=$7, allow_comments=$8, updated_at=NOW() WHERE id=$1`,
      [p.id, b.kind, b.title || null, b.body, JSON.stringify(b.audience), b.pinned, b.require_ack, b.allow_comments]);
    const del = await c.query('DELETE FROM feed_media WHERE post_id = $1 AND NOT (id = ANY($2::int[])) RETURNING stored', [p.id, b.media_ids]);
    await attach(c, req.user.id, p.id, b.media_ids);
    return del.rows;
  });
  removeFiles(gone);
  res.json({ ok: true });
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!isMod(req.user, p)) throw httpError(403, 'Chỉ người đăng hoặc quản trị được xóa');
  const { rows } = await query('SELECT stored FROM feed_media WHERE post_id = $1', [p.id]);
  await query('DELETE FROM feed_posts WHERE id = $1', [p.id]);
  removeFiles(rows);
  res.json({ ok: true });
}));

router.post('/:id(\\d+)/pin', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!isMod(req.user, p)) throw httpError(403, 'Không có quyền');
  await query('UPDATE feed_posts SET pinned = $2 WHERE id = $1', [p.id, !!req.body.pinned]);
  res.json({ ok: true });
}));

router.post('/:id(\\d+)/lock-comments', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!isMod(req.user, p)) throw httpError(403, 'Không có quyền');
  await query('UPDATE feed_posts SET allow_comments = $2 WHERE id = $1', [p.id, !req.body.locked]);
  res.json({ ok: true, allow_comments: !req.body.locked });
}));

/* ---- tương tác ---- */
router.post('/:id(\\d+)/react', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  const t = req.body?.type;
  if (!t) await query('DELETE FROM feed_reactions WHERE post_id=$1 AND user_id=$2', [p.id, req.user.id]);
  else {
    if (!['like', 'love', 'haha', 'wow', 'sad', 'clap'].includes(t)) throw httpError(400, 'Cảm xúc không hợp lệ');
    await query(`INSERT INTO feed_reactions(post_id, user_id, type) VALUES ($1,$2,$3) ON CONFLICT (post_id, user_id) DO UPDATE SET type = EXCLUDED.type, created_at = NOW()`, [p.id, req.user.id, t]);
  }
  const { rows } = await query('SELECT type, COUNT(*)::int n FROM feed_reactions WHERE post_id=$1 GROUP BY type', [p.id]);
  res.json({ reactions: Object.fromEntries(rows.map((r) => [r.type, r.n])), my_reaction: t || null });
}));
router.get('/:id(\\d+)/reactions', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  const { rows } = await query(`SELECT x.type, u.full_name, d.name AS department_name FROM feed_reactions x JOIN users u ON u.id = x.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE x.post_id = $1 ORDER BY x.created_at DESC`, [p.id]);
  res.json(rows);
}));

router.get('/:id(\\d+)/comments', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  const { rows } = await query(`SELECT k.id, k.user_id, k.body, k.created_at, u.full_name FROM feed_comments k JOIN users u ON u.id = k.user_id WHERE k.post_id = $1 ORDER BY k.id`, [p.id]);
  res.json(rows.map((c) => ({ ...c, can_delete: c.user_id === req.user.id || isMod(req.user, p) })));
}));
router.post('/:id(\\d+)/comments', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!p.allow_comments) throw httpError(400, 'Bình luận đã bị khóa');
  const { body } = validate(z.object({ body: z.string().trim().min(1, 'Nhập nội dung').max(3000) }), req.body);
  const { rows: [c] } = await query('INSERT INTO feed_comments(post_id, user_id, body) VALUES ($1,$2,$3) RETURNING id, user_id, body, created_at', [p.id, req.user.id, body]);
  if (p.author_id !== req.user.id) await notify([p.author_id], `${req.user.full_name} đã bình luận bài viết của bạn`, `/?post=${p.id}`);
  res.status(201).json({ ...c, full_name: req.user.full_name, can_delete: true });
}));
router.delete('/comments/:cid(\\d+)', ah(async (req, res) => {
  const { rows: [c] } = await query('SELECT * FROM feed_comments WHERE id = $1', [req.params.cid]);
  if (!c) throw httpError(404, 'Không tìm thấy bình luận');
  const p = await getPost(req.user, c.post_id);
  if (c.user_id !== req.user.id && !isMod(req.user, p)) throw httpError(403, 'Không có quyền xóa');
  await query('DELETE FROM feed_comments WHERE id = $1', [c.id]);
  res.json({ ok: true });
}));

/* ---- đã xem / xác nhận đã đọc ---- */
router.post('/seen', ah(async (req, res) => {
  const ids = validate(z.object({ ids: z.array(z.number().int()).max(50) }), req.body).ids;
  if (!ids.length) return res.json({ ok: true });
  const params = [req.user.id, ids];
  await query(`INSERT INTO feed_reads(post_id, user_id) SELECT p.id, $1 FROM feed_posts p WHERE p.id = ANY($2::int[]) AND ${visible(req.user, params)} ON CONFLICT DO NOTHING`, params);
  res.json({ ok: true });
}));
router.post('/:id(\\d+)/ack', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  await query(`INSERT INTO feed_reads(post_id, user_id, acked_at) VALUES ($1,$2,NOW()) ON CONFLICT (post_id, user_id) DO UPDATE SET acked_at = COALESCE(feed_reads.acked_at, NOW())`, [p.id, req.user.id]);
  res.json({ ok: true });
}));
router.get('/:id(\\d+)/readers', ah(async (req, res) => {
  const p = await getPost(req.user, Number(req.params.id));
  if (!isMod(req.user, p)) throw httpError(403, 'Chỉ người đăng hoặc quản trị xem được danh sách này');
  const people = (await audienceUsers(p.audience)).filter((x) => x.id !== p.author_id);
  const { rows } = await query('SELECT user_id, seen_at, acked_at FROM feed_reads WHERE post_id = $1', [p.id]);
  const by = Object.fromEntries(rows.map((r) => [r.user_id, r]));
  const names = Object.fromEntries((await query(`SELECT 'c' t, id, name FROM companies UNION ALL SELECT 'd', id, name FROM departments`)).rows.map((r) => [r.t + r.id, r.name]));
  res.json(people.map((u) => ({ id: u.id, full_name: u.full_name, company_name: names['c' + u.company_id] || '', department_name: names['d' + u.department_id] || '', seen_at: by[u.id]?.seen_at || null, acked_at: by[u.id]?.acked_at || null })));
}));

/**
 * Đăng bài từ module khác (Office ban hành Thông báo / Quyết định). files: [{name, mime, data: Buffer}] – chỉ nhận định dạng bảng tin hỗ trợ.
 * Trả id bài viết.
 */
async function publishPost({ authorId, kind = 'announcement', title, body = '', audience = { all: true }, pinned = false, require_ack = false, files = [] }) {
  const aud = { all: !!audience.all, company_ids: audience.all ? [] : (audience.company_ids || []), department_ids: audience.all ? [] : (audience.department_ids || []) };
  if (!aud.all && !aud.company_ids.length && !aud.department_ids.length) throw httpError(400, 'Chọn đối tượng xem bài (toàn tập đoàn hoặc công ty / phòng ban)');
  const written = [];
  try {
    const post = await tx(async (c) => {
      const { rows: [p] } = await c.query(`INSERT INTO feed_posts(author_id, kind, title, body, audience, pinned, require_ack, allow_comments) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE) RETURNING *`,
        [authorId, kind, title || null, body, JSON.stringify(aud), pinned, require_ack]);
      let i = 0;
      for (const f of files) {
        const ext = path.extname(f.name || '').toLowerCase();
        const mime = TYPES[f.mime] ? f.mime : BY_EXT[ext];
        if (!mime || !f.data?.length) continue;
        const [k, sext] = TYPES[mime];
        const stored = crypto.randomUUID() + sext;
        await fs.promises.writeFile(path.join(DIR, stored), f.data); written.push(stored);
        await c.query('INSERT INTO feed_media(post_id, uploader_id, kind, file_name, mime, size, stored, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [p.id, authorId, k, f.name, mime, f.data.length, stored, i++]);
      }
      await c.query('INSERT INTO feed_reads(post_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, authorId]);
      return p;
    });
    const who = (await audienceUsers(aud)).map((x) => x.id).filter((id) => id !== authorId);
    await notify(who, `${KINDS[kind]} mới${require_ack ? ' (cần xác nhận)' : ''}: ${title || body.slice(0, 80)}`, `/?post=${post.id}`);
    return post.id;
  } catch (e) { removeFiles(written.map((stored) => ({ stored }))); throw e; }
}

module.exports = router;
module.exports.publishPost = publishPost;
module.exports.canPost = canPost;
