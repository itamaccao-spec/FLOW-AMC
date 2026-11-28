/** Work+: Hợp đồng mua / bán – soạn theo mẫu, nhiều người review, duyệt nhiều cấp tuỳ biến, phân quyền xem / sửa / xoá */
const router = require('express').Router();
const path = require('path');
const AdmZip = require('adm-zip');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');
const { can, scopeSql, inScope } = require('../lib/perm');
const { fillDocx, docxFields, docToDocx, moneyWords } = require('../lib/docFill');

router.use(requireAuth);
router.use(requireApp('work'));

const KIND = { buy: 'Hợp đồng mua', sell: 'Hợp đồng bán' };
const STATUS = { draft: 'Đang soạn', review: 'Đang review', approving: 'Đang trình duyệt', approved: 'Đã duyệt', rejected: 'Bị trả lại', signed: 'Đã ký', cancelled: 'Đã huỷ' };
const ROLE = { viewer: 'Chỉ xem', reviewer: 'Xem & góp ý', editor: 'Xem, góp ý & sửa' };

/* ---------------- trường trộn vào mẫu ---------------- */
const SIDE = [['ten', 'Tên'], ['dia_chi', 'Địa chỉ'], ['mst', 'Mã số thuế'], ['dai_dien', 'Người đại diện'], ['chuc_vu', 'Chức vụ'], ['dien_thoai', 'Điện thoại'], ['email', 'Email'], ['tai_khoan', 'Số tài khoản'], ['ngan_hang', 'Ngân hàng']];
const FIELDS = [
  ['so_hd', 'Số hợp đồng'], ['ten_hd', 'Tên hợp đồng'], ['loai_hd', 'Loại (mua / bán)'],
  ['ngay_ky', 'Ngày ký (dd/mm/yyyy)'], ['ngay_ky_ngay', 'Ngày ký – ngày'], ['ngay_ky_thang', 'Ngày ký – tháng'], ['ngay_ky_nam', 'Ngày ký – năm'],
  ['tu_ngay', 'Hiệu lực từ ngày'], ['den_ngay', 'Hiệu lực đến ngày'],
  ...SIDE.map(([k, l]) => [`ben_a_${k}`, `Bên A – ${l}`]), ...SIDE.map(([k, l]) => [`ben_b_${k}`, `Bên B – ${l}`]),
  ...SIDE.map(([k, l]) => [`ben_mua_${k}`, `Bên mua – ${l}`]), ...SIDE.map(([k, l]) => [`ben_ban_${k}`, `Bên bán – ${l}`]),
  ['gia_tri', 'Giá trị trước thuế'], ['gia_tri_bang_chu', 'Giá trị trước thuế bằng chữ'], ['thue_vat', 'Thuế suất VAT (%)'], ['tien_vat', 'Tiền thuế VAT'],
  ['tong_tien', 'Tổng giá trị (gồm VAT)'], ['tong_tien_bang_chu', 'Tổng giá trị bằng chữ'],
  ['noi_dung', 'Nội dung / hàng hoá, dịch vụ'], ['thanh_toan', 'Điều khoản thanh toán'], ['giao_hang', 'Giao hàng / nghiệm thu'], ['bao_hanh', 'Bảo hành'], ['dieu_khoan_khac', 'Điều khoản khác'],
];
const money = (n) => Number(n || 0).toLocaleString('vi-VN');
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

async function valuesOf(c) {
  const co = c.company_id ? (await query('SELECT * FROM companies WHERE id = $1', [c.company_id])).rows[0] || {} : {};
  const us = { ten: co.name, dia_chi: co.address, mst: co.tax_code, dai_dien: co.representative, chuc_vu: co.representative_title, dien_thoai: co.phone, email: '', tai_khoan: co.bank_account, ngan_hang: co.bank_name };
  const p = c.partner || {};
  const them = { ten: p.name, dia_chi: p.address, mst: p.tax_code, dai_dien: p.representative, chuc_vu: p.title, dien_thoai: p.phone, email: p.email, tai_khoan: p.bank_account, ngan_hang: p.bank_name };
  const v = {};
  const put = (prefix, o) => SIDE.forEach(([k]) => { v[`${prefix}_${k}`] = o[k] || ''; });
  put('ben_a', us); put('ben_b', them); // Bên A luôn là công ty mình
  put(c.kind === 'buy' ? 'ben_mua' : 'ben_ban', us); put(c.kind === 'buy' ? 'ben_ban' : 'ben_mua', them);
  const val = Number(c.value || 0); const rate = Number(c.vat_rate ?? 0); const vat = Math.round((val * rate) / 100); const total = val + vat;
  const t = c.terms || {};
  Object.assign(v, {
    so_hd: c.code || '', ten_hd: c.title, loai_hd: KIND[c.kind],
    ngay_ky: dmy(c.sign_date), tu_ngay: dmy(c.start_date), den_ngay: dmy(c.end_date),
    ngay_ky_ngay: c.sign_date ? String(c.sign_date).slice(8, 10) : '', ngay_ky_thang: c.sign_date ? String(c.sign_date).slice(5, 7) : '', ngay_ky_nam: c.sign_date ? String(c.sign_date).slice(0, 4) : '',
    gia_tri: val ? money(val) : '', gia_tri_bang_chu: val ? moneyWords(val) : '', thue_vat: rate ? String(rate) : '0', tien_vat: val ? money(vat) : '',
    tong_tien: val ? money(total) : '', tong_tien_bang_chu: val ? moneyWords(total) : '',
    noi_dung: t.noi_dung || '', thanh_toan: t.thanh_toan || '', giao_hang: t.giao_hang || '', bao_hanh: t.bao_hanh || '', dieu_khoan_khac: t.dieu_khoan_khac || '',
  });
  for (const [k, val2] of Object.entries(t.extra || {})) v[k] = val2;
  return v;
}
const PH = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const fillText = (s, v) => String(s || '').replace(PH, (m, k) => (v[k] !== undefined && v[k] !== '' ? v[k] : '…………'));
const textFields = (s) => [...new Set([...String(s || '').matchAll(PH)].map((m) => m[1]))];

/* ---------------- tạo file Word từ chữ / đọc chữ từ Word ---------------- */
const xesc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function textToDocx(text) {
  const paras = String(text || '').replace(/\r/g, '').split('\n').map((line) => {
    const t = line.trim();
    const center = /^(CỘNG HOÀ|CỘNG HÒA|Độc lập|HỢP ĐỒNG)/.test(t);
    const bold = center || /^(Điều \d+|ĐIỀU \d+|BÊN [AB]|Bên [AB]\s*[(:])/.test(t);
    return `<w:p><w:pPr>${center ? '<w:jc w:val="center"/>' : '<w:jc w:val="both"/>'}<w:spacing w:after="80"/></w:pPr><w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="26"/></w:rPr><w:t xml:space="preserve">${xesc(line)}</w:t></w:r></w:p>`;
  }).join('');
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`));
  return zip.toBuffer();
}
function docxText(buf) {
  try {
    const xml = new AdmZip(buf).getEntry('word/document.xml').getData().toString('utf8');
    return xml.split(/<\/w:p>/).map((p) => (p.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((x) => x.replace(/<[^>]+>/g, '')).join(''))
      .map((s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')).join('\n').trim();
  } catch { return ''; }
}
async function toDocxBuffer(name, b64) {
  let buf = Buffer.from(b64, 'base64');
  const ext = path.extname(name).toLowerCase();
  if (ext === '.doc') buf = await docToDocx(buf);
  else if (ext !== '.docx') throw httpError(400, 'Chỉ nhận file Word (.docx, .doc)');
  return buf;
}

/* ---------------- quyền ---------------- */
const canManage = (u) => !!can(u, 'biz_contract', 'manage');
async function load(u, id) {
  const { rows: [c] } = await query(`SELECT c.*, uc.full_name AS creator_name, co.name AS company_name, f.name AS flow_name,
      (SELECT role FROM biz_contract_members m WHERE m.contract_id = c.id AND m.user_id = $2) AS my_role
    FROM biz_contracts c LEFT JOIN users uc ON uc.id = c.created_by LEFT JOIN companies co ON co.id = c.company_id
    LEFT JOIN biz_approval_flows f ON f.id = c.flow_id WHERE c.id = $1`, [id, u.id]);
  if (!c) throw httpError(404, 'Không tìm thấy hợp đồng');
  const owner = c.created_by === u.id;
  const target = { id: c.created_by, company_id: c.company_id, department_id: c.department_id };
  const approverIds = (c.flow_steps || []).flatMap((s) => s.approver_ids || []);
  const p = {
    view: owner || !!c.my_role || approverIds.includes(u.id) || inScope(u, can(u, 'biz_contract', 'view'), target),
    comment: owner || ['reviewer', 'editor'].includes(c.my_role) || approverIds.includes(u.id) || inScope(u, can(u, 'biz_contract', 'edit'), target),
    edit: ['draft', 'review', 'rejected'].includes(c.status) && (owner || c.my_role === 'editor' || inScope(u, can(u, 'biz_contract', 'edit'), target)),
    delete: (owner && ['draft', 'rejected', 'cancelled'].includes(c.status)) || inScope(u, can(u, 'biz_contract', 'delete'), target),
    share: owner || inScope(u, can(u, 'biz_contract', 'edit'), target),
    approve: c.status === 'approving' && ((c.flow_steps || [])[c.current_step]?.approver_ids || []).includes(u.id),
  };
  if (!p.view) throw httpError(404, 'Không tìm thấy hợp đồng');
  return { c, p };
}
const event = (cid, uid, action, extra = {}) => query('INSERT INTO biz_contract_events(contract_id, user_id, action, step_index, step_name, note, body) VALUES ($1,$2,$3,$4,$5,$6,$7)',
  [cid, uid, action, extra.step_index ?? null, extra.step_name || null, extra.note || null, extra.body || null]);
const people = async (c) => [c.created_by, ...(await query('SELECT user_id FROM biz_contract_members WHERE contract_id = $1', [c.id])).rows.map((r) => r.user_id)];

/* ---------------- danh mục, mẫu, quy trình ---------------- */
router.get('/meta', ah(async (req, res) => res.json({ fields: FIELDS, kinds: KIND, statuses: STATUS, roles: ROLE, can_manage: canManage(req.user), can_create: !!can(req.user, 'biz_contract', 'create') })));

router.get('/templates', ah(async (req, res) => {
  const { rows } = await query(`SELECT t.id, t.name, t.kind, t.format, t.file_name, t.fields, t.created_at, u.full_name AS creator_name FROM biz_contract_templates t LEFT JOIN users u ON u.id = t.created_by ORDER BY t.name`);
  res.json(rows);
}));
router.get('/templates/:id(\\d+)', ah(async (req, res) => {
  const { rows: [t] } = await query('SELECT id, name, kind, format, content, file_name, fields FROM biz_contract_templates WHERE id = $1', [req.params.id]);
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  if (t.format === 'docx') t.preview = docxText((await query('SELECT file FROM biz_contract_templates WHERE id = $1', [t.id])).rows[0].file);
  res.json(t);
}));
router.get('/templates/:id(\\d+)/file', ah(async (req, res) => {
  const { rows: [t] } = await query('SELECT file, file_name FROM biz_contract_templates WHERE id = $1 AND file IS NOT NULL', [req.params.id]);
  if (!t) throw httpError(404, 'Mẫu không có file Word');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(t.file_name)}`);
  res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(t.file);
}));
const tplSchema = z.object({ name: z.string().trim().min(2).max(200), kind: z.enum(['buy', 'sell', 'all']).default('all'), content: z.string().max(500000).optional(), file_name: z.string().max(255).optional(), file: z.string().max(40_000_000).optional() });
router.post('/templates', ah(async (req, res) => {
  if (!canManage(req.user) && !can(req.user, 'biz_contract', 'create')) throw httpError(403, 'Không có quyền');
  const b = validate(tplSchema, req.body);
  let id;
  if (b.file) {
    const buf = await toDocxBuffer(b.file_name || 'mau.docx', b.file);
    const fields = docxFields(buf);
    id = (await query(`INSERT INTO biz_contract_templates(name, kind, format, file, file_name, fields, created_by) VALUES ($1,$2,'docx',$3,$4,$5,$6) RETURNING id`,
      [b.name, b.kind, buf, (b.file_name || 'mau.docx').replace(/\.doc$/i, '.docx'), JSON.stringify(fields), req.user.id])).rows[0].id;
  } else {
    if (!b.content?.trim()) throw httpError(400, 'Dán nội dung mẫu hoặc chọn file Word');
    id = (await query(`INSERT INTO biz_contract_templates(name, kind, format, content, fields, created_by) VALUES ($1,$2,'text',$3,$4,$5) RETURNING id`,
      [b.name, b.kind, b.content, JSON.stringify(textFields(b.content)), req.user.id])).rows[0].id;
  }
  res.status(201).json({ id });
}));
router.put('/templates/:id(\\d+)', ah(async (req, res) => {
  const { rows: [t] } = await query('SELECT * FROM biz_contract_templates WHERE id = $1', [req.params.id]);
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  if (!canManage(req.user) && t.created_by !== req.user.id) throw httpError(403, 'Chỉ người tạo mẫu hoặc quản lý được sửa');
  const b = validate(tplSchema, req.body);
  if (b.file) {
    const buf = await toDocxBuffer(b.file_name || 'mau.docx', b.file);
    await query(`UPDATE biz_contract_templates SET name=$2, kind=$3, format='docx', file=$4, file_name=$5, content=NULL, fields=$6 WHERE id=$1`, [t.id, b.name, b.kind, buf, (b.file_name || 'mau.docx').replace(/\.doc$/i, '.docx'), JSON.stringify(docxFields(buf))]);
  } else if (b.content !== undefined && t.format === 'text') {
    await query('UPDATE biz_contract_templates SET name=$2, kind=$3, content=$4, fields=$5 WHERE id=$1', [t.id, b.name, b.kind, b.content, JSON.stringify(textFields(b.content))]);
  } else await query('UPDATE biz_contract_templates SET name=$2, kind=$3 WHERE id=$1', [t.id, b.name, b.kind]);
  res.json({ ok: true });
}));
router.delete('/templates/:id(\\d+)', ah(async (req, res) => {
  const { rows: [t] } = await query('SELECT created_by FROM biz_contract_templates WHERE id = $1', [req.params.id]);
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  if (!canManage(req.user) && t.created_by !== req.user.id) throw httpError(403, 'Chỉ người tạo mẫu hoặc quản lý được xoá');
  await query('DELETE FROM biz_contract_templates WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

const flowSchema = z.object({
  name: z.string().trim().min(2).max(200), kind: z.enum(['buy', 'sell', 'all']).default('all'), min_value: z.number().nonnegative().nullable().optional(), is_active: z.boolean().default(true),
  steps: z.array(z.object({ name: z.string().trim().min(1).max(200), approver_ids: z.array(z.number().int()).min(1, 'Mỗi cấp cần ít nhất 1 người duyệt').max(20) })).min(1, 'Cần ít nhất 1 cấp duyệt').max(10),
});
router.get('/flows', ah(async (req, res) => {
  const { rows } = await query('SELECT * FROM biz_approval_flows ORDER BY is_active DESC, kind, min_value NULLS FIRST, name');
  const ids = [...new Set(rows.flatMap((f) => f.steps.flatMap((s) => s.approver_ids)))];
  const names = Object.fromEntries((await query('SELECT id, full_name FROM users WHERE id = ANY($1)', [ids])).rows.map((u) => [u.id, u.full_name]));
  res.json(rows.map((f) => ({ ...f, steps: f.steps.map((s) => ({ ...s, approvers: s.approver_ids.map((i) => ({ id: i, full_name: names[i] || '?' })) })) })));
}));
router.post('/flows', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Chỉ người được giao quản lý quy trình mới tạo được');
  const b = validate(flowSchema, req.body);
  const { rows: [f] } = await query('INSERT INTO biz_approval_flows(name, kind, min_value, steps, is_active) VALUES ($1,$2,$3,$4,$5) RETURNING id', [b.name, b.kind, b.min_value ?? null, JSON.stringify(b.steps), b.is_active]);
  res.status(201).json({ id: f.id });
}));
router.put('/flows/:id(\\d+)', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Không có quyền');
  const b = validate(flowSchema, req.body);
  await query('UPDATE biz_approval_flows SET name=$2, kind=$3, min_value=$4, steps=$5, is_active=$6 WHERE id=$1', [req.params.id, b.name, b.kind, b.min_value ?? null, JSON.stringify(b.steps), b.is_active]);
  res.json({ ok: true });
}));
router.delete('/flows/:id(\\d+)', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Không có quyền');
  await query('DELETE FROM biz_approval_flows WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------------- danh sách hợp đồng ---------------- */
router.get('/', ah(async (req, res) => {
  const u = req.user;
  const params = [u.id];
  const sc = can(u, 'biz_contract', 'view');
  const vis = [`c.created_by = $1`, `EXISTS (SELECT 1 FROM biz_contract_members m WHERE m.contract_id = c.id AND m.user_id = $1)`,
    `EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(c.flow_steps, '[]')) s WHERE s->'approver_ids' @> to_jsonb($1::int))`];
  if (sc) vis.push(scopeSql(u, sc, params, { company: 'c.company_id', dept: 'c.department_id', owner: 'c.created_by' }));
  const where = [`(${vis.join(' OR ')})`];
  const add = (cond, v) => { params.push(v); where.push(cond.replace('?', `$${params.length}`)); };
  if (KIND[req.query.kind]) add('c.kind = ?', req.query.kind);
  if (STATUS[req.query.status]) add('c.status = ?', req.query.status);
  if (req.query.box === 'mine') where.push('c.created_by = $1');
  if (req.query.box === 'review') where.push(`c.status = 'review' AND EXISTS (SELECT 1 FROM biz_contract_members m WHERE m.contract_id = c.id AND m.user_id = $1 AND m.role <> 'viewer')`);
  if (req.query.box === 'approve') where.push(`c.status = 'approving' AND (c.flow_steps -> c.current_step -> 'approver_ids') @> to_jsonb($1::int)`);
  if (req.query.q) add('(c.title ILIKE ? OR c.code ILIKE ? OR c.partner->>\'name\' ILIKE ?)'.replace(/\?/g, `$${params.length + 1}`), `%${String(req.query.q).slice(0, 100)}%`);
  const { rows } = await query(`SELECT c.id, c.code, c.kind, c.title, c.partner->>'name' AS partner_name, c.value, c.vat_rate, c.sign_date, c.status, c.current_step,
      jsonb_array_length(COALESCE(c.flow_steps, '[]')) AS step_count, c.flow_steps -> c.current_step ->> 'name' AS step_name,
      c.updated_at, co.name AS company_name, u.full_name AS creator_name,
      (SELECT COUNT(*)::int FROM biz_contract_comments k WHERE k.contract_id = c.id AND NOT k.resolved) AS open_comments
    FROM biz_contracts c LEFT JOIN companies co ON co.id = c.company_id LEFT JOIN users u ON u.id = c.created_by
    WHERE ${where.join(' AND ')} ORDER BY c.updated_at DESC LIMIT 500`, params);
  res.json(rows);
}));
router.get('/counts', ah(async (req, res) => {
  const { rows: [r] } = await query(`SELECT
      COUNT(*) FILTER (WHERE c.status = 'approving' AND (c.flow_steps -> c.current_step -> 'approver_ids') @> to_jsonb($1::int))::int AS approve,
      COUNT(*) FILTER (WHERE c.status = 'review' AND EXISTS (SELECT 1 FROM biz_contract_members m WHERE m.contract_id = c.id AND m.user_id = $1 AND m.role <> 'viewer'))::int AS review
    FROM biz_contracts c`, [req.user.id]);
  res.json(r);
}));
router.get('/partners', ah(async (req, res) => {
  const q = `%${String(req.query.q || '').slice(0, 80)}%`;
  const [s, p] = await Promise.all([
    query(`SELECT id, name, tax_code, address, phone, email, bank_account, bank_name, contact_name FROM suppliers WHERE is_active AND owner_id = $2 AND (name ILIKE $1 OR tax_code ILIKE $1) ORDER BY name LIMIT 15`, [q, req.user.id]), // NCC riêng từng người
    query(`SELECT DISTINCT ON (partner->>'name') partner FROM biz_contracts WHERE partner->>'name' ILIKE $1 ORDER BY partner->>'name', updated_at DESC LIMIT 15`, [q]),
  ]);
  res.json({ suppliers: s.rows, previous: p.rows.map((r) => r.partner) });
}));

/* ---------------- tạo / sửa ---------------- */
const partnerSchema = z.object({ name: z.string().max(300).default(''), tax_code: z.string().max(30).default(''), address: z.string().max(500).default(''), representative: z.string().max(200).default(''), title: z.string().max(200).default(''), phone: z.string().max(60).default(''), email: z.string().max(200).default(''), bank_account: z.string().max(60).default(''), bank_name: z.string().max(255).default('') }).prefault({});
const contractSchema = z.object({
  kind: z.enum(['buy', 'sell']), title: z.string().trim().min(3, 'Nhập tên hợp đồng').max(300), code: z.string().max(60).optional().nullable(),
  company_id: z.number().int().nullable().optional(), supplier_id: z.number().int().nullable().optional(), partner: partnerSchema,
  value: z.number().nonnegative().nullable().optional(), vat_rate: z.number().min(0).max(100).default(10),
  sign_date: z.string().nullable().optional(), start_date: z.string().nullable().optional(), end_date: z.string().nullable().optional(),
  terms: z.object({ noi_dung: z.string().max(20000).optional(), thanh_toan: z.string().max(5000).optional(), giao_hang: z.string().max(5000).optional(), bao_hanh: z.string().max(5000).optional(), dieu_khoan_khac: z.string().max(10000).optional(), extra: z.record(z.string(), z.string().max(2000)).optional() }).prefault({}),
  template_id: z.number().int().nullable().optional(),
  body: z.string().max(500000).optional().nullable(),
  members: z.array(z.object({ user_id: z.number().int(), role: z.enum(['viewer', 'reviewer', 'editor']) })).max(100).optional(),
});
const d = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** Trộn dữ liệu vào mẫu → body (mẫu chữ) hoặc file Word */
async function generate(c) {
  if (!c.template_id) return {};
  const { rows: [t] } = await query('SELECT * FROM biz_contract_templates WHERE id = $1', [c.template_id]);
  if (!t) return {};
  const v = await valuesOf(c);
  if (t.format === 'text') return { body: fillText(t.content, v), file: null, file_name: null };
  const buf = fillDocx(t.file, v);
  return { body: docxText(buf), file: buf, file_name: `${(c.code || c.title).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120)}.docx` };
}

router.post('/', ah(async (req, res) => {
  if (!can(req.user, 'biz_contract', 'create')) throw httpError(403, 'Bạn không có quyền tạo hợp đồng');
  const b = validate(contractSchema, req.body);
  const c = { ...b, company_id: b.company_id || req.user.company_id || null, sign_date: d(b.sign_date), start_date: d(b.start_date), end_date: d(b.end_date) };
  const gen = b.body ? { body: b.body } : await generate(c);
  const id = await tx(async (cl) => {
    const { rows: [n] } = await cl.query(`INSERT INTO biz_contracts(code, kind, title, company_id, department_id, supplier_id, partner, value, vat_rate, sign_date, start_date, end_date, terms, template_id, body, file, file_name, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [b.code || null, b.kind, b.title, c.company_id, req.user.department_id || null, b.supplier_id || null, JSON.stringify(b.partner), b.value ?? null, b.vat_rate, c.sign_date, c.start_date, c.end_date,
      JSON.stringify(b.terms), b.template_id || null, gen.body || null, gen.file || null, gen.file_name || null, req.user.id]);
    for (const m of b.members || []) if (m.user_id !== req.user.id) await cl.query('INSERT INTO biz_contract_members(contract_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [n.id, m.user_id, m.role]);
    return n.id;
  });
  await event(id, req.user.id, 'create', { body: gen.body });
  const ids = (b.members || []).map((m) => m.user_id).filter((x) => x !== req.user.id);
  await notify(ids, `${req.user.full_name} mời bạn tham gia hợp đồng: ${b.title}`, `/workplus?view=contracts&c=${id}`);
  res.status(201).json({ id });
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  const [members, comments, events] = await Promise.all([
    query(`SELECT m.user_id, m.role, u.full_name, d.name AS department_name FROM biz_contract_members m JOIN users u ON u.id = m.user_id LEFT JOIN departments d ON d.id = u.department_id WHERE m.contract_id = $1 ORDER BY u.full_name`, [c.id]),
    query(`SELECT k.*, u.full_name FROM biz_contract_comments k LEFT JOIN users u ON u.id = k.user_id WHERE k.contract_id = $1 ORDER BY k.id`, [c.id]),
    query(`SELECT e.id, e.action, e.step_index, e.step_name, e.note, e.created_at, e.body IS NOT NULL AS has_body, u.full_name FROM biz_contract_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.contract_id = $1 ORDER BY e.id DESC`, [c.id]),
  ]);
  const ids = [...new Set((c.flow_steps || []).flatMap((s) => s.approver_ids))];
  const names = Object.fromEntries((await query('SELECT id, full_name FROM users WHERE id = ANY($1)', [ids])).rows.map((u) => [u.id, u.full_name]));
  const { file, ...rest } = c;
  res.json({
    ...rest, has_file: !!file, kind_label: KIND[c.kind], status_label: STATUS[c.status], perms: p,
    flow_steps: (c.flow_steps || []).map((s) => ({ ...s, approvers: s.approver_ids.map((i) => ({ id: i, full_name: names[i] || '?' })) })),
    members: members.rows, comments: comments.rows.map((k) => ({ ...k, can_delete: k.user_id === req.user.id || p.share })), events: events.rows,
  });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.edit) throw httpError(403, c.status === 'approving' || c.status === 'approved' || c.status === 'signed' ? 'Hợp đồng đang trình duyệt / đã duyệt – không sửa được' : 'Bạn không có quyền sửa hợp đồng này');
  const b = validate(contractSchema.omit({ members: true }), req.body);
  const n = { ...b, sign_date: d(b.sign_date), start_date: d(b.start_date), end_date: d(b.end_date), company_id: b.company_id ?? c.company_id };
  let body = b.body ?? c.body; let file = c.file; let fileName = c.file_name;
  if (req.query.regenerate === '1') { const g = await generate(n); if (g.body !== undefined) { body = g.body; file = g.file ?? null; fileName = g.file_name ?? null; } }
  await query(`UPDATE biz_contracts SET code=$2, kind=$3, title=$4, company_id=$5, supplier_id=$6, partner=$7, value=$8, vat_rate=$9, sign_date=$10, start_date=$11, end_date=$12, terms=$13, template_id=$14, body=$15, file=$16, file_name=$17, updated_at=NOW() WHERE id=$1`,
    [c.id, b.code || null, b.kind, b.title, n.company_id, b.supplier_id || null, JSON.stringify(b.partner), b.value ?? null, b.vat_rate, n.sign_date, n.start_date, n.end_date, JSON.stringify(b.terms), b.template_id ?? c.template_id, body, file, fileName]);
  if (body !== c.body) await event(c.id, req.user.id, 'edit', { body, note: req.query.regenerate === '1' ? 'Trộn lại dữ liệu vào mẫu' : 'Sửa nội dung' });
  res.json({ ok: true });
}));

router.post('/:id(\\d+)/upload', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.edit) throw httpError(403, 'Không sửa được hợp đồng này');
  const b = validate(z.object({ file_name: z.string().max(255), file: z.string().max(40_000_000) }), req.body);
  const buf = await toDocxBuffer(b.file_name, b.file);
  const body = docxText(buf);
  await query('UPDATE biz_contracts SET file=$2, file_name=$3, body=$4, updated_at=NOW() WHERE id=$1', [c.id, buf, b.file_name.replace(/\.doc$/i, '.docx'), body]);
  await event(c.id, req.user.id, 'upload', { body, note: `Tải lên bản Word: ${b.file_name}` });
  res.json({ ok: true });
}));
router.get('/:id(\\d+)/file', ah(async (req, res) => {
  const { c } = await load(req.user, req.params.id);
  const buf = c.file || textToDocx(c.body || '');
  const name = c.file_name || `${(c.code || c.title).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120)}.docx`;
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(buf);
}));
router.get('/events/:eid(\\d+)', ah(async (req, res) => {
  const { rows: [e] } = await query('SELECT contract_id, body, created_at FROM biz_contract_events WHERE id = $1', [req.params.eid]);
  if (!e) throw httpError(404, 'Không tìm thấy phiên bản');
  await load(req.user, e.contract_id);
  res.json(e);
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.delete) throw httpError(403, 'Bạn không có quyền xoá hợp đồng này');
  await query('DELETE FROM biz_contracts WHERE id = $1', [c.id]);
  res.json({ ok: true });
}));

/* ---------------- người tham gia (phân quyền xem / góp ý / sửa) ---------------- */
router.put('/:id(\\d+)/members', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.share) throw httpError(403, 'Chỉ người soạn hoặc quản lý được phân quyền');
  const { members } = validate(z.object({ members: z.array(z.object({ user_id: z.number().int(), role: z.enum(['viewer', 'reviewer', 'editor']) })).max(100) }), req.body);
  const before = (await query('SELECT user_id FROM biz_contract_members WHERE contract_id = $1', [c.id])).rows.map((r) => r.user_id);
  await tx(async (cl) => {
    await cl.query('DELETE FROM biz_contract_members WHERE contract_id = $1', [c.id]);
    for (const m of members) if (m.user_id !== c.created_by) await cl.query('INSERT INTO biz_contract_members(contract_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [c.id, m.user_id, m.role]);
  });
  const added = members.map((m) => m.user_id).filter((x) => !before.includes(x) && x !== req.user.id);
  await notify(added, `${req.user.full_name} mời bạn tham gia hợp đồng: ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  res.json({ ok: true });
}));

/* ---------------- góp ý ---------------- */
router.post('/:id(\\d+)/comments', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.comment) throw httpError(403, 'Bạn chỉ có quyền xem hợp đồng này');
  const b = validate(z.object({ body: z.string().trim().min(1, 'Nhập góp ý').max(5000), quote: z.string().max(2000).optional() }), req.body);
  await query('INSERT INTO biz_contract_comments(contract_id, user_id, body, quote) VALUES ($1,$2,$3,$4)', [c.id, req.user.id, b.body, b.quote || null]);
  await notify((await people(c)).filter((x) => x !== req.user.id), `${req.user.full_name} góp ý hợp đồng: ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  res.status(201).json({ ok: true });
}));
router.put('/comments/:cid(\\d+)', ah(async (req, res) => {
  const { rows: [k] } = await query('SELECT * FROM biz_contract_comments WHERE id = $1', [req.params.cid]);
  if (!k) throw httpError(404, 'Không tìm thấy góp ý');
  const { p } = await load(req.user, k.contract_id);
  if (!p.edit && k.user_id !== req.user.id) throw httpError(403, 'Không có quyền');
  await query('UPDATE biz_contract_comments SET resolved = $2 WHERE id = $1', [k.id, !!req.body.resolved]);
  res.json({ ok: true });
}));
router.delete('/comments/:cid(\\d+)', ah(async (req, res) => {
  const { rows: [k] } = await query('SELECT * FROM biz_contract_comments WHERE id = $1', [req.params.cid]);
  if (!k) throw httpError(404, 'Không tìm thấy góp ý');
  const { p } = await load(req.user, k.contract_id);
  if (k.user_id !== req.user.id && !p.share) throw httpError(403, 'Không có quyền');
  await query('DELETE FROM biz_contract_comments WHERE id = $1', [k.id]);
  res.json({ ok: true });
}));

/* ---------------- quy trình: review → trình duyệt nhiều cấp → ký ---------------- */
router.post('/:id(\\d+)/review', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.share || !['draft', 'rejected'].includes(c.status)) throw httpError(400, 'Chỉ gửi review khi đang soạn / bị trả lại');
  await query(`UPDATE biz_contracts SET status='review', updated_at=NOW() WHERE id=$1`, [c.id]);
  await event(c.id, req.user.id, 'review', { note: req.body?.note });
  await notify((await people(c)).filter((x) => x !== req.user.id), `Mời review hợp đồng: ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  res.json({ ok: true });
}));
router.post('/:id(\\d+)/submit', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.share || !['draft', 'review', 'rejected'].includes(c.status)) throw httpError(400, 'Hợp đồng không ở trạng thái trình duyệt được');
  const { flow_id, note } = validate(z.object({ flow_id: z.number().int(), note: z.string().max(2000).optional() }), req.body);
  const { rows: [f] } = await query('SELECT * FROM biz_approval_flows WHERE id = $1 AND is_active', [flow_id]);
  if (!f) throw httpError(400, 'Quy trình duyệt không hợp lệ');
  if (f.kind !== 'all' && f.kind !== c.kind) throw httpError(400, `Quy trình này dành cho ${KIND[f.kind].toLowerCase()}`);
  const open = (await query('SELECT COUNT(*)::int n FROM biz_contract_comments WHERE contract_id = $1 AND NOT resolved', [c.id])).rows[0].n;
  if (open && !req.body.force) throw httpError(409, `Còn ${open} góp ý chưa xử lý – xử lý xong hoặc chọn "Vẫn trình duyệt"`);
  await query(`UPDATE biz_contracts SET status='approving', flow_id=$2, flow_steps=$3, current_step=0, updated_at=NOW() WHERE id=$1`, [c.id, f.id, JSON.stringify(f.steps)]);
  await event(c.id, req.user.id, 'submit', { note: note || `Trình duyệt theo quy trình "${f.name}"` });
  await notify(f.steps[0].approver_ids, `Cần duyệt (${f.steps[0].name}): ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  res.json({ ok: true });
}));
router.post('/:id(\\d+)/decide', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  if (!p.approve) throw httpError(403, 'Bạn không phải người duyệt ở cấp hiện tại');
  const { decision, note } = validate(z.object({ decision: z.enum(['approve', 'reject']), note: z.string().max(2000).optional() }), req.body);
  const step = c.flow_steps[c.current_step];
  if (decision === 'reject') {
    if (!note?.trim()) throw httpError(400, 'Nhập lý do trả lại');
    await query(`UPDATE biz_contracts SET status='rejected', updated_at=NOW() WHERE id=$1`, [c.id]);
    await event(c.id, req.user.id, 'reject', { step_index: c.current_step, step_name: step.name, note });
    await notify((await people(c)).filter((x) => x !== req.user.id), `${req.user.full_name} trả lại hợp đồng (${step.name}): ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
    return res.json({ ok: true, status: 'rejected' });
  }
  const next = c.current_step + 1;
  const done = next >= c.flow_steps.length;
  await query(`UPDATE biz_contracts SET current_step=$2, status=$3, updated_at=NOW() WHERE id=$1`, [c.id, done ? c.current_step : next, done ? 'approved' : 'approving']);
  await event(c.id, req.user.id, 'approve', { step_index: c.current_step, step_name: step.name, note });
  if (done) await notify((await people(c)).filter((x) => x !== req.user.id), `Hợp đồng đã được duyệt đủ các cấp: ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  else await notify(c.flow_steps[next].approver_ids, `Cần duyệt (${c.flow_steps[next].name}): ${c.title}`, `/workplus?view=contracts&c=${c.id}`);
  res.json({ ok: true, status: done ? 'approved' : 'approving' });
}));
router.post('/:id(\\d+)/status', ah(async (req, res) => {
  const { c, p } = await load(req.user, req.params.id);
  const { status, note } = validate(z.object({ status: z.enum(['signed', 'cancelled', 'draft']), note: z.string().max(2000).optional() }), req.body);
  if (!p.share) throw httpError(403, 'Không có quyền');
  if (status === 'signed' && c.status !== 'approved') throw httpError(400, 'Chỉ đánh dấu đã ký khi hợp đồng đã duyệt xong');
  if (status === 'draft' && !['review', 'cancelled'].includes(c.status)) throw httpError(400, 'Không đưa về đang soạn được');
  await query('UPDATE biz_contracts SET status=$2, updated_at=NOW() WHERE id=$1', [c.id, status]);
  await event(c.id, req.user.id, status === 'signed' ? 'sign' : status === 'cancelled' ? 'cancel' : 'edit', { note: note || (status === 'draft' ? 'Đưa về đang soạn' : null) });
  res.json({ ok: true });
}));

module.exports = router;
module.exports.fillText = fillText;
