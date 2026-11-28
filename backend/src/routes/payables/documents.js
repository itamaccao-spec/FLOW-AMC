/** Đọc chứng từ (nhiều file, OCR, AI), phiếu ĐNTT bên bán, tệp đính kèm */
const {
  addDays, ah, canEdit, docxText, extractFromText, extractXmlFiles, getSettings, httpError,
  loadPayable, logPayable, money, ocrImage, optDate, ownSupplier, parseInvoiceText, parseInvoiceXml,
  pdfText, query, tx, uniqueSupplierCode, validate, z,
} = require('./_shared');

const { parseSellerRequest } = require('../../lib/sellerRequest');
const { normName } = require('../../lib/einvoice');
/* ======================= PHIẾU ĐNTT CỦA BÊN BÁN ======================= */
const sameName = (a, b) => {
  const x = normName(a);
  const y = normName(b);
  return !!x && !!y && (x === y || x.replace(/ /g, '') === y.replace(/ /g, ''));
};
const findPayableByInvoice = (c, supplierId, invoiceNo, ownerId) => c.query(
  `SELECT id, amount, paid_amount, (amount - paid_amount) AS remaining, status, description FROM payables
    WHERE supplier_id = $1 AND (invoice_no = $2 OR doc_no = $2 OR doc_no LIKE '%-' || $2) AND owner_id IS NOT DISTINCT FROM $3
    ORDER BY id DESC LIMIT 1`,
  [supplierId, invoiceNo, ownerId || null]
);
/* ======================= ĐỌC CHỨNG TỪ: NHIỀU FILE + NỘI DUNG TỰ GÕ ======================= */
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', xml: 'application/xml', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip', txt: 'text/plain',
};
const extOf = (n) => (String(n).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
const IMG = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff']);
const FIELDS = ['seller_name', 'seller_tax_code', 'seller_address', 'bank_account', 'bank_name', 'buyer_name', 'buyer_tax_code',
  'invoice_no', 'invoice_series', 'invoice_date', 'amount', 'content'];
const filesSchema = z.array(z.object({ name: z.string().max(255), content: z.string() })).max(30).optional().default([]);
/** Khóa AI đang bật (Quản trị → Kết nối AI) */
async function aiCtx(userId) { try { return { ...(await require('../../lib/ai').status()), userId }; } catch { return { enabled: false }; } }
const AI_IMG = new Set(['png', 'jpg', 'jpeg', 'webp']);
/**
 * Đọc 1 nguồn, có AI: ảnh -> AI đọc ảnh (lỗi thì đọc chữ OCR); PDF scan -> AI đọc file;
 * PDF / Word / chữ không phải hóa đơn chuẩn -> đọc theo quy tắc rồi AI đọc lại phần chữ (AI ưu tiên, quy tắc bù chỗ trống).
 * Hóa đơn XML / hóa đơn PDF đủ MST + số + tổng tiền giữ cách đọc chính xác hiện có.
 */
async function readSource(f, ctx) {
  const ext = extOf(f.name);
  const ai = ctx.ai || {};
  const { aiReadDoc, mergeFields } = require('../../lib/aiDoc');
  const note = (e) => { ctx.aiErrors = [...new Set([...(ctx.aiErrors || []), e.message])]; };
  if (ai.vision && AI_IMG.has(ext)) {
    try { const r = await aiReadDoc({ data: f.content, mime: MIME[ext] }, { userId: ai.userId }); ctx.aiUsed = r.ai; return { type: `Ảnh · AI`, fields: r.fields, ai: r.ai }; } catch (e) { note(e); }
  }
  const r = await readSourceRule(f, ctx);
  if (!ai.enabled) return r;
  try {
    if (r.error && ext === 'pdf' && /scan/.test(r.error) && ai.vision) {
      const a = await aiReadDoc({ data: f.content, mime: MIME.pdf }, { userId: ai.userId }); ctx.aiUsed = a.ai;
      return { type: 'PDF scan · AI', fields: a.fields, ai: a.ai };
    }
    if (r.text && !r.error && !/XML|Hóa đơn PDF|Excel/.test(r.type)) {
      const a = await aiReadDoc({ text: r.text }, { userId: ai.userId }); ctx.aiUsed = a.ai;
      return { ...r, type: `${r.type} · AI`, fields: mergeFields(a.fields, r.fields), ai: a.ai };
    }
  } catch (e) { note(e); }
  return r;
}
/** Đọc 1 nguồn theo quy tắc -> { type, fields, text?, error? } */
async function readSourceRule(f, ctx) {
  const ext = extOf(f.name);
  const buf = Buffer.from(f.content, 'base64');
  if (buf.length > 20 * 1024 * 1024) return { type: ext, error: 'File quá lớn (>20MB)' };
  try {
    if (ext === 'xml' || ext === 'zip') {
      const xmls = extractXmlFiles(f.name, buf);
      for (const x of xmls) {
        try {
          const inv = parseInvoiceXml(x.content);
          const goods = inv.items.filter((i) => i.kind !== '4');
          return {
            type: 'Hóa đơn XML',
            fields: {
              seller_name: inv.seller.name, seller_tax_code: inv.seller.tax_code, seller_address: inv.seller.address,
              bank_account: (inv.seller.bank_account || '').replace(/\s/g, '') || null, bank_name: inv.seller.bank_name || null,
              buyer_name: inv.buyer.name, buyer_tax_code: inv.buyer.tax_code, invoice_no: inv.number, invoice_series: inv.series,
              invoice_date: inv.date, amount: inv.total,
              content: goods.length ? `Thanh toán tiền ${goods[0].name.charAt(0).toLowerCase()}${goods[0].name.slice(1, 150)}${goods.length > 1 ? ` (+${goods.length - 1} mặt hàng)` : ''}` : null,
            },
          };
        } catch { /* thử file tiếp */ }
      }
      return { type: 'XML', error: 'Không phải hóa đơn điện tử' };
    }
    if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm') {
      let x = buf;
      if (ext !== 'xlsx') { // Excel đời cũ (.xls) / có macro: chuyển sang .xlsx để đọc
        const XLSX = require('xlsx');
        x = XLSX.write(XLSX.read(buf, { type: 'buffer', cellFormula: true, cellNF: true }), { type: 'buffer', bookType: 'xlsx' });
      }
      const r = await parseSellerRequest(x);
      return { type: 'Phiếu đề nghị (Excel)', fields: { ...r, seller_tax_code: null },
        ...(r.amount ? {} : { warning: 'Không tìm thấy số tiền trong file Excel – kiểm tra ô "Số tiền / Tổng cộng" hoặc gõ tay số tiền' }) };
    }
    if (ext === 'pdf') {
      const text = await pdfText(buf);
      if (text.replace(/\s/g, '').length < 30) return { type: 'PDF', error: 'PDF dạng ảnh scan – hãy chụp màn hình/ảnh rồi chọn ảnh' };
      const inv = parseInvoiceText(text);
      if (inv.seller.tax_code && inv.total && inv.number) {
        return {
          type: 'Hóa đơn PDF', text,
          fields: {
            seller_name: inv.seller.name, seller_tax_code: inv.seller.tax_code, seller_address: inv.seller.address,
            bank_account: inv.seller.bank_account || null, bank_name: inv.seller.bank_name || null,
            buyer_name: inv.buyer.name, buyer_tax_code: inv.buyer.tax_code, invoice_no: inv.number, invoice_series: inv.series,
            invoice_date: inv.date, amount: inv.total,
            content: inv.items[0] ? `Thanh toán tiền ${inv.items[0].name.charAt(0).toLowerCase()}${inv.items[0].name.slice(1, 200)}` : null,
          },
        };
      }
      return { type: 'PDF', fields: extractFromText(text, ctx), text };
    }
    if (ext === 'docx') {
      const text = docxText(buf);
      return { type: 'Word', fields: extractFromText(text, ctx), text };
    }
    if (ext === 'doc') {
      return { type: ext, error: 'File .doc đời cũ – hãy mở bằng Word rồi Lưu thành .docx' };
    }
    if (IMG.has(ext)) {
      const text = await ocrImage(buf);
      if (text.replace(/\s/g, '').length < 15) return { type: 'Ảnh', error: 'Không đọc được chữ trong ảnh (ảnh mờ/nghiêng?)' };
      return { type: 'Ảnh (đọc chữ)', fields: extractFromText(text, ctx), text };
    }
    if (ext === 'txt') {
      const text = buf.toString('utf8');
      return { type: 'Văn bản', fields: extractFromText(text, ctx), text };
    }
    return { type: ext || 'file', error: 'Chỉ lưu làm chứng từ (không đọc nội dung loại file này)' };
  } catch (e) {
    return { type: ext, error: e.message };
  }
}
/** Lưu chứng từ đính kèm */
async function saveAttachments(c, payableId, files, userId) {
  for (const f of files || []) {
    const buf = Buffer.from(f.content, 'base64');
    if (!buf.length || buf.length > 20 * 1024 * 1024) continue;
    await c.query(
      'INSERT INTO payable_attachments(payable_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [payableId, f.name.slice(0, 255), MIME[extOf(f.name)] || 'application/octet-stream', buf.length, buf, userId]
    );
  }
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ---------- Dán / đọc thông tin nhà cung cấp ---------- */
  router.post('/suppliers/parse', canEdit, ah(async (req, res) => {
    const b = validate(z.object({ text: z.string().max(50000).optional().default(''), files: filesSchema }), req.body);
    const { parseSupplierText } = require('../../lib/supplierParse');
    const out = {};
    const sources = [];
    const merge = (o) => Object.entries(o || {}).forEach(([k, v]) => { if (v && !out[k]) out[k] = v; });
    const ctx = { ai: await aiCtx(req.user.id) };
    const fromAi = (x) => merge({ name: x.seller_name, tax_code: x.seller_tax_code, address: x.seller_address, phone: x.seller_phone, email: x.seller_email,
      contact_name: x.contact_name, account_holder: x.account_holder, bank_account: x.bank_account, bank_name: x.bank_name });
    if (b.text.trim()) {
      if (ctx.ai.enabled) {
        try { const a = await require('../../lib/aiDoc').aiReadDoc({ text: b.text }, { userId: req.user.id, purpose: 'supplier' }); fromAi(a.fields); ctx.aiUsed = a.ai; } catch (e) { ctx.aiErrors = [e.message]; }
      }
      merge(parseSupplierText(b.text)); sources.push(ctx.aiUsed ? 'Nội dung dán · AI' : 'Nội dung dán');
    }
    for (const f of b.files || []) {
      const r = await readSource(f, ctx);
      if (r.ai) { fromAi(r.fields); sources.push(`${f.name} (${r.type})`); if (r.text) merge(parseSupplierText(r.text)); continue; }
      if (r.error) { sources.push(`${f.name}: ${r.error}`); continue; }
      sources.push(`${f.name} (${r.type})`);
      if (r.fields?.seller_tax_code || /Hóa đơn/.test(r.type)) {
        const x = r.fields;
        merge({ name: x.seller_name, tax_code: x.seller_tax_code, address: x.seller_address, bank_account: x.bank_account, bank_name: x.bank_name });
      }
      if (r.text) merge(parseSupplierText(r.text));
      else if (r.fields) merge({ name: r.fields.seller_name, bank_account: r.fields.bank_account, bank_name: r.fields.bank_name });
    }
    let existing = null;
    if (out.tax_code) existing = (await query('SELECT id, name FROM suppliers WHERE tax_code=$1 AND owner_id=$2', [out.tax_code, req.user.id])).rows[0] || null;
    if (!existing && out.bank_account) existing = (await query('SELECT id, name FROM suppliers WHERE bank_account=$1 AND owner_id=$2', [out.bank_account, req.user.id])).rows[0] || null;
    res.json({ fields: out, sources, existing, ai: ctx.aiUsed || null, ai_error: ctx.aiUsed ? null : (ctx.aiErrors || []).join(' · ') || null });
  }));
  router.post('/seller-request/parse', canEdit, ah(async (req, res) => {
    const b = validate(z.object({
      files: filesSchema,
      text: z.string().max(20000).optional().default(''),
      // tương thích bản cũ: 1 file
      name: z.string().max(255).optional(), content: z.string().optional(),
    }), req.body);
    if (b.name && b.content) b.files.push({ name: b.name, content: b.content });
    if (!b.files.length && !b.text.trim()) throw httpError(400, 'Hãy chọn ít nhất 1 tệp hoặc nhập nội dung');

    const companies = (await query('SELECT id, name, tax_code FROM companies')).rows;
    const suppliers = (await query('SELECT id, name, tax_code, bank_account FROM suppliers WHERE owner_id = $1', [req.user.id])).rows; // chỉ NCC của chính mình
    const ctx = { companies, suppliers, ai: await aiCtx(req.user.id) };

    // Ưu tiên: nội dung anh tự gõ > hóa đơn XML > phiếu Excel > PDF > ảnh
    const rank = (t) => (t === 'Bạn nhập' ? 0 : /XML/.test(t) ? 1 : /Hóa đơn PDF/.test(t) ? 2 : /Excel|Word/.test(t) ? 3 : /PDF/.test(t) ? 4 : 5);
    const sources = [];
    if (b.text.trim()) {
      let fields = extractFromText(b.text, ctx);
      if (ctx.ai.enabled && b.text.trim().length > 15) {
        try { const a = await require('../../lib/aiDoc').aiReadDoc({ text: b.text }, { userId: req.user.id }); fields = require('../../lib/aiDoc').mergeFields(a.fields, fields); ctx.aiUsed = a.ai; } catch (e) { ctx.aiErrors = [e.message]; }
      }
      sources.push({ name: 'Nội dung tự nhập', type: 'Bạn nhập', fields, text: b.text });
    }
    for (const f of b.files) sources.push({ name: f.name, ...(await readSource(f, ctx)) });
    const ordered = [...sources].sort((a, c) => rank(a.type) - rank(c.type));

    const parsed = {};
    for (const k of FIELDS) {
      const src = ordered.find((s) => s.fields && s.fields[k] !== undefined && s.fields[k] !== null && s.fields[k] !== '');
      if (src) parsed[k] = src.fields[k];
    }
    // Khớp danh mục
    const fromSrc = (key) => ordered.map((s) => s.fields && s.fields[key]).find(Boolean) || null;
    const company = companies.find((c) => parsed.buyer_tax_code && c.tax_code === parsed.buyer_tax_code)
      || fromSrc('company') || companies.find((c) => sameName(c.name, parsed.buyer_name)) || null;
    const acc = (parsed.bank_account || '').replace(/\s/g, '');
    const supplier = suppliers.find((s) => parsed.seller_tax_code && s.tax_code === parsed.seller_tax_code)
      || fromSrc('supplier') || suppliers.find((s) => sameName(s.name, parsed.seller_name))
      || suppliers.find((s) => acc && (s.bank_account || '').replace(/\s/g, '') === acc) || null;
    if (supplier && !parsed.seller_name) parsed.seller_name = supplier.name;
    const payable = supplier && parsed.invoice_no ? (await findPayableByInvoice({ query }, supplier.id, parsed.invoice_no, req.user.id)).rows[0] || null : null;

    res.json({
      parsed,
      company: company ? { id: company.id, name: company.name } : null,
      supplier: supplier ? { id: supplier.id, name: supplier.name } : null,
      payable, ai: ctx.aiUsed || null, ai_error: ctx.aiUsed ? null : (ctx.aiErrors || []).join(' · ') || null,
      sources: sources.map((s) => ({
        name: s.name, type: s.type, error: s.error || null, warning: s.warning || null,
        found: s.fields ? FIELDS.filter((k) => s.fields[k]).length : 0,
        text: s.text ? s.text.slice(0, 3000) : null,
      })),
    });
  }));
  router.post('/:id(\\d+)/attachments', canEdit, ah(async (req, res) => {
    const { files } = validate(z.object({ files: filesSchema }), req.body);
    const p = await loadPayable(req.user, req.params.id);
    await tx((c) => saveAttachments(c, p.id, files, req.user.id));
    res.status(201).json({ ok: true, count: files.length });
  }));
  router.get('/attachments/:aid(\\d+)', ah(async (req, res) => {
    const a = (await query('SELECT payable_id, file_name, mime, data FROM payable_attachments WHERE id=$1', [req.params.aid])).rows[0];
    if (!a) throw httpError(404, 'Không tìm thấy chứng từ');
    await loadPayable(req.user, a.payable_id); // kiểm tra quyền xem
    res.setHeader('Content-Type', a.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.end(a.data);
  }));
  router.delete('/attachments/:aid(\\d+)', canEdit, ah(async (req, res) => {
    await query('DELETE FROM payable_attachments WHERE id=$1', [req.params.aid]);
    res.json({ ok: true });
  }));
  router.post('/seller-request/apply', canEdit, ah(async (req, res) => {
    const b = validate(z.object({
      company_id: z.coerce.number().int(),
      supplier_id: z.coerce.number().int().optional().nullable(),
      seller_name: z.string().trim().min(1).max(255),
      seller_tax_code: z.string().trim().max(30).optional().nullable(),
      seller_address: z.string().max(500).optional().nullable(),
      bank_account: z.string().max(50).optional().nullable(),
      bank_name: z.string().max(255).optional().nullable(),
      invoice_no: z.string().max(20).optional().nullable(),
      invoice_date: optDate,
      amount: money,
      description: z.string().trim().min(1).max(1000),
      invoice_series: z.string().max(20).optional().nullable(),
      attachments: filesSchema,
    }), req.body);
    const defaultDueDays = parseInt((await getSettings()).payable_due_days || '30', 10);
    const out = await tx(async (c) => {
      let supplierId = b.supplier_id;
      if (supplierId) await ownSupplier(req.user, supplierId, c);
      if (!supplierId) {
        const code = await uniqueSupplierCode(c.query.bind(c), b.seller_name, null, req.user.id);
        supplierId = (await c.query(
          `INSERT INTO suppliers(code, name, tax_code, address, bank_account, bank_name, owner_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id`,
          [code, b.seller_name, b.seller_tax_code || null, b.seller_address || null, b.bank_account || null, b.bank_name || null, req.user.id]
        )).rows[0].id;
        await logPayable(c.query.bind(c), { kind: 'supplier_new', title: `NCC mới từ phiếu ĐNTT bên bán: ${b.seller_name}`, source: 'seller', supplier_id: supplierId, user_id: req.user.id,
          detail: { bank_account: b.bank_account || null, bank_name: b.bank_name || null } });
      } else {
        // Cập nhật tài khoản ngân hàng theo phiếu đề nghị mới nhất của bên bán
        await c.query(
          `UPDATE suppliers SET bank_account = COALESCE(NULLIF($1,''), bank_account), bank_name = COALESCE(NULLIF($2,''), bank_name),
                  address = COALESCE(address, $3) WHERE id = $4`,
          [b.bank_account || '', b.bank_name || '', b.seller_address || null, supplierId]
        );
      }
      const p = b.invoice_no ? (await findPayableByInvoice(c, supplierId, b.invoice_no, req.user.id)).rows[0] : null;
      if (p) {
        await saveAttachments(c, p.id, b.attachments, req.user.id);
        return { payable_id: p.id, created: false, request_amount: Math.min(b.amount, p.remaining) };
      }
      const sup = (await c.query('SELECT payment_terms_days FROM suppliers WHERE id=$1', [supplierId])).rows[0];
      const due = b.invoice_date ? addDays(b.invoice_date, sup.payment_terms_days ?? defaultDueDays) : null;
      const id = (await c.query(
        `INSERT INTO payables(company_id, supplier_id, doc_no, invoice_no, description, invoice_date, due_date, amount, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [b.company_id, supplierId, b.invoice_no ? `${b.invoice_series ? `${b.invoice_series}-` : ''}${b.invoice_no}` : null, b.invoice_no || null,
         b.description, b.invoice_date, due, b.amount, 'Tạo từ phiếu đề nghị thanh toán của bên bán', req.user.id]
      )).rows[0].id;
      if (b.invoice_series) await c.query('UPDATE payables SET invoice_series=$1 WHERE id=$2', [b.invoice_series, id]);
      await saveAttachments(c, id, b.attachments, req.user.id);
      return { payable_id: id, created: true, request_amount: b.amount };
    });
    res.json(out);
  }));
};
