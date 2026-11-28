/**
 * Theo dõi tài khoản / gói AI (thuộc ứng dụng Công nợ):
 * danh mục tài khoản AI + người dùng, hóa đơn mua AI (PDF / ảnh / Gmail / Excel / nhập tay),
 * báo cáo chi phí theo công cụ – công ty người dùng – người dùng – tháng, xuất bảng kê thanh toán theo mẫu.
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { can } = require('../lib/perm');
const { today, addDays } = require('../lib/period');
const { pdfText, ocrImage } = require('../lib/textExtract');
const { parseAiInvoice, aiParseInvoice, calcTax, buildBangKe, vndOf, readBangKe, VENDORS } = require('../lib/aiInvoice');
const { vndToWords } = require('../lib/dntt');

router.use(requireAuth);
router.use(requireApp('payables'));
router.use((req, res, next) => { req.user._payAll = req.user.role === 'admin' && req.get('X-Pay-All') === '1'; next(); });

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = z.union([dateStr, z.literal(''), z.null()]).optional().transform((v) => v || null);
const optStr = (n) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const optInt = z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional().transform((v) => (v ? Number(v) : null));
const num = z.coerce.number().min(0);

const need = (user, action) => { const sc = can(user, 'payables', action); if (!sc) throw httpError(403, 'Bạn không có quyền với mục Công nợ / tài khoản AI'); return sc; };
/** Phạm vi công ty (giống Công nợ): ngoài "toàn tập đoàn" thì chỉ công ty mình + phạm vi mở rộng */
/** Mặc định chỉ dữ liệu của chính mình (owner_id); admin bật "Tất cả mọi người" thì theo phạm vi công ty như cũ */
function scope(user, params, col) {
  const sc = need(user, 'view');
  if (!user._payAll) { params.push(user.id); return `${col.split('.')[0]}.owner_id = $${params.length}`; }
  if (sc === 'group') return 'TRUE';
  params.push([user.company_id, ...(user.scope_company_ids || [])].filter(Boolean));
  return `(${col} = ANY($${params.length}::int[]) OR ${col} IS NULL)`;
}
async function getRate() {
  const v = (await query(`SELECT value FROM settings WHERE key = 'ai_usd_rate'`)).rows[0]?.value;
  return Number(v) || 26500;
}

/* ---------------- thông tin chung ---------------- */
router.get('/meta', ah(async (req, res) => {
  need(req.user, 'view');
  const p = {};
  for (const a of ['view', 'create', 'edit', 'delete', 'export']) p[a] = can(req.user, 'payables', a);
  res.json({ perms: p, rate: await getRate(), tools: VENDORS.map((v) => ({ tool: v.tool, vendor: v.vendor, tax_mode: v.tax_mode, tax_rate: v.tax_rate })) });
}));
router.put('/settings', ah(async (req, res) => {
  need(req.user, 'edit');
  const { rate } = validate(z.object({ rate: z.coerce.number().positive().max(1000000) }), req.body);
  await query(`INSERT INTO settings(key, value) VALUES ('ai_usd_rate', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(rate)]);
  res.json({ ok: true });
}));

/* ---------------- tài khoản AI + người dùng ---------------- */
const ACC_SQL = `SELECT a.*, c.name AS company_name,
    COALESCE((SELECT json_agg(json_build_object('id', m.id, 'user_id', m.user_id, 'user_name', COALESCE(u.full_name, m.user_name), 'company_id', COALESCE(m.company_id, u.company_id),
        'company_name', COALESCE(mc.name, uc.name), 'from_date', m.from_date, 'to_date', m.to_date, 'note', m.note) ORDER BY m.id)
      FROM ai_account_users m LEFT JOIN users u ON u.id = m.user_id LEFT JOIN companies mc ON mc.id = m.company_id LEFT JOIN companies uc ON uc.id = u.company_id
      WHERE m.account_id = a.id), '[]') AS members,
    (SELECT MAX(i.pay_date) FROM ai_invoices i WHERE i.account_id = a.id) AS last_paid,
    (SELECT COUNT(*)::int FROM ai_invoices i WHERE i.account_id = a.id) AS invoices
  FROM ai_accounts a LEFT JOIN companies c ON c.id = a.company_id`;
router.get('/accounts', ah(async (req, res) => {
  const params = [];
  const { rows } = await query(`${ACC_SQL} WHERE ${scope(req.user, params, 'a.company_id')} ORDER BY a.status, a.tool, a.plan`, params);
  res.json(rows);
}));
const accSchema = z.object({
  tool: z.string().trim().min(1, 'Nhập công cụ AI').max(60), vendor: optStr(160), plan: optStr(200), login_email: optStr(200),
  seats: z.coerce.number().int().min(1).max(10000).default(1), cycle: z.enum(['month', 'year', 'prepaid']).default('month'),
  currency: z.enum(['USD', 'VND', 'EUR']).default('USD'), unit_price: z.union([num, z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : Number(v))),
  tax_rate: z.coerce.number().min(0).max(0.99).default(0.1), tax_mode: z.enum(['net', 'gross']).default('net'),
  company_id: optInt, card: optStr(60), next_renewal: optDate, status: z.enum(['active', 'paused', 'cancelled']).default('active'), note: optStr(2000),
  members: z.array(z.object({ user_id: optInt, user_name: optStr(160), company_id: optInt, from_date: optDate, to_date: optDate, note: optStr(300) })).optional(),
});
async function saveMembers(c, id, members) {
  if (!members) return;
  await c.query('DELETE FROM ai_account_users WHERE account_id = $1', [id]);
  for (const m of members) {
    if (!m.user_id && !m.user_name) continue;
    let co = m.company_id;
    if (!co && m.user_id) co = (await c.query('SELECT company_id FROM users WHERE id = $1', [m.user_id])).rows[0]?.company_id || null;
    await c.query('INSERT INTO ai_account_users(account_id, user_id, user_name, company_id, from_date, to_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, m.user_id, m.user_id ? null : m.user_name, co, m.from_date, m.to_date, m.note]);
  }
}
const accCols = (b) => [b.tool, b.vendor, b.plan, b.login_email, b.seats, b.cycle, b.currency, b.unit_price, b.tax_rate, b.tax_mode, b.company_id, b.card, b.next_renewal, b.status, b.note];
router.post('/accounts', ah(async (req, res) => {
  need(req.user, 'create');
  const b = validate(accSchema, req.body);
  if (!b.company_id) b.company_id = req.user.company_id;
  const id = await tx(async (c) => {
    const { rows } = await c.query(`INSERT INTO ai_accounts(tool, vendor, plan, login_email, seats, cycle, currency, unit_price, tax_rate, tax_mode, company_id, card, next_renewal, status, note, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, [...accCols(b), req.user.id]);
    await saveMembers(c, rows[0].id, b.members);
    return rows[0].id;
  });
  res.status(201).json({ id });
}));
async function loadAcc(user, id) {
  const params = [id];
  const a = (await query(`${ACC_SQL} WHERE a.id = $1 AND ${scope(user, params, 'a.company_id')}`, params)).rows[0];
  if (!a) throw httpError(404, 'Không tìm thấy tài khoản AI');
  return a;
}
router.put('/accounts/:id(\\d+)', ah(async (req, res) => {
  need(req.user, 'edit');
  const a = await loadAcc(req.user, req.params.id);
  const b = validate(accSchema, req.body);
  await tx(async (c) => {
    await c.query(`UPDATE ai_accounts SET tool=$1, vendor=$2, plan=$3, login_email=$4, seats=$5, cycle=$6, currency=$7, unit_price=$8, tax_rate=$9, tax_mode=$10,
        company_id=$11, card=$12, next_renewal=$13, status=$14, note=$15 WHERE id=$16`, [...accCols(b), a.id]);
    await saveMembers(c, a.id, b.members);
  });
  res.json({ ok: true });
}));
router.delete('/accounts/:id(\\d+)', ah(async (req, res) => {
  need(req.user, 'delete');
  const a = await loadAcc(req.user, req.params.id);
  await query('DELETE FROM ai_accounts WHERE id = $1', [a.id]);
  res.json({ ok: true });
}));

/* ---------------- hóa đơn ---------------- */
const INV_COLS = `i.id, i.account_id, i.company_id, i.tool, i.vendor, i.plan, i.doc_no, i.pay_date, i.period_from, i.period_to, i.currency, i.qty, i.unit_price,
  i.tax_rate, i.tax_mode, i.tax, i.total, i.rate, i.account_email, i.note, i.source, i.user_id, i.user_name, i.file_name, (i.file_data IS NOT NULL) AS has_file, i.created_at`;
function invWhere(req) {
  const params = [];
  const w = [scope(req.user, params, 'i.company_id')];
  const f = req.query;
  const add = (cond, v) => { params.push(v); w.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.from) add('i.pay_date >= ?::date', f.from);
  if (f.to) add('i.pay_date <= ?::date', f.to);
  if (f.company_id) add('i.company_id = ?', f.company_id);
  if (f.account_id) add('i.account_id = ?', f.account_id);
  if (f.tool) add('i.tool = ?', f.tool);
  if (f.q) add(`(i.tool ILIKE ? OR i.plan ILIKE ? OR i.doc_no ILIKE ? OR i.account_email ILIKE ? OR i.note ILIKE ?)`, `%${f.q}%`);
  if (f.ids) add('i.id = ANY(?::int[])', String(f.ids).split(',').map(Number).filter(Boolean));
  return { params, where: w.join(' AND ') };
}
router.get('/invoices', ah(async (req, res) => {
  const { params, where } = invWhere(req);
  const rate = await getRate();
  const { rows } = await query(`SELECT ${INV_COLS}, c.name AS company_name, a.login_email, a.plan AS account_plan, COALESCE(iu.full_name, i.user_name) AS inv_user,
      (SELECT string_agg(COALESCE(u.full_name, m.user_name), ', ') FROM ai_account_users m LEFT JOIN users u ON u.id = m.user_id
        WHERE m.account_id = i.account_id AND (m.from_date IS NULL OR m.from_date <= i.pay_date) AND (m.to_date IS NULL OR m.to_date >= i.pay_date)) AS users
    FROM ai_invoices i LEFT JOIN companies c ON c.id = i.company_id LEFT JOIN ai_accounts a ON a.id = i.account_id LEFT JOIN users iu ON iu.id = i.user_id
    WHERE ${where} ORDER BY i.pay_date DESC, i.id DESC LIMIT 3000`, params);
  res.json({ rate, items: rows.map((r) => ({ ...r, vnd: vndOf(r, r.rate || rate) })) });
}));

const invSchema = z.object({
  account_id: optInt, company_id: optInt, tool: z.string().trim().min(1, 'Nhập công cụ AI').max(60), vendor: optStr(160), plan: optStr(200), doc_no: optStr(300),
  pay_date: dateStr, period_from: optDate, period_to: optDate, currency: z.enum(['USD', 'VND', 'EUR']).default('USD'),
  qty: z.coerce.number().positive().default(1), unit_price: num.default(0), tax_rate: z.coerce.number().min(0).max(0.99).default(0),
  tax_mode: z.enum(['net', 'gross']).default('net'), rate: z.union([num, z.literal(''), z.null()]).optional().transform((v) => (v ? Number(v) : null)),
  account_email: optStr(200), note: optStr(2000), user_id: optInt, user_name: optStr(160), source: z.enum(['manual', 'pdf', 'gmail', 'excel']).default('manual'), source_ref: optStr(500),
  file: z.object({ name: z.string().max(255), content: z.string() }).optional().nullable(),
});
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', html: 'text/html', eml: 'message/rfc822' };
async function insertInv(c, b, userId) {
  if (b.source_ref && (await c.query('SELECT 1 FROM ai_invoices WHERE source_ref = $1 AND owner_id IS NOT DISTINCT FROM $2', [b.source_ref, userId || null])).rowCount) return null;
  if (b.doc_no && (await c.query('SELECT 1 FROM ai_invoices WHERE doc_no = $1 AND pay_date = $2 AND owner_id IS NOT DISTINCT FROM $3', [b.doc_no, b.pay_date, userId || null])).rowCount) return null;
  if (b.account_id && !(await c.query('SELECT 1 FROM ai_accounts WHERE id = $1 AND owner_id IS NOT DISTINCT FROM $2', [b.account_id, userId || null])).rowCount) b.account_id = null; // chỉ gắn vào tài khoản AI của chính mình
  if (b.account_id && !b.company_id) b.company_id = (await c.query('SELECT company_id FROM ai_accounts WHERE id = $1', [b.account_id])).rows[0]?.company_id || null;
  const sub = Number(b.qty) * Number(b.unit_price);
  const tax = calcTax(sub, b.tax_rate, b.tax_mode, b.currency);
  const buf = b.file ? Buffer.from(b.file.content, 'base64') : null;
  if (buf && buf.length > 15 * 1024 * 1024) throw httpError(400, 'File hóa đơn quá lớn (tối đa 15MB)');
  const { rows } = await c.query(`INSERT INTO ai_invoices(account_id, company_id, tool, vendor, plan, doc_no, pay_date, period_from, period_to, currency, qty, unit_price, tax_rate, tax_mode,
      tax, total, rate, account_email, note, source, source_ref, file_name, file_mime, file_data, created_by, user_id, user_name)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27) RETURNING id`,
  [b.account_id, b.company_id, b.tool, b.vendor, b.plan, b.doc_no, b.pay_date, b.period_from, b.period_to, b.currency, b.qty, b.unit_price, b.tax_rate, b.tax_mode,
    tax, +(sub + tax).toFixed(2), b.rate, b.account_email, b.note, b.source, b.source_ref, b.file?.name || null,
    b.file ? (MIME[(b.file.name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream') : null, buf, userId, b.user_id, b.user_id ? null : b.user_name]);
  // gia hạn kế tiếp của tài khoản
  if (b.account_id) {
    const nx = b.period_to || null;
    if (nx) await c.query('UPDATE ai_accounts SET next_renewal = GREATEST(COALESCE(next_renewal, $1::date), $1::date) WHERE id = $2', [nx, b.account_id]);
  }
  return rows[0].id;
}
router.post('/invoices', ah(async (req, res) => {
  need(req.user, 'create');
  const b = validate(invSchema, req.body);
  if (!b.company_id && !b.account_id) b.company_id = req.user.company_id;
  const id = await tx((c) => insertInv(c, b, req.user.id));
  if (!id) throw httpError(400, 'Hóa đơn này đã có (trùng số chứng từ và ngày)');
  res.status(201).json({ id });
}));
/** Lưu nhiều hóa đơn sau khi xem trước (PDF / ảnh / Excel) */
router.post('/invoices/batch', ah(async (req, res) => {
  need(req.user, 'create');
  const { items } = validate(z.object({ items: z.array(z.any()).min(1).max(300) }), req.body);
  const out = { created: 0, duplicate: 0, errors: [] };
  for (const [i, it] of items.entries()) {
    try {
      const b = validate(invSchema, it);
      if (!b.company_id && !b.account_id) b.company_id = req.user.company_id;
      const id = await tx((c) => insertInv(c, b, req.user.id));
      if (id) out.created++; else out.duplicate++;
    } catch (e) { out.errors.push(`Dòng ${i + 1}: ${e.message}`); }
  }
  res.json(out);
}));
router.put('/invoices/:id(\\d+)', ah(async (req, res) => {
  need(req.user, 'edit');
  const params = [req.params.id];
  const cur = (await query(`SELECT i.id FROM ai_invoices i WHERE i.id = $1 AND ${scope(req.user, params, 'i.company_id')}`, params)).rows[0];
  if (!cur) throw httpError(404, 'Không tìm thấy hóa đơn');
  const b = validate(invSchema, req.body);
  const sub = Number(b.qty) * Number(b.unit_price);
  const tax = calcTax(sub, b.tax_rate, b.tax_mode, b.currency);
  if (b.account_id && !b.company_id) b.company_id = (await query('SELECT company_id FROM ai_accounts WHERE id = $1', [b.account_id])).rows[0]?.company_id || null;
  await query(`UPDATE ai_invoices SET account_id=$1, company_id=$2, tool=$3, vendor=$4, plan=$5, doc_no=$6, pay_date=$7, period_from=$8, period_to=$9, currency=$10, qty=$11,
      unit_price=$12, tax_rate=$13, tax_mode=$14, tax=$15, total=$16, rate=$17, account_email=$18, note=$19, user_id=$21, user_name=$22 WHERE id=$20`,
  [b.account_id, b.company_id, b.tool, b.vendor, b.plan, b.doc_no, b.pay_date, b.period_from, b.period_to, b.currency, b.qty, b.unit_price, b.tax_rate, b.tax_mode,
    tax, +(sub + tax).toFixed(2), b.rate, b.account_email, b.note, cur.id, b.user_id, b.user_id ? null : b.user_name]);
  res.json({ ok: true });
}));
router.delete('/invoices/:id(\\d+)', ah(async (req, res) => {
  need(req.user, 'delete');
  const params = [req.params.id];
  const r = await query(`DELETE FROM ai_invoices i WHERE i.id = $1 AND ${scope(req.user, params, 'i.company_id')}`, params);
  if (!r.rowCount) throw httpError(404, 'Không tìm thấy hóa đơn');
  res.json({ ok: true });
}));
router.get('/invoices/:id(\\d+)/file', ah(async (req, res) => {
  const params = [req.params.id];
  const f = (await query(`SELECT i.file_name, i.file_mime, i.file_data FROM ai_invoices i WHERE i.id = $1 AND ${scope(req.user, params, 'i.company_id')}`, params)).rows[0];
  if (!f?.file_data) throw httpError(404, 'Hóa đơn không có file');
  res.setHeader('Content-Type', f.file_mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name || 'hoa-don')}`);
  res.end(f.file_data);
}));

async function ownInv(req) {
  const params = [req.params.id];
  const cur = (await query(`SELECT i.id FROM ai_invoices i WHERE i.id = $1 AND ${scope(req.user, params, 'i.company_id')}`, params)).rows[0];
  if (!cur) throw httpError(404, 'Không tìm thấy hóa đơn');
  return cur;
}
/** Gán nhanh người dùng: chọn nhân viên có sẵn hoặc gõ tên */
router.put('/invoices/:id(\\d+)/user', ah(async (req, res) => {
  need(req.user, 'edit');
  const b = validate(z.object({ user_id: optInt, user_name: optStr(160) }), req.body);
  await query('UPDATE ai_invoices SET user_id = $2, user_name = $3 WHERE id = $1', [(await ownInv(req)).id, b.user_id, b.user_id ? null : b.user_name]);
  res.json({ ok: true });
}));
/** Đính kèm / thay file hóa đơn gốc (PDF / ảnh) */
router.put('/invoices/:id(\\d+)/file', ah(async (req, res) => {
  need(req.user, 'edit');
  const f = validate(z.object({ name: z.string().trim().min(1).max(255), content: z.string().min(10) }), req.body);
  const buf = Buffer.from(f.content, 'base64');
  if (buf.length > 15 * 1024 * 1024) throw httpError(400, 'File hóa đơn quá lớn (tối đa 15MB)');
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  if (!['pdf', 'png', 'jpg', 'jpeg', 'webp', 'html', 'eml'].includes(ext)) throw httpError(400, 'Chỉ nhận PDF, ảnh, .html, .eml');
  await query('UPDATE ai_invoices SET file_name = $2, file_mime = $3, file_data = $4 WHERE id = $1', [(await ownInv(req)).id, f.name, MIME[ext], buf]);
  res.json({ ok: true });
}));
router.delete('/invoices/:id(\\d+)/file', ah(async (req, res) => {
  need(req.user, 'edit');
  await query('UPDATE ai_invoices SET file_name = NULL, file_mime = NULL, file_data = NULL WHERE id = $1', [(await ownInv(req)).id]);
  res.json({ ok: true });
}));

/** Khớp hóa đơn với tài khoản AI: theo email đăng nhập, rồi theo công cụ + gói */
const normW = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function matchAccount(inv, accounts) {
  const act = accounts.filter((a) => a.status !== 'cancelled');
  if (inv.account_email) { const m = act.find((a) => a.login_email && a.login_email.toLowerCase() === inv.account_email.toLowerCase()); if (m) return m; }
  const same = act.filter((a) => a.tool && inv.tool && normW(a.tool) === normW(inv.tool));
  if (same.length === 1) return same[0];
  if (inv.plan) {
    const words = normW(inv.plan).split(' ').filter((w) => w.length > 2);
    const best = same.map((a) => ({ a, s: words.filter((w) => normW(a.plan).includes(w)).length + (Number(a.seats) === Number(inv.qty) ? 1 : 0) })).sort((x, y) => y.s - x.s)[0];
    if (best?.s > 0) return best.a;
  }
  return null;
}
const fillFromAccount = (p, a) => (a ? { ...p, account_id: a.id, company_id: a.company_id, plan: p.plan || a.plan, vendor: p.vendor || a.vendor,
  tax_mode: a.tax_mode || p.tax_mode, tax_rate: p.tax_rate ?? a.tax_rate, account_email: p.account_email || a.login_email } : p);

/** Đọc thử nhiều file hóa đơn (PDF / ảnh / .html / .eml) -> xem trước, chưa lưu */
router.post('/invoices/parse', ah(async (req, res) => {
  need(req.user, 'create');
  const { files } = validate(z.object({ files: z.array(z.object({ name: z.string().max(255), content: z.string() })).min(1).max(50) }), req.body);
  const accounts = (await query('SELECT * FROM ai_accounts WHERE owner_id = $1', [req.user.id])).rows; // chỉ tài khoản AI của chính mình
  const st = await require('../lib/ai').status();
  const out = [];
  for (const f of files) {
    const buf = Buffer.from(f.content, 'base64');
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    const isImg = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
    let text = ''; let readErr = null;
    // chữ trong file (ảnh thì chỉ OCR khi không có AI đọc ảnh – để làm phương án dự phòng)
    const extract = async () => {
      if (ext === 'pdf') return pdfText(buf);
      if (isImg) return ocrImage(buf);
      if (ext === 'eml') { const m = await require('mailparser').simpleParser(buf); return `${m.from?.text || ''}\n${m.subject || ''}\n${m.text || ''}`; }
      return buf.toString('utf8').replace(/<[^>]+>/g, ' ');
    };
    if (!(isImg && st.vision)) { try { text = await extract(); } catch (e) { readErr = e.message; } }
    let hasText = text.replace(/\s/g, '').length >= 20;
    let p = hasText ? parseAiInvoice(text) : {};
    let aiError = null;
    if (st.enabled) { // AI đọc: ảnh gửi ảnh; PDF/email có chữ gửi chữ; PDF scan gửi file
      const input = isImg && st.vision ? { data: f.content, mime: MIME[ext] } : hasText ? { text } : ext === 'pdf' && st.vision ? { data: f.content, mime: MIME.pdf } : null;
      if (input) { try { p = await aiParseInvoice(input, p, { userId: req.user.id }); } catch (e) { aiError = e.message; } }
    }
    if (!p.ai && isImg && st.vision) { // AI lỗi -> đọc chữ trên ảnh bằng OCR
      try { text = await extract(); hasText = text.replace(/\s/g, '').length >= 20; if (hasText) p = parseAiInvoice(text); } catch (e) { readErr = e.message; }
    }
    if (!hasText && !p.ai) {
      out.push({ file: f.name, error: aiError ? `AI không đọc được (${aiError}) – nhập tay giúp` : readErr ? `Không đọc được file: ${readErr}` : 'File không có chữ (ảnh mờ / PDF scan) – nhập tay giúp' });
      continue;
    }
    const a = matchAccount(p, accounts);
    out.push({ file: f.name, ...fillFromAccount({ ...p, pay_date: p.pay_date || today() }, a), matched: a ? `${a.tool} – ${a.plan || ''} ${a.login_email || ''}`.trim() : null, source: 'pdf', ai_error: aiError });
  }
  res.json(out);
}));

/** Nhập Excel đúng mẫu bảng kê */
router.post('/invoices/import-excel', ah(async (req, res) => {
  need(req.user, 'create');
  const { content } = validate(z.object({ content: z.string().min(10) }), req.body);
  let rows;
  try { rows = await readBangKe(Buffer.from(content, 'base64')); } catch (e) { throw httpError(e.status || 400, e.message); }
  const accounts = (await query('SELECT * FROM ai_accounts WHERE owner_id = $1', [req.user.id])).rows; // chỉ tài khoản AI của chính mình
  res.json(rows.map((r) => { const em = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(r.note || '')?.[0] || null; const p = { ...r, account_email: em, source: 'excel' }; const a = matchAccount(p, accounts); return { ...fillFromAccount(p, a), tax_mode: r.tax_mode, tax_rate: r.tax_rate, matched: a ? `${a.tool} – ${a.plan || ''}` : null }; }));
}));

/** Lấy hóa đơn AI từ Gmail (Anthropic, OpenAI, Google Play, DeepSeek…) */
router.post('/gmail-sync', ah(async (req, res) => {
  need(req.user, 'create');
  const { since, until } = validate(z.object({ since: dateStr, until: optDate }), req.body);
  const G = require('../lib/gmailSync');
  const mine = await require('../lib/userMail').mailAccount(req.user.id);
  const acc = mine || (req.user.role === 'admin' ? G.sharedAccount() : null);
  if (!acc) throw httpError(400, 'Bạn chưa kết nối email – vào Tài khoản của tôi → Kết nối email nhận hóa đơn');
  const box = acc.user.toLowerCase();
  if (G.running.has(box)) throw httpError(409, `Hộp thư ${acc.user} đang được đồng bộ, vui lòng đợi`);
  G.running.add(box);
  req.setTimeout(10 * 60 * 1000);
  const { simpleParser } = require('mailparser');
  const accounts = (await query('SELECT * FROM ai_accounts WHERE owner_id = $1', [req.user.id])).rows; // chỉ tài khoản AI của chính mình
  const out = { mailbox: acc.user, scanned: 0, created: [], duplicate: 0, skipped: [] };
  const client = G.imapClient(acc);
  try {
    try { await client.connect(); } catch (e) { throw G.connectError(e, acc); }
    for (const folder of await G.scanFolders(client, acc)) {
    const lock = await client.getMailboxLock(folder);
    try {
      const d2 = (d) => d.replace(/-/g, '/');
      const q = `from:(anthropic.com OR openai.com OR googleplay-noreply@google.com OR payments-noreply@google.com OR deepseek.com OR cursor.com OR perplexity.ai OR midjourney.com OR x.ai OR stripe.com OR github.com) (receipt OR invoice OR "biên lai" OR "hóa đơn" OR "đơn đặt hàng" OR order) after:${d2(since)}${until ? ` before:${d2(addDays(until, 1))}` : ''}`;
      // mail công ty (IMAP chuẩn): lọc theo người gửi + tiêu đề như câu tìm của Gmail
      const FROM = /(anthropic\.com|openai\.com|googleplay-noreply@google\.com|payments-noreply@google\.com|deepseek\.com|cursor\.com|perplexity\.ai|midjourney\.com|x\.ai|stripe\.com|github\.com)$/i;
      const SUBJ = /receipt|invoice|biên lai|hóa đơn|hoá đơn|đơn đặt hàng|order/i;
      const uids = acc.kind === 'imap'
        ? await G.stdFind(client, { since, until, keep: ({ envelope }) => (envelope.from || []).some((f) => FROM.test(f.address || '')) && SUBJ.test(String(envelope.subject || '').normalize('NFC')) })
        : (await client.search({ gmraw: q }, { uid: true })) || [];
      out.scanned += uids.length;
      for (const uid of uids.slice(-200)) {
        const msg = await client.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        const ref = `gmail:${msg.envelope?.messageId || uid}`;
        if ((await query('SELECT 1 FROM ai_invoices WHERE source_ref = $1 AND owner_id = $2', [ref, req.user.id])).rowCount) { out.duplicate++; continue; }
        const mail = await simpleParser(msg.source);
        const pdf = (mail.attachments || []).find((a) => /\.pdf$/i.test(a.filename || '') || a.contentType === 'application/pdf');
        let text = '';
        if (pdf) { try { text = await pdfText(pdf.content); } catch { text = ''; } }
        if (text.replace(/\s/g, '').length < 40) text = `${mail.text || String(mail.html || '').replace(/<[^>]+>/g, ' ')}`;
        const p = parseAiInvoice(`${mail.subject || ''}\n${text}`, { from: mail.from?.text, subject: mail.subject, date: mail.date ? mail.date.toISOString().slice(0, 10) : null, to: mail.to?.value?.[0]?.address });
        if (!p.tool || !p.total) { out.skipped.push(mail.subject || '(không tiêu đề)'); continue; }
        const b = fillFromAccount({ ...p, pay_date: p.pay_date || today(), source: 'gmail', source_ref: ref, note: p.card ? `Thẻ ${p.card}` : null,
          file: pdf ? { name: pdf.filename || 'hoa-don.pdf', content: pdf.content.toString('base64') } : { name: `${(mail.subject || 'email').slice(0, 60)}.eml`, content: Buffer.from(msg.source).toString('base64') } }, matchAccount(p, accounts));
        if (!b.company_id && !b.account_id) b.company_id = req.user.company_id;
        const id = await tx((c) => insertInv(c, validate(invSchema, b), req.user.id));
        if (id) out.created.push({ id, tool: b.tool, plan: b.plan, total: b.total, currency: b.currency, pay_date: b.pay_date, matched: !!b.account_id }); else out.duplicate++;
      }
    } finally { lock.release(); }
    }
  } finally {
    G.running.delete(box);
    await client.logout().catch(() => {});
  }
  res.json(out);
}));

/* ---------------- báo cáo chi phí ---------------- */
/** Chia chi phí từng hóa đơn cho người dùng của tài khoản (mỗi chỗ 1 phần); chỗ trống tính cho công ty thanh toán */
async function allocations(req) {
  const { params, where } = invWhere(req);
  const rate = await getRate();
  const inv = (await query(`SELECT ${INV_COLS}, c.name AS company_name, a.seats, COALESCE(iu.full_name, i.user_name) AS inv_user, iu.company_id AS inv_user_co, iuc.name AS inv_user_co_name
      FROM ai_invoices i LEFT JOIN companies c ON c.id = i.company_id LEFT JOIN ai_accounts a ON a.id = i.account_id
      LEFT JOIN users iu ON iu.id = i.user_id LEFT JOIN companies iuc ON iuc.id = iu.company_id WHERE ${where} ORDER BY i.pay_date`, params)).rows;
  const mem = (await query(`SELECT m.account_id, m.user_id, COALESCE(u.full_name, m.user_name) AS user_name, COALESCE(m.company_id, u.company_id) AS company_id,
      COALESCE(mc.name, uc.name) AS company_name, m.from_date, m.to_date FROM ai_account_users m LEFT JOIN users u ON u.id = m.user_id
      LEFT JOIN companies mc ON mc.id = m.company_id LEFT JOIN companies uc ON uc.id = u.company_id`)).rows;
  const out = [];
  for (const i of inv) {
    const vnd = vndOf(i, i.rate || rate);
    const users = mem.filter((m) => m.account_id === i.account_id && (!m.from_date || m.from_date <= i.pay_date) && (!m.to_date || m.to_date >= i.pay_date));
    const seats = Math.max(users.length, Number(i.qty) > 1 ? Math.round(Number(i.qty)) : (Number(i.seats) || 1), 1);
    const base = { invoice_id: i.id, pay_date: i.pay_date, month: i.pay_date.slice(0, 7), tool: i.tool, plan: i.plan, pay_company: i.company_name, pay_company_id: i.company_id };
    if (i.inv_user) { // người dùng ghi trực tiếp trên hóa đơn: tính trọn cho người đó (nhân viên: công ty của họ; tên gõ tay: công ty thanh toán)
      out.push({ ...base, user: i.inv_user, user_id: i.user_id, company: i.inv_user_co_name || i.company_name || '(Chưa gán công ty)', company_id: i.inv_user_co || i.company_id, vnd });
      continue;
    }
    let used = 0;
    users.forEach((u, k) => {
      const v = k === users.length - 1 && users.length === seats ? vnd - used : Math.round(vnd / seats);
      used += v;
      out.push({ ...base, user: u.user_name, user_id: u.user_id, company: u.company_name || i.company_name || '(Chưa gán công ty)', company_id: u.company_id || i.company_id, vnd: v });
    });
    if (vnd - used !== 0) out.push({ ...base, user: users.length ? `(${seats - users.length} chỗ chưa gán người)` : '(Chưa gán người dùng)', user_id: null, company: i.company_name || '(Chưa gán công ty)', company_id: i.company_id, vnd: vnd - used });
  }
  return { rate, items: out, invoices: inv.length };
}
router.get('/report', ah(async (req, res) => {
  const r = await allocations(req);
  const sum = (key) => Object.values(r.items.reduce((m, x) => { const k = x[key] || '—'; (m[k] = m[k] || { label: k, vnd: 0, n: 0 }).vnd += x.vnd; m[k].n++; return m; }, {})).sort((a, b) => b.vnd - a.vnd);
  res.json({ rate: r.rate, invoices: r.invoices, total: r.items.reduce((s, x) => s + x.vnd, 0), by_tool: sum('tool'), by_company: sum('company'), by_user: sum('user'),
    by_month: sum('month').sort((a, b) => a.label.localeCompare(b.label)), by_pay_company: sum('pay_company'), items: r.items });
}));

/* ---------------- xuất bảng kê thanh toán ---------------- */
router.get('/export', ah(async (req, res) => {
  need(req.user, 'export');
  const { params, where } = invWhere(req);
  const rows = (await query(`SELECT ${INV_COLS} FROM ai_invoices i WHERE ${where} ORDER BY i.pay_date, i.id`, params)).rows;
  if (!rows.length) throw httpError(400, 'Không có hóa đơn trong kỳ đã chọn');
  const rate = Number(req.query.rate) || await getRate();
  const coId = req.query.co || req.query.company_id || rows[0].company_id;
  const company = coId ? (await query('SELECT name, tax_code FROM companies WHERE id = $1', [coId])).rows[0] : null;
  const total = rows.reduce((s, x) => s + vndOf(x, rate), 0);
  const fmt = (d) => d.split('-').reverse().join('/');
  const from = req.query.from || rows[0].pay_date; const to = req.query.to || rows[rows.length - 1].pay_date;
  const pf = rows.map((x) => x.period_from).filter(Boolean).sort()[0]; const pt = rows.map((x) => x.period_to).filter(Boolean).sort().pop();
  const label = req.query.label || (from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') ? `Tháng ${from.slice(5, 7)}/${from.slice(0, 4)}` : `Từ ${fmt(from)} đến ${fmt(to)}`);
  const docs = rows.reduce((s, x) => s + (x.doc_no ? x.doc_no.split('\n').filter(Boolean).length : 1), 0);
  const wb = await buildBangKe({
    company, place: req.query.place || 'Hà Nội', date: req.query.date || today(), rate, docs,
    periodText: `Kỳ: ${label}${pf && pt ? ` (chu kỳ sử dụng ${fmt(pf)} – ${fmt(pt)})` : ''}`,
    words: vndToWords(total).replace(/\.?$/, '.'),
    rows: rows.map((x) => ({ ...x, note: x.note || (x.account_email ? `TK ${x.account_email}` : '') })),
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Bang_ke_cong_cu_AI_${from}_${to}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));

module.exports = router;
