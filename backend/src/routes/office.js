/**
 * Office (văn thư): công văn đến, công văn đi, thông báo, quyết định + kho mẫu văn bản.
 *  - Xem: quản trị / Ban TGĐ / quản trị ứng dụng Office: toàn tập đoàn; người khác: văn bản của công ty mình
 *    (+ công ty được cấp thêm phạm vi), văn bản mình tạo hoặc được giao xử lý.
 *  - Thêm / sửa: người tạo, người xử lý, quản lý công ty, quản trị.
 *  - Thống kê theo tuần / tháng / năm.
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp, canManage } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');

router.use(requireAuth);
router.use(requireApp('office'));

const KIND = { incoming: 'Công văn đến', outgoing: 'Công văn đi', notice: 'Thông báo', decision: 'Quyết định' };
const KIND_SYMBOL = { outgoing: 'CV', notice: 'TB', decision: 'QĐ', incoming: 'CVĐ' };
const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null);
const idOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);
const str = (n) => z.string().trim().max(n).optional().nullable().or(z.literal('')).transform((v) => v || null);

const DT = 'COALESCE(o.doc_date, o.effective_date)';
const isAll = (u) => ['admin', 'group_director'].includes(u.role) || (u.app_admin || []).includes('office');
function scope(u, params, a = 'o') {
  if (isAll(u)) return 'TRUE';
  params.push([u.company_id, ...(u.scope_company_ids || [])].filter(Boolean), u.id);
  const n = params.length;
  return `(${a}.company_id = ANY($${n - 1}::int[]) OR ${a}.created_by = $${n} OR ${a}.handler_id = $${n})`;
}
function canEdit(u, d) {
  return isAll(u) || d.created_by === u.id || d.handler_id === u.id || (u.role !== 'employee' && canManage(u, d.company_id, d.department_id));
}
const canPostFeed = (u) => u.role === 'admin' || u.role === 'group_director' || (u.app_admin || []).includes('feed');
async function loadDoc(u, id) {
  const params = [id];
  // người duyệt đăng bảng tin xem được văn bản đang đề nghị ban hành (kể cả ngoài phạm vi công ty)
  const pub = canPostFeed(u) ? ' OR o.publish_status IS NOT NULL' : '';
  const { rows } = await query(
    `SELECT o.*, c.name AS company_name, c.code AS company_code, d.name AS department_name, h.full_name AS handler_name, cb.full_name AS created_by_name
       FROM office_docs o LEFT JOIN companies c ON c.id = o.company_id LEFT JOIN departments d ON d.id = o.department_id
       LEFT JOIN users h ON h.id = o.handler_id LEFT JOIN users cb ON cb.id = o.created_by
      WHERE o.id = $1 AND (${scope(u, params)}${pub})`, params);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy văn bản hoặc bạn không có quyền xem');
  return rows[0];
}

/* ---------- Danh sách ---------- */
function listWhere(req) {
  const params = [];
  const where = [scope(req.user, params)];
  const f = req.query;
  const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.kind) add('o.kind = ?', f.kind);
  if (f.company_id) add('o.company_id = ?', f.company_id);
  if (f.status) add('o.status = ?', f.status);
  if (f.from) add(`${DT} >= ?::date`, f.from);
  if (f.to) add(`${DT} <= ?::date`, f.to);
  if (f.year) add(`(EXTRACT(YEAR FROM ${DT}) = ? OR (${DT} IS NULL AND o.doc_no LIKE '%/' || ? || '/%'))`, String(f.year));
  if (f.mine === '1') add('(o.handler_id = ? OR o.created_by = ?)', req.user.id);
  if (f.q) add('(o.subject ILIKE ? OR o.doc_no ILIKE ? OR o.sender ILIKE ? OR o.recipient ILIKE ? OR o.signer ILIKE ? OR o.drafter ILIKE ? OR o.number_taker ILIKE ?)', `%${f.q}%`);
  return { params, where: where.join(' AND ') };
}
router.get('/docs', ah(async (req, res) => {
  const { params, where } = listWhere(req);
  const { rows } = await query(
    `SELECT o.id, o.kind, o.publish_status, o.feed_post_id, o.company_id, o.department_id, o.doc_no, o.seq, o.seq_label, o.symbol, o.number_taker, o.drafter, o.storage, o.doc_date, o.received_date, o.subject, o.doc_type, o.sender, o.recipient,
            o.signer, o.handler_id, o.urgency, o.status, o.due_date, o.effective_date, o.created_by, o.created_at,
            c.name AS company_name, c.code AS company_code, h.full_name AS handler_name,
            (SELECT COUNT(*)::int FROM office_doc_files f WHERE f.doc_id = o.id) AS file_count,
            (o.due_date < CURRENT_DATE AND o.status IN ('new','processing')) AS overdue
       FROM office_docs o LEFT JOIN companies c ON c.id = o.company_id LEFT JOIN users h ON h.id = o.handler_id
      WHERE ${where} ORDER BY c.name NULLS LAST, ${DT} DESC NULLS LAST, o.seq DESC NULLS LAST, o.id DESC LIMIT 5000`, params);
  res.json(rows);
}));

/** Thống kê theo tuần / tháng / năm */
router.get('/stats', ah(async (req, res) => {
  const g = ['week', 'month', 'year', 'company'].includes(req.query.group) ? req.query.group : 'month';
  const { params, where } = listWhere(req);
  const key = { week: `to_char(${DT}, 'IYYY-"W"IW')`, month: `to_char(${DT}, 'YYYY-MM')`, year: `to_char(${DT}, 'YYYY')`,
    company: `COALESCE((SELECT name FROM companies WHERE id = o.company_id), '(Chưa gán công ty)')` }[g];
  const start = g === 'company' ? 'MIN(o.company_id)' : `MIN(date_trunc('${g}', ${DT}))::date`;
  const { rows } = await query(
    `SELECT ${key} AS period, ${start} AS start,
            COUNT(*) FILTER (WHERE o.kind = 'incoming')::int AS incoming, COUNT(*) FILTER (WHERE o.kind = 'outgoing')::int AS outgoing,
            COUNT(*) FILTER (WHERE o.kind = 'notice')::int AS notice, COUNT(*) FILTER (WHERE o.kind = 'decision')::int AS decision,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE o.status IN ('new','processing'))::int AS pending,
            COUNT(*) FILTER (WHERE o.due_date < CURRENT_DATE AND o.status IN ('new','processing'))::int AS overdue
       FROM office_docs o WHERE ${where} GROUP BY 1 ORDER BY ${g === 'company' ? 'total DESC' : '1 DESC NULLS LAST'} LIMIT 300`, params);
  res.json(rows);
}));

/** Số tiếp theo trong sổ văn bản (theo công ty + loại + năm) */
async function nextSeq(c, kind, companyId, date) {
  const y = String(date || new Date().toISOString()).slice(0, 4);
  const r = await c.query(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM office_docs WHERE kind = $1 AND COALESCE(company_id, 0) = COALESCE($2::int, 0)
    AND (EXTRACT(YEAR FROM COALESCE(doc_date, effective_date)) = $3::int OR (doc_date IS NULL AND effective_date IS NULL AND doc_no LIKE '%/' || $3::text || '/%'))`, [kind, companyId || null, y]);
  return r.rows[0].n;
}
router.get('/next-no', ah(async (req, res) => {
  const kind = KIND[req.query.kind] ? req.query.kind : 'outgoing';
  const cid = req.query.company_id ? Number(req.query.company_id) : null;
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const seq = await nextSeq({ query }, kind, cid, date);
  // dùng lại ký hiệu của văn bản gần nhất cùng công ty (vd /2026/CV-AMACCAO) nếu có
  const last = (await query(`SELECT symbol FROM office_docs WHERE kind=$1 AND COALESCE(company_id,0)=COALESCE($2::int,0) AND symbol IS NOT NULL
    ORDER BY seq DESC NULLS LAST, id DESC LIMIT 1`, [kind, cid])).rows[0]?.symbol;
  const code = cid ? (await query('SELECT code FROM companies WHERE id=$1', [cid])).rows[0]?.code : null;
  const symbol = last ? last.replace(/\/(19|20)\d{2}\//, `/${date.slice(0, 4)}/`) : `/${date.slice(0, 4)}/${KIND_SYMBOL[kind]}${code ? `-${code}` : ''}`;
  res.json({ seq, symbol, doc_no: kind === 'incoming' ? String(seq) : `${seq}${symbol}` });
}));

/* ---------- Soạn văn bản theo thể thức NĐ 30/2020/NĐ-CP ---------- */
const nd30 = require('../lib/nd30');
const ND_KINDS = ['decision', 'outgoing', 'notice'];
const ND_SYMBOL = { decision: 'QĐ', notice: 'TB' };
/** gợi ý mặc định: tên công ty, số tiếp theo, ký hiệu theo thói quen của công ty (lấy từ văn bản gần nhất) */
router.get('/nd30/defaults', ah(async (req, res) => {
  const kind = ND_KINDS.includes(req.query.kind) ? req.query.kind : 'decision';
  const cid = Number(req.query.company_id) || req.user.company_id || null;
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const co = cid ? (await query('SELECT name, code FROM companies WHERE id=$1', [cid])).rows[0] : null;
  const seq = await nextSeq({ query }, kind, cid, date);
  const last = (await query(`SELECT symbol FROM office_docs WHERE kind=$1 AND COALESCE(company_id,0)=COALESCE($2::int,0) AND symbol IS NOT NULL
    ORDER BY seq DESC NULLS LAST, id DESC LIMIT 1`, [kind, cid])).rows[0]?.symbol;
  const code = co?.code || 'CQ';
  const symbol = last ? last.replace(/\/(19|20)\d{2}\//, `/${date.slice(0, 4)}/`).replace(/^\//, '') : kind === 'outgoing' ? `${code}-VP` : `${ND_SYMBOL[kind]}-${code}`;
  res.json({ company_id: cid, org: co?.name?.toUpperCase() || '', number: String(seq), symbol, place: 'Hà Nội', date });
}));
const specSchema = z.object({
  kind: z.enum(ND_KINDS), parent_org: str(255), org: str(255), number: str(20), symbol: str(80), place: str(80), date: dateOpt,
  subject: str(1000), authority: str(255), bases: z.array(z.string().max(2000)).max(40).default([]), proposal: str(1000),
  articles: z.array(z.string().max(20000)).max(60).default([]), greeting: z.array(z.string().max(500)).max(40).default([]),
  body: z.array(z.string().max(20000)).max(300).default([]), recipients: z.array(z.string().max(500)).max(60).default([]),
  sign_mode: str(6), sign_authority: str(255), signer_title: str(255), signer_name: str(120),
}).passthrough();
const specOf = (b) => { const s = validate(specSchema, b); for (const k of Object.keys(s)) if (s[k] === null) s[k] = ''; return s; };
/** dán nội dung thô → các thành phần thể thức đã chuẩn hóa + lỗi */
router.post('/nd30/normalize', ah(async (req, res) => {
  const { text, hint } = req.body || {};
  if (!String(text || '').trim()) throw httpError(400, 'Chưa có nội dung');
  const spec = nd30.normalize(String(text).slice(0, 200000), hint || {});
  for (const k of ['org', 'parent_org', 'number', 'symbol']) if (!spec[k] && hint?.[k]) spec[k] = hint[k];
  res.json({ spec, issues: nd30.check(spec) });
}));
router.post('/nd30/check', ah(async (req, res) => {
  const spec = nd30.tidy(specOf(req.body));
  res.json({ spec, issues: nd30.check(spec) });
}));
/** đọc chữ từ file Word / PDF / txt nháp */
router.post('/nd30/extract', ah(async (req, res) => {
  const { file, file_name } = req.body || {};
  if (!file) throw httpError(400, 'Chưa chọn file');
  const buf = Buffer.from(file, 'base64');
  if (buf.length > 20 * 1024 * 1024) throw httpError(400, 'File quá lớn (tối đa 20MB)');
  let text;
  if (/\.docx$/i.test(file_name || '') || buf.slice(0, 2).toString() === 'PK') {
    try { text = nd30.docxText(buf); } catch { throw httpError(400, 'Không đọc được file Word (.docx). File .doc cũ hãy mở bằng Word rồi lưu lại dạng .docx'); }
  } else if (/\.pdf$/i.test(file_name || '') || buf.slice(0, 4).toString() === '%PDF') {
    text = await require('../lib/textExtract').pdfText(buf);
  } else text = buf.toString('utf8');
  if (!String(text || '').trim()) throw httpError(400, 'File không có chữ để đọc (PDF scan cần gõ lại hoặc dán nội dung)');
  res.json({ text });
}));
const ndFileName = (s) => `${{ decision: 'QD', notice: 'TB', outgoing: 'CV' }[s.kind]}-${s.number || 'du-thao'}-${(s.subject || 'van-ban').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/[^\w]+/g, '-').slice(0, 50)}.docx`;
router.post('/nd30/docx', ah(async (req, res) => {
  const spec = specOf(req.body);
  const buf = nd30.buildDocx(spec);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(ndFileName(spec))}`);
  res.send(buf);
}));
/** lưu vào sổ văn bản (Office) kèm file Word chuẩn */
router.post('/nd30/save', ah(async (req, res) => {
  const spec = nd30.tidy(specOf(req.body.spec || {}));
  const b = validate(z.object({ company_id: idOpt, status: z.enum(['draft', 'issued']).default('draft'), handler_id: idOpt }), req.body);
  const cid = b.company_id || req.user.company_id || null;
  checkCompany(req.user, cid);
  const buf = nd30.buildDocx(spec);
  const text = spec.kind === 'decision'
    ? [...spec.bases, spec.proposal, ...spec.articles.map((a, i) => `Điều ${i + 1}. ${a}`)].filter(Boolean).join('\n')
    : [...(spec.greeting.length ? [`Kính gửi: ${spec.greeting.join(' ')}`] : []), ...spec.body].join('\n');
  const id = await tx(async (c) => {
    const date = spec.date || new Date().toISOString().slice(0, 10);
    const seq = Number(spec.number) || await nextSeq(c, spec.kind, cid, date);
    const symbol = spec.symbol ? `/${spec.symbol}` : null;
    const { rows } = await c.query(`INSERT INTO office_docs(kind, company_id, doc_no, seq, seq_label, symbol, doc_date, subject, content, recipient, signer, drafter, status, handler_id, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [spec.kind, cid, `${seq}${symbol || ''}`, seq, String(seq), symbol, date, spec.subject || '(chưa có trích yếu)', text,
      spec.recipients.map((r) => r.replace(/^- /, '').replace(/[;.]$/, '')).filter((r) => !/^Lưu/.test(r)).join('; ') || null,
      [spec.sign_mode && `${spec.sign_mode} ${spec.sign_authority}`, spec.signer_title, spec.signer_name].filter(Boolean).join(' – ') || null,
      req.user.full_name || null, b.status === 'issued' ? 'issued' : 'draft', b.handler_id, req.user.id]);
    await c.query('INSERT INTO office_doc_files(doc_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [rows[0].id, ndFileName({ ...spec, number: String(seq) }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buf.length, buf, req.user.id]);
    return rows[0].id;
  });
  res.status(201).json({ id });
}));

/* ---------- Thêm / sửa ---------- */
const docSchema = z.object({
  kind: z.enum(Object.keys(KIND)),
  company_id: idOpt, department_id: idOpt,
  doc_no: str(60), seq: z.coerce.number().int().min(1).optional().nullable().or(z.literal('')).transform((v) => v || null),
  doc_date: dateOpt, received_date: dateOpt,
  number_taker: str(120), drafter: str(120), storage: str(255), symbol: str(80), seq_label: str(20),
  subject: z.string().trim().min(1, 'Nhập trích yếu / tiêu đề').max(1000), content: str(50000), doc_type: str(60),
  sender: str(500), recipient: str(1000), signer: str(255), handler_id: idOpt,
  urgency: z.enum(['normal', 'urgent', 'express']).default('normal'),
  status: z.enum(['draft', 'new', 'processing', 'done', 'issued']).default('new'),
  due_date: dateOpt, effective_date: dateOpt, note: str(5000),
  files: z.array(z.object({ file_name: z.string().max(255), mime: z.string().max(120).optional().nullable(), data: z.string().min(1) })).max(30).optional(),
  template_id: idOpt,
});
const COLS = ['kind', 'company_id', 'department_id', 'doc_no', 'seq', 'doc_date', 'received_date', 'subject', 'content', 'doc_type', 'sender', 'recipient',
  'signer', 'handler_id', 'urgency', 'status', 'due_date', 'effective_date', 'note', 'number_taker', 'drafter', 'storage', 'symbol', 'seq_label'];
async function addFiles(c, docId, files, uid) {
  for (const f of files || []) {
    const buf = Buffer.from(f.data, 'base64');
    if (buf.length > 30 * 1024 * 1024) throw httpError(400, `Tệp ${f.file_name} quá 30MB`);
    await c.query('INSERT INTO office_doc_files(doc_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [docId, f.file_name, f.mime || null, buf.length, buf, uid]);
  }
}
function checkCompany(u, cid) {
  if (isAll(u) || !cid) return;
  if (![u.company_id, ...(u.scope_company_ids || [])].includes(cid)) throw httpError(403, 'Bạn chỉ thêm văn bản cho công ty của mình');
}
router.post('/docs', ah(async (req, res) => {
  const b = validate(docSchema, req.body);
  b.company_id = b.company_id || req.user.company_id || null;
  checkCompany(req.user, b.company_id);
  const id = await tx(async (c) => {
    if (!b.seq) b.seq = await nextSeq(c, b.kind, b.company_id, b.doc_date);
    if (!b.seq_label) b.seq_label = String(b.seq);
    const { rows } = await c.query(
      `INSERT INTO office_docs(${COLS.join(',')}, created_by) VALUES (${COLS.map((_, i) => `$${i + 1}`).join(',')}, $${COLS.length + 1}) RETURNING id`,
      [...COLS.map((k) => b[k] ?? null), req.user.id]);
    const docId = rows[0].id;
    await addFiles(c, docId, b.files, req.user.id);
    if (b.template_id) {
      await c.query(`INSERT INTO office_doc_files(doc_id, file_name, mime, size, data, created_by)
        SELECT $1, file_name, mime, size, data, $2 FROM office_templates WHERE id = $3`, [docId, req.user.id, b.template_id]);
    }
    return docId;
  });
  if (b.handler_id && b.handler_id !== req.user.id) await notify([b.handler_id], `${KIND[b.kind]} cần xử lý: ${b.subject}`, `/office?doc=${id}`);
  res.status(201).json({ id });
}));
router.get('/docs/:id(\\d+)', ah(async (req, res) => {
  const d = await loadDoc(req.user, req.params.id);
  const files = (await query('SELECT id, file_name, mime, size, created_at FROM office_doc_files WHERE doc_id=$1 ORDER BY id', [d.id])).rows;
  const pubBy = d.publish_requested_by ? (await query('SELECT full_name FROM users WHERE id = $1', [d.publish_requested_by])).rows[0]?.full_name : null;
  const revBy = d.publish_reviewed_by ? (await query('SELECT full_name FROM users WHERE id = $1', [d.publish_reviewed_by])).rows[0]?.full_name : null;
  res.json({ ...d, files, can_edit: canEdit(req.user, d), can_publish: !!PUBKIND[d.kind] && canPostFeed(req.user), publishable: !!PUBKIND[d.kind],
    publish_requested_name: pubBy, publish_reviewed_name: revBy });
}));
router.put('/docs/:id(\\d+)', ah(async (req, res) => {
  const d = await loadDoc(req.user, req.params.id);
  if (!canEdit(req.user, d)) throw httpError(403, 'Bạn không có quyền sửa văn bản này');
  const b = validate(docSchema, req.body);
  checkCompany(req.user, b.company_id);
  await tx(async (c) => {
    await c.query(`UPDATE office_docs SET ${COLS.map((k, i) => `${k}=$${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${COLS.length + 1}`,
      [...COLS.map((k) => (k === 'seq' ? b.seq ?? d.seq : b[k] ?? null)), d.id]);
    await addFiles(c, d.id, b.files, req.user.id);
  });
  if (b.handler_id && b.handler_id !== d.handler_id && b.handler_id !== req.user.id) await notify([b.handler_id], `${KIND[b.kind]} cần xử lý: ${b.subject}`, `/office?doc=${d.id}`);
  res.json({ ok: true });
}));
router.post('/docs/:id(\\d+)/status', ah(async (req, res) => {
  const d = await loadDoc(req.user, req.params.id);
  if (!canEdit(req.user, d)) throw httpError(403, 'Bạn không có quyền với văn bản này');
  const b = validate(z.object({ status: z.enum(['draft', 'new', 'processing', 'done', 'issued']) }), req.body);
  await query('UPDATE office_docs SET status=$1, updated_at=NOW() WHERE id=$2', [b.status, d.id]);
  res.json({ ok: true });
}));
router.delete('/docs/:id(\\d+)', ah(async (req, res) => {
  const d = await loadDoc(req.user, req.params.id);
  if (!(isAll(req.user) || d.created_by === req.user.id)) throw httpError(403, 'Chỉ người tạo / quản trị mới xóa được');
  await query('DELETE FROM office_docs WHERE id=$1', [d.id]);
  res.json({ ok: true });
}));

/* ---------- Ban hành lên Bảng tin (Thông báo / Quyết định) ---------- */
const PUBKIND = { notice: 'announcement', decision: 'decision' };
const pubSchema = z.object({
  audience: z.object({ all: z.boolean().default(true), company_ids: z.array(z.number().int()).default([]), department_ids: z.array(z.number().int()).default([]) }).prefault({}),
  pinned: z.boolean().default(false), require_ack: z.boolean().default(false), note: str(1000),
});
async function doPublish(d, opts, user) {
  const files = (await query('SELECT file_name, mime, data FROM office_doc_files WHERE doc_id = $1 ORDER BY id', [d.id])).rows.map((f) => ({ name: f.file_name, mime: f.mime, data: f.data }));
  const lines = [
    d.doc_no && `Số, ký hiệu: ${d.doc_no}`, d.doc_date && `Ngày ban hành: ${d.doc_date.split('-').reverse().join('/')}`,
    d.effective_date && `Ngày hiệu lực: ${d.effective_date.split('-').reverse().join('/')}`, d.company_name && `Đơn vị ban hành: ${d.company_name}`,
    d.signer && `Người ký: ${d.signer}`, d.recipient && `Nơi nhận: ${d.recipient}`,
  ].filter(Boolean);
  const body = [lines.join('\n'), d.content ? `\n${String(d.content).slice(0, 15000)}` : '', files.length ? '\nToàn văn xem trong tệp đính kèm.' : ''].join('\n').trim();
  const postId = await require('./feed').publishPost({
    authorId: user.id, kind: PUBKIND[d.kind], title: `${KIND[d.kind]}${d.doc_no ? ` số ${d.doc_no}` : ''}: ${d.subject}`.slice(0, 300), body,
    audience: opts.audience, pinned: !!opts.pinned, require_ack: !!opts.require_ack, files,
  });
  await query(`UPDATE office_docs SET publish_status = 'published', publish_opts = $2, publish_reviewed_by = $3, publish_reviewed_at = NOW(), feed_post_id = $4,
      status = 'issued', updated_at = NOW(), publish_requested_by = COALESCE(publish_requested_by, $3), publish_requested_at = COALESCE(publish_requested_at, NOW()) WHERE id = $1`,
  [d.id, JSON.stringify({ audience: opts.audience, pinned: !!opts.pinned, require_ack: !!opts.require_ack }), user.id, postId]);
  return postId;
}
async function approvers() {
  return (await query(`SELECT u.id FROM users u WHERE u.is_active AND (u.role IN ('admin','group_director')
    OR EXISTS (SELECT 1 FROM app_members m WHERE m.user_id = u.id AND m.app_code = 'feed' AND m.is_admin AND m.access = 'allow'))`)).rows.map((x) => x.id);
}
/** Người soạn đề nghị ban hành; người có quyền đăng bảng tin thì đăng luôn */
router.post('/docs/:id(\\d+)/publish-request', ah(async (req, res) => {
  const d = await loadDoc(req.user, req.params.id);
  if (!PUBKIND[d.kind]) throw httpError(400, 'Chỉ Thông báo / Quyết định mới ban hành lên bảng tin');
  if (!canEdit(req.user, d) && !canPostFeed(req.user)) throw httpError(403, 'Bạn không có quyền với văn bản này');
  if (d.publish_status === 'published') throw httpError(400, 'Văn bản đã được ban hành lên bảng tin');
  const b = validate(pubSchema, req.body);
  if (!b.audience.all && !b.audience.company_ids.length && !b.audience.department_ids.length) throw httpError(400, 'Chọn đối tượng xem (toàn tập đoàn hoặc công ty / phòng ban)');
  if (canPostFeed(req.user)) return res.json({ published: true, post_id: await doPublish(d, b, req.user) });
  await query(`UPDATE office_docs SET publish_status = 'requested', publish_opts = $2, publish_note = $3, publish_requested_by = $4, publish_requested_at = NOW(),
      publish_reviewed_by = NULL, publish_reviewed_at = NULL, updated_at = NOW() WHERE id = $1`,
  [d.id, JSON.stringify({ audience: b.audience, pinned: b.pinned, require_ack: b.require_ack }), b.note, req.user.id]);
  await notify((await approvers()).filter((x) => x !== req.user.id), `${req.user.full_name} đề nghị ban hành ${KIND[d.kind].toLowerCase()} lên bảng tin: ${d.subject}`, `/office?doc=${d.id}`);
  res.json({ requested: true });
}));
/** Lãnh đạo duyệt & đăng (có thể chỉnh đối tượng / ghim / yêu cầu xác nhận) */
router.post('/docs/:id(\\d+)/publish', ah(async (req, res) => {
  if (!canPostFeed(req.user)) throw httpError(403, 'Chỉ quản trị / Ban TGĐ / quản trị Bảng tin được duyệt ban hành');
  const d = await loadDoc(req.user, req.params.id);
  if (!PUBKIND[d.kind]) throw httpError(400, 'Chỉ Thông báo / Quyết định mới ban hành lên bảng tin');
  if (d.publish_status === 'published') throw httpError(400, 'Văn bản đã được ban hành lên bảng tin');
  const b = validate(pubSchema, { ...(d.publish_opts || {}), ...req.body });
  const postId = await doPublish(d, b, req.user);
  if (d.publish_requested_by && d.publish_requested_by !== req.user.id) await notify([d.publish_requested_by], `Đã duyệt & đăng bảng tin: ${d.subject}`, `/?post=${postId}`);
  res.json({ published: true, post_id: postId });
}));
router.post('/docs/:id(\\d+)/publish-reject', ah(async (req, res) => {
  if (!canPostFeed(req.user)) throw httpError(403, 'Không có quyền');
  const d = await loadDoc(req.user, req.params.id);
  if (d.publish_status !== 'requested') throw httpError(400, 'Văn bản không ở trạng thái chờ duyệt');
  const { note } = validate(z.object({ note: str(1000) }), req.body);
  await query(`UPDATE office_docs SET publish_status = 'rejected', publish_note = $2, publish_reviewed_by = $3, publish_reviewed_at = NOW(), updated_at = NOW() WHERE id = $1`, [d.id, note, req.user.id]);
  if (d.publish_requested_by) await notify([d.publish_requested_by], `Chưa duyệt ban hành "${d.subject}"${note ? `: ${note}` : ''}`, `/office?doc=${d.id}`);
  res.json({ ok: true });
}));
/** Danh sách chờ duyệt ban hành (cho người duyệt) */
router.get('/publish-queue', ah(async (req, res) => {
  if (!canPostFeed(req.user)) return res.json([]);
  res.json((await query(`SELECT o.id, o.kind, o.doc_no, o.subject, o.publish_requested_at, o.publish_note, u.full_name AS requested_by, c.name AS company_name
    FROM office_docs o LEFT JOIN users u ON u.id = o.publish_requested_by LEFT JOIN companies c ON c.id = o.company_id
    WHERE o.publish_status = 'requested' ORDER BY o.publish_requested_at`)).rows);
}));

/* ---------- Tệp đính kèm ---------- */
router.get('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT * FROM office_doc_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  await loadDoc(req.user, f.doc_id);
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.send(f.data);
}));
router.delete('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT id, doc_id FROM office_doc_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  const d = await loadDoc(req.user, f.doc_id);
  if (!canEdit(req.user, d)) throw httpError(403, 'Bạn không có quyền sửa văn bản này');
  await query('DELETE FROM office_doc_files WHERE id=$1', [f.id]);
  res.json({ ok: true });
}));

/* ---------- Kho mẫu văn bản ---------- */
router.get('/templates', ah(async (req, res) => {
  const params = [];
  const where = ['TRUE'];
  if (req.query.kind) { params.push(req.query.kind); where.push(`t.kind = $${params.length}`); }
  const { rows } = await query(
    `SELECT t.id, t.kind, t.company_id, t.name, t.description, t.file_name, t.mime, t.size, t.created_at, c.name AS company_name, u.full_name AS created_by_name
       FROM office_templates t LEFT JOIN companies c ON c.id = t.company_id LEFT JOIN users u ON u.id = t.created_by
      WHERE ${where.join(' AND ')} ORDER BY t.kind, t.name`, params);
  res.json(rows);
}));
const canTpl = (u) => isAll(u) || u.role !== 'employee';
router.post('/templates', ah(async (req, res) => {
  if (!canTpl(req.user)) throw httpError(403, 'Bạn không có quyền thêm mẫu');
  const b = validate(z.object({
    items: z.array(z.object({ kind: z.enum(Object.keys(KIND)), company_id: idOpt, name: z.string().trim().min(1).max(255), description: str(2000),
      file_name: z.string().max(255), mime: z.string().max(120).optional().nullable(), data: z.string().min(1) })).min(1).max(50),
  }), req.body);
  const ids = [];
  for (const t of b.items) {
    const buf = Buffer.from(t.data, 'base64');
    const { rows } = await query(`INSERT INTO office_templates(kind, company_id, name, description, file_name, mime, size, data, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [t.kind, t.company_id, t.name, t.description, t.file_name, t.mime || null, buf.length, buf, req.user.id]);
    ids.push(rows[0].id);
  }
  res.status(201).json({ ids });
}));
router.put('/templates/:id(\\d+)', ah(async (req, res) => {
  if (!canTpl(req.user)) throw httpError(403, 'Bạn không có quyền sửa mẫu');
  const b = validate(z.object({ kind: z.enum(Object.keys(KIND)), company_id: idOpt, name: z.string().trim().min(1).max(255), description: str(2000) }), req.body);
  await query('UPDATE office_templates SET kind=$1, company_id=$2, name=$3, description=$4 WHERE id=$5', [b.kind, b.company_id, b.name, b.description, req.params.id]);
  res.json({ ok: true });
}));
router.get('/templates/:id(\\d+)/file', ah(async (req, res) => {
  const t = (await query('SELECT * FROM office_templates WHERE id=$1', [req.params.id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  res.setHeader('Content-Type', t.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(t.file_name)}`);
  res.send(t.data);
}));
router.delete('/templates/:id(\\d+)', ah(async (req, res) => {
  if (!canTpl(req.user)) throw httpError(403, 'Bạn không có quyền xóa mẫu');
  await query('DELETE FROM office_templates WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- Nhập / xuất SỔ THEO DÕI CÔNG VĂN (mỗi sheet = 1 công ty, đúng mẫu Tập đoàn) ---------- */
const BOOK_COLS = [
  ['number_taker', 'Người lấy số', ['nguoi lay so']],
  ['doc_date', 'Ngày tháng lấy số', ['ngay thang lay so', 'ngay lay so', 'ngay den', 'ngay nhan']],
  ['doc_no', 'Số, ký hiệu VB', ['so, ky hieu vb', 'so ky hieu vb', 'so, ky hieu', 'so ky hieu van ban', 'so hieu van ban']],
  ['seq_label', 'Số', ['so', 'so den']],
  ['symbol', 'Ký hiệu', ['ky hieu']],
  ['effective_date', 'Ngày tháng hiệu lực của VB', ['ngay thang hieu luc cua vb', 'ngay hieu luc', 'ngay thang van ban', 'ngay van ban', 'ngay ban hanh']],
  ['subject', 'Trích yếu VB', ['trich yeu vb', 'trich yeu', 'trich yeu noi dung', 'noi dung']],
  ['recipient', 'Nơi gửi đến', ['noi gui den', 'noi nhan', 'gui den']],
  ['sender', 'Nơi gửi', ['noi gui', 'co quan ban hanh', 'noi ban hanh', 'don vi gui', 'tac gia']],
  ['drafter', 'Người Soạn', ['nguoi soan', 'nguoi soan thao']],
  ['signer', 'Người ký', ['nguoi ky']],
  ['storage', 'Nơi lưu', ['noi luu', 'luu tru']],
  ['note', 'Ghi chú', ['ghi chu']],
];
const nrm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const COLMAP = new Map(); BOOK_COLS.forEach(([k, l, al]) => [l, ...al].forEach((h) => COLMAP.set(nrm(h).replace(/[.:]/g, ''), k)));
const KIND_TITLE = { outgoing: 'SỔ THEO DÕI CÔNG VĂN ĐI', incoming: 'SỔ THEO DÕI CÔNG VĂN ĐẾN', notice: 'SỔ THEO DÕI THÔNG BÁO', decision: 'SỔ THEO DÕI QUYẾT ĐỊNH' };

function parseBook(buf, defKind) {
  const XLSX = require('xlsx');
  const { toDate } = require('../lib/fastwork');
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const sheets = [];
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const hi = aoa.slice(0, 15).findIndex((r) => (r || []).some((c) => nrm(c).startsWith('trich yeu')));
    if (hi < 0) continue;
    const keys = aoa[hi].map((h) => COLMAP.get(nrm(h).replace(/[.:]/g, '')) || null);
    // tiêu đề sổ & tên công ty: các dòng phía trên dòng tiêu đề cột
    const above = aoa.slice(0, hi).map((r) => (r || []).map((c) => String(c ?? '').trim()).find(Boolean) || '').filter(Boolean);
    const titleRow = above.find((t) => /theo doi/.test(nrm(t))) || '';
    let kind = defKind;
    if (/den/.test(nrm(titleRow).replace('theo doi', ''))) kind = 'incoming';
    const compTitle = above.filter((t) => t !== titleRow).map((t) => t.replace(/\s+/g, ' ').trim()).find((t) => !['chi nhanh', 'cong ty', 'lien danh', ''].includes(nrm(t))) || '';
    const rows = [];
    for (const [i, r] of aoa.slice(hi + 1).entries()) {
      const o = {};
      keys.forEach((k, j) => { if (k && o[k] == null && r[j] != null && String(r[j]).trim() !== '') o[k] = r[j]; });
      if (!o.doc_no && !o.subject) continue;
      for (const k of ['doc_date', 'effective_date']) o[k] = o[k] == null ? null : toDate(o[k]);
      for (const k of Object.keys(o)) if (typeof o[k] === 'number' && !['doc_date', 'effective_date'].includes(k)) o[k] = String(o[k]);
      for (const k of Object.keys(o)) if (typeof o[k] === 'string') o[k] = o[k].replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
      o.doc_no = o.doc_no || (o.seq_label && o.symbol ? `${o.seq_label}${o.symbol}` : o.seq_label || null);
      const m = String(o.doc_no || '').match(/^\s*(\d+)/);
      o.seq = m ? Number(m[1]) : (Number(o.seq_label) || null);
      const sym = nrm(o.doc_no || '');
      o.kind = /qd|quyet dinh/.test(sym) ? 'decision' : /\/tb|tb-|thong bao/.test(sym) ? 'notice' : kind;
      o.line = hi + i + 2;
      rows.push(o);
    }
    sheets.push({ sheet: name, title: titleRow, company_title: compTitle || name.trim(), kind, rows });
  }
  if (!sheets.length) throw httpError(400, 'Không thấy sheet nào có cột "Trích yếu" — file chưa đúng mẫu sổ theo dõi công văn');
  return sheets;
}

router.post('/import', ah(async (req, res) => {
  if (!(isAll(req.user) || req.user.role !== 'employee')) throw httpError(403, 'Bạn không có quyền nhập sổ công văn');
  const b = validate(z.object({
    data: z.string().min(1), mode: z.enum(['preview', 'commit']).default('preview'), kind: z.enum(Object.keys(KIND)).default('outgoing'),
    sheet_map: z.record(z.string(), z.union([z.number(), z.string()])).default({}), // tên sheet -> id công ty | "new:Tên" | "skip"
  }), req.body);
  const sheets = parseBook(Buffer.from(b.data, 'base64'), b.kind);
  const { supplierShortName } = require('../lib/supplierCode');
  const ck = (n) => nrm(supplierShortName(n) || n).replace(/[^a-z0-9 ]/g, '').trim();
  const comps = (await query('SELECT id, code, name FROM companies')).rows.map((c) => ({ ...c, key: ck(c.name), codeN: nrm(c.code) }));
  const guess = (sh) => {
    const t = sh.company_title;
    const variants = [t, t.replace(/\([^)]*\)/g, ' '), t.split(/\s[-–]\s/)[0], t.split(/\s[-–]\s/)[0].replace(/\([^)]*\)/g, ' ')].map(ck).filter((x) => x.length >= 3);
    for (const v of variants) { const c = comps.find((x) => x.key === v); if (c) return c; }
    if (/^lien danh/.test(nrm(t))) return null;              // liên danh: để tạo mới / anh chọn
    const sn = nrm(sh.sheet);
    for (const v of variants) {
      const c = comps.filter((x) => x.key.length >= 6 && (v.includes(x.key) || (x.key.includes(v) && v.length >= 8))).sort((a, z) => z.key.length - a.key.length)[0];
      if (c) return c;
    }
    return comps.find((x) => x.codeN === sn) || null;
  };
  const out = sheets.map((sh) => {
    const mv = b.sheet_map[sh.sheet];
    const g = guess(sh);
    let company_id = typeof mv === 'number' ? mv : mv === undefined ? g?.id ?? null : null;
    const new_company = typeof mv === 'string' && mv.startsWith('new:') ? mv.slice(4).trim() : (mv === undefined && !g ? sh.company_title : null);
    return { sheet: sh.sheet, title: sh.title, company_title: sh.company_title, kind: sh.kind, rows: sh.rows.length, skip: mv === 'skip',
      company_id, company_name: comps.find((c) => c.id === company_id)?.name || null, new_company, auto: mv === undefined,
      no_date: sh.rows.filter((r) => !r.doc_date && !r.effective_date).length,
      sample: sh.rows.slice(0, 3).map((r) => ({ doc_no: r.doc_no, doc_date: r.doc_date, subject: r.subject })) };
  });
  // văn bản đã có (trùng công ty + loại + số ký hiệu) -> cập nhật
  if (b.mode === 'preview') return res.json({ sheets: out, total: out.filter((x) => !x.skip).reduce((a, x) => a + x.rows, 0) });

  const done = { created: 0, updated: 0, companies: 0, errors: [] };
  await tx(async (c) => {
    for (const [i, sh] of sheets.entries()) {
      const o = out[i];
      if (o.skip) continue;
      let cid = o.company_id;
      if (!cid && o.new_company) cid = comps.find((x) => x.key === ck(o.new_company) || nrm(x.name) === nrm(o.new_company))?.id || null;
      if (!cid && o.new_company) {
        const base = nrm(supplierShortName(o.new_company) || o.new_company).replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 12) || 'CTY';
        let code = base; let n = 1;
        while ((await c.query('SELECT 1 FROM companies WHERE code=$1', [code])).rows[0]) code = `${base}${++n}`;
        cid = (await c.query('INSERT INTO companies(code, name) VALUES ($1,$2) RETURNING id', [code, o.new_company])).rows[0].id;
        comps.push({ id: cid, code, name: o.new_company, key: ck(o.new_company), codeN: nrm(code) });
        done.companies++;
      }
      checkCompany(req.user, cid);
      for (const r of sh.rows) {
        await c.query('SAVEPOINT r');
        try {
          const subject = (r.subject || '(Chưa có trích yếu – mới lấy số)').slice(0, 1000);
          const vals = { kind: r.kind, company_id: cid, doc_no: r.doc_no?.slice(0, 60) || null, seq: r.seq, seq_label: r.seq_label?.slice(0, 20) || null,
            symbol: r.symbol?.slice(0, 80) || null, doc_date: r.doc_date, effective_date: r.effective_date, subject,
            recipient: r.recipient?.slice(0, 1000) || null, sender: r.sender?.slice(0, 500) || null, number_taker: r.number_taker?.slice(0, 120) || null,
            drafter: r.drafter?.slice(0, 120) || null, signer: r.signer?.slice(0, 255) || null, storage: r.storage?.slice(0, 255) || null, note: r.note || null,
            status: r.kind === 'incoming' ? 'new' : r.subject ? 'issued' : 'draft', source_sheet: sh.sheet.slice(0, 120) };
          const ex = vals.doc_no
            ? (await c.query(`SELECT id FROM office_docs WHERE COALESCE(company_id,0)=COALESCE($1::int,0) AND kind=$2 AND doc_no=$3 LIMIT 1`, [cid, r.kind, vals.doc_no])).rows[0]
            : (await c.query(`SELECT id FROM office_docs WHERE COALESCE(company_id,0)=COALESCE($1::int,0) AND kind=$2 AND doc_no IS NULL AND subject=$3
                 AND doc_date IS NOT DISTINCT FROM $4::date LIMIT 1`, [cid, r.kind, subject, r.doc_date])).rows[0];
          const cols = Object.keys(vals);
          if (ex) {
            await c.query(`UPDATE office_docs SET ${cols.map((k, j) => `${k}=$${j + 1}`).join(', ')}, updated_at=NOW() WHERE id=$${cols.length + 1}`, [...cols.map((k) => vals[k]), ex.id]);
            done.updated++;
          } else {
            await c.query(`INSERT INTO office_docs(${cols.join(',')}, created_by) VALUES (${cols.map((_, j) => `$${j + 1}`).join(',')}, $${cols.length + 1})`, [...cols.map((k) => vals[k]), req.user.id]);
            done.created++;
          }
          await c.query('RELEASE SAVEPOINT r');
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT r');
          done.errors.push(`${sh.sheet} dòng ${r.line} (${r.doc_no || ''}): ${e.message}`);
        }
      }
    }
  });
  res.json({ sheets: out, done });
}));

/** Xuất sổ theo dõi: mỗi công ty 1 sheet, đúng mẫu Tập đoàn */
router.get('/export', ah(async (req, res) => {
  const ExcelJS = require('exceljs');
  const kind = KIND[req.query.kind] ? req.query.kind : 'outgoing';
  req.query.kind = kind;
  const { params, where } = listWhere(req);
  const { rows } = await query(
    `SELECT o.*, c.name AS company_name, c.code AS company_code FROM office_docs o LEFT JOIN companies c ON c.id = o.company_id
      WHERE ${where} ORDER BY c.name NULLS LAST, o.seq NULLS LAST, ${DT} NULLS LAST, o.id`, params);
  const wb = new ExcelJS.Workbook();
  const groups = new Map();
  rows.forEach((r) => { const k = r.company_name || '(Chưa gán công ty)'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  if (!groups.size) groups.set('Trống', []);
  const used = new Set();
  const fmt = (d) => (d ? d.split('-').reverse().join('/') : '');
  const cols = [['STT', 6], ['Người lấy số', 12], ['Ngày tháng lấy số', 13], ['Số, ký hiệu VB', 24], ['Số', 6], ['Ký hiệu', 20], ['Ngày tháng hiệu lực của VB', 14],
    ['Trích yếu VB', 60], [kind === 'incoming' ? 'Nơi gửi' : 'Nơi gửi đến', 34], ['Người Soạn', 14], ['Người ký', 14], ['Nơi lưu', 24]];
  for (const [comp, list] of groups) {
    let sn = (list[0]?.company_code || comp).replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'Sheet';
    while (used.has(sn)) sn = `${sn.slice(0, 25)}_${used.size}`;
    used.add(sn);
    const ws = wb.addWorksheet(sn);
    ws.columns = cols.map(([, w]) => ({ width: w }));
    ws.mergeCells(1, 1, 1, cols.length); ws.mergeCells(2, 1, 2, cols.length);
    ws.getCell(1, 1).value = KIND_TITLE[kind]; ws.getCell(2, 1).value = comp.toUpperCase();
    [1, 2].forEach((r) => { const c = ws.getCell(r, 1); c.font = { bold: true, size: r === 1 ? 14 : 12, color: { argb: 'FF302E6D' } }; c.alignment = { horizontal: 'center' }; });
    const hr = ws.getRow(3); hr.values = cols.map(([h]) => h);
    hr.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF302E6D' } }; c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }; });
    list.forEach((r, i) => {
      const row = ws.addRow([i + 1, r.number_taker, fmt(r.doc_date), r.doc_no, r.seq_label || r.seq, r.symbol, fmt(r.effective_date), r.subject,
        kind === 'incoming' ? r.sender : r.recipient, r.drafter, r.signer, r.storage]);
      row.eachCell({ includeEmpty: true }, (c) => { c.alignment = { wrapText: true, vertical: 'top' }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }; });
    });
    ws.views = [{ state: 'frozen', ySplit: 3 }];
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${KIND_TITLE[kind]}${req.query.year ? ` ${req.query.year}` : ''}.xlsx`)}`);
  await wb.xlsx.write(res); res.end();
}));

module.exports = router;
