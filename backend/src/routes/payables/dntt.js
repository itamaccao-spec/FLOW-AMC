/** Lập Giấy đề nghị chuyển khoản (đơn lẻ và gộp nhiều hoá đơn) */
const {
  addDays, ah, canEdit, clearSettingsCache, detectTemplate, fillTemplate, getSettings, httpError,
  loadPayable, logPayable, money, optDate, query, today, validate, who, z,
} = require('./_shared');

const { buildDnttWorkbook } = require('../../lib/dntt');
/** Mẫu áp dụng cho 1 công ty: mẫu riêng của công ty -> mẫu mặc định -> null (mẫu 01A có sẵn) */
async function templateFor(companyId) {
  const { rows } = await query(
    `SELECT id FROM dntt_templates WHERE company_id = $1 OR is_default
      ORDER BY CASE WHEN company_id = $1 THEN 0 ELSE 1 END, id DESC LIMIT 1`,
    [companyId]
  );
  return rows[0]?.id || null;
}
/** "Thanh toán tiền …" từ nội dung khoản nợ – không lặp nếu nội dung đã bắt đầu bằng "Thanh toán" */
function payText(desc) {
  const d = String(desc || '').trim();
  if (/^thanh to[aá]n\b/i.test(d.normalize('NFC'))) return d;
  return `Thanh toán tiền ${d.charAt(0).toLowerCase()}${d.slice(1)}`;
}
/** Điền mẫu ĐNTT (file mẫu chọn từ máy / mẫu đã lưu / mẫu mặc định 01A) */
async function renderDntt(req, p, o) {
  let out;
  if (o.template_file) {
    if (o.template_file_name && !/\.xlsx$/i.test(o.template_file_name)) throw httpError(400, 'File mẫu phải là Excel .xlsx');
    const buf = Buffer.from(o.template_file, 'base64');
    let d;
    try { d = await detectTemplate(buf, o.template_sheet || undefined); } catch (e) { throw httpError(400, `Không đọc được file mẫu: ${e.message}`); }
    out = await fillTemplate(buf, d.sheet, d.fields, p, o);
    if (o.save_template) {
      const name = (o.template_file_name || 'Mẫu ĐNTT').replace(/\.xlsx$/i, '');
      o.template_id = (await query(
        `INSERT INTO dntt_templates(name, company_id, file_name, file, sheet_name, fields, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [name, p.company_id, o.template_file_name || null, buf, d.sheet, JSON.stringify(d.fields), req.user.id]
      )).rows[0].id;
    }
  } else if (o.template_id) {
    const t = (await query('SELECT file, sheet_name, fields FROM dntt_templates WHERE id=$1', [o.template_id])).rows[0];
    if (!t) throw httpError(400, 'Mẫu ĐNTT không tồn tại');
    // nhận diện lại theo cách mới nhất (vd mẫu 2 trang) – mẫu đã lưu từ trước cũng được điền đủ
    let fields = t.fields;
    try {
      const d = await detectTemplate(t.file, t.sheet_name);
      if (d.sheet === t.sheet_name && JSON.stringify(d.fields) !== JSON.stringify(t.fields)) {
        fields = d.fields;
        await query('UPDATE dntt_templates SET fields = $1 WHERE id = $2', [JSON.stringify(fields), o.template_id]);
      }
    } catch { /* giữ cách nhận diện đã lưu */ }
    out = await fillTemplate(t.file, t.sheet_name, fields, p, o);
  } else {
    out = await (await buildDnttWorkbook(p, o)).xlsx.writeBuffer();
  }
  return out;
}
async function rememberRequester(o, userId) {
  if (!o.remember || !userId) return;
  // ghi nhớ RIÊNG từng người (trước đây lưu chung cả hệ thống → người khác bị điền tên người trước)
  for (const [k, v] of [[`dntt_requester:${userId}`, o.requester], [`dntt_department:${userId}`, o.department]]) {
    await query('INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, v]);
  }
  clearSettingsCache();
}
function sendDntt(res, name, no, out) {
  const safe = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 40);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="DNCK-${safe(name)}-${safe(no)}.xlsx"`);
  res.end(Buffer.from(out));
}
const DNTT_OPTS = z.object({
    requester: z.string().trim().max(120),
    department: z.string().trim().max(120).optional().default(''),
    amount: money,
    basis: z.string().max(500).optional().default(''),
    content: z.string().trim().min(1).max(1000),
    deadline: optDate,
    attachments: z.record(z.string(), z.boolean()).optional(),
    remember: z.boolean().optional().default(false),
    template_id: z.coerce.number().int().optional().nullable(),
    template_file: z.string().optional().nullable(),        // file mẫu chọn trực tiếp từ máy (base64)
    template_file_name: z.string().max(255).optional().nullable(),
    template_sheet: z.string().max(100).optional().nullable(),
    save_template: z.boolean().optional().default(false),   // lưu làm mẫu của công ty
    beneficiary: z.string().trim().max(255).optional().nullable(),
    bank_account: z.string().trim().max(50).optional().nullable(),
    bank_name: z.string().trim().max(255).optional().nullable(),
    update_supplier: z.boolean().optional().default(false),
  }).passthrough();
/* ---------- ĐNTT gộp nhiều hóa đơn của cùng nhà cung cấp ----------
 * Cách 1 – "Từ hóa đơn": số tiền = tổng còn nợ các hóa đơn chọn, thông tin chuyển khoản = thông tin NCC đã lưu
 * (Cách 2 – "Từ phiếu ĐNTT của bên bán": xem /seller-request/*, lấy thông tin trên phiếu)
 */
async function loadBatch(user, ids) {
  const list = [];
  for (const id of [...new Set(ids)]) list.push(await loadPayable(user, id));
  if (!list.length) throw httpError(400, 'Chọn ít nhất 1 hóa đơn');
  const sup = new Set(list.map((x) => x.supplier_id));
  const com = new Set(list.map((x) => x.company_id));
  if (sup.size > 1) throw httpError(400, 'Các hóa đơn phải cùng một nhà cung cấp (mỗi NCC lập 1 ĐNTT)');
  if (com.size > 1) throw httpError(400, 'Các hóa đơn phải cùng một công ty mua');
  const open = list.filter((x) => ['unpaid', 'partial'].includes(x.status) && x.remaining > 0);
  if (!open.length) throw httpError(400, 'Các hóa đơn đã chọn đều đã trả đủ');
  open.sort((a, b) => String(a.due_date || a.invoice_date || '').localeCompare(String(b.due_date || b.invoice_date || '')) || a.id - b.id);
  const sp = (await query('SELECT name, bank_account, bank_name, tax_code FROM suppliers WHERE id=$1', [open[0].supplier_id])).rows[0] || {};
  return { list: open, skipped: list.length - open.length, supplier: sp };
}
const invLabel = (x) => x.invoice_no || x.doc_no || `#${x.id}`;
function batchBasis(list) {
  const nos = list.map(invLabel);
  const dates = [...new Set(list.map((x) => x.invoice_date).filter(Boolean))];
  return `Hóa đơn GTGT số ${nos.join(', ')}${dates.length === 1 ? ` ngày ${dates[0].split('-').reverse().join('/')}` : ''}`;
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ---------- Lập Giấy đề nghị chuyển khoản (ĐNTT mẫu 01A) ---------- */
  router.get('/:id(\\d+)/dntt-defaults', ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    const s = await getSettings();
    const inv = p.invoice_no
      ? `Hóa đơn GTGT số ${p.invoice_no}${p.invoice_series ? ` ký hiệu ${p.invoice_series}` : ''}${p.invoice_date ? ` ngày ${p.invoice_date.split('-').reverse().join('/')}` : ''}`
      : p.doc_no ? `Hóa đơn/Hợp đồng số ${p.doc_no}${p.invoice_date ? ` ngày ${p.invoice_date.split('-').reverse().join('/')}` : ''}` : '';
    res.json({
      requester: s[`dntt_requester:${req.user.id}`] || req.user.full_name, // mỗi người: tên + phòng ban của chính mình (hoặc đã ghi nhớ riêng)
      department: s[`dntt_department:${req.user.id}`] || req.user.department_name || '',
      amount: p.remaining,
      basis: inv,
      content: `${payText(p.description)}${p.invoice_no ? ` theo HĐ số ${p.invoice_no}` : ''}`,
      deadline: addDays(today(), 1), // mặc định: hạn chuyển tiền = ngày lập + 1
      attachments: { invoice: true, receipt: false, cert: false, acceptance: false, other: false },
      template_id: await templateFor(p.company_id),
    });
  }));
  router.post('/:id(\\d+)/dntt', canEdit, ah(async (req, res) => {
    const o = validate(DNTT_OPTS, req.body);
    const p = await loadPayable(req.user, req.params.id);
    if (!['unpaid', 'partial'].includes(p.status)) throw httpError(400, 'Khoản công nợ đã trả đủ hoặc đã hủy');
    if (o.amount > p.remaining) throw httpError(400, `Số tiền đề nghị vượt số còn nợ (${p.remaining.toLocaleString('vi-VN')} đ)`);
    p.payments = (await query('SELECT pay_date, amount FROM payable_payments WHERE payable_id=$1', [p.id])).rows;
    // Thông tin chuyển khoản: ưu tiên nội dung anh sửa/đọc từ tệp
    if (o.beneficiary) p.supplier_name = o.beneficiary;
    if (o.bank_account !== undefined && o.bank_account !== null) p.supplier_bank_account = o.bank_account.replace(/\s+/g, '');
    if (o.bank_name !== undefined && o.bank_name !== null) p.supplier_bank_name = o.bank_name;
    if (o.update_supplier && (o.bank_account || o.bank_name)) {
      await query(
        `UPDATE suppliers SET bank_account = COALESCE(NULLIF($1,''), bank_account), bank_name = COALESCE(NULLIF($2,''), bank_name) WHERE id = $3`,
        [p.supplier_bank_account || '', p.supplier_bank_name || '', p.supplier_id]
      );
    }
    const out = await renderDntt(req, p, o);
    await query(
      'INSERT INTO payment_requests(payable_id, form, amount, content, requester, created_by, template_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [p.id, '01A', o.amount, o.content, o.requester, req.user.id, o.template_id || null]
    );
    await rememberRequester(o, req.user.id);
    await logPayable(null, { kind: 'dntt', title: `${who(req)} lập ĐNTT: ${p.supplier_name} – HĐ ${p.invoice_no || p.doc_no || p.id}`, amount: o.amount, payable_id: p.id, supplier_id: p.supplier_id, company_id: p.company_id, user_id: req.user.id });
    sendDntt(res, p.supplier_name, p.invoice_no || p.id, out);
  }));
  router.post('/dntt-batch/groups', ah(async (req, res) => {
    const { ids } = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(500) }), req.body);
    const groups = new Map();
    let paid = 0;
    for (const id of [...new Set(ids)]) {
      const x = await loadPayable(req.user, id).catch(() => null);
      if (!x) continue;
      if (!['unpaid', 'partial'].includes(x.status) || x.remaining <= 0) { paid++; continue; }
      const k = `${x.supplier_id}:${x.company_id}`;
      if (!groups.has(k)) groups.set(k, { supplier_id: x.supplier_id, supplier_name: x.supplier_name, company_name: x.company_name, bank_account: x.supplier_bank_account, ids: [], invoices: [], total: 0 });
      const g = groups.get(k);
      g.ids.push(x.id); g.invoices.push(invLabel(x)); g.total += x.remaining;
    }
    res.json({ groups: [...groups.values()], paid });
  }));
  router.post('/dntt-batch/defaults', ah(async (req, res) => {
    const { ids } = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(200) }), req.body);
    const { list, skipped, supplier } = await loadBatch(req.user, ids);
    const s = await getSettings();
    const total = list.reduce((a, x) => a + x.remaining, 0);
    const desc = list.length === 1 ? list[0].description : `${list.length} hóa đơn`;
    res.json({
      requester: s[`dntt_requester:${req.user.id}`] || req.user.full_name, // mỗi người: tên + phòng ban của chính mình (hoặc đã ghi nhớ riêng)
      department: s[`dntt_department:${req.user.id}`] || req.user.department_name || '',
      amount: total,
      basis: batchBasis(list),
      content: `${payText(desc)} theo HĐ số ${list.map(invLabel).join(', ')}`.slice(0, 1000),
      deadline: addDays(today(), 1), // mặc định: ngày lập + 1
      attachments: { invoice: true, receipt: false, cert: false, acceptance: false, other: false },
      template_id: await templateFor(list[0].company_id),
      beneficiary: supplier.name || list[0].supplier_name,
      bank_account: supplier.bank_account || '',
      bank_name: supplier.bank_name || '',
      supplier_name: list[0].supplier_name,
      company_name: list[0].company_name,
      invoices: list.map((x) => ({ id: x.id, invoice_no: invLabel(x), invoice_date: x.invoice_date, due_date: x.due_date, amount: x.amount, remaining: x.remaining, description: x.description })),
      skipped,
      missing_bank: !supplier.bank_account,
    });
  }));
  router.post('/dntt-batch', canEdit, ah(async (req, res) => {
    const b = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(200) }).passthrough(), req.body);
    const { list, supplier } = await loadBatch(req.user, b.ids);
    const total = list.reduce((a, x) => a + x.remaining, 0);
    const o = validate(DNTT_OPTS, req.body);
    if (o.amount > total) throw httpError(400, `Số tiền đề nghị vượt tổng còn nợ (${total.toLocaleString('vi-VN')} đ)`);
    // gộp thành 1 "khoản" để điền mẫu
    const first = list[0];
    const allPays = (await query('SELECT pay_date, amount FROM payable_payments WHERE payable_id = ANY($1)', [list.map((x) => x.id)])).rows;
    const p = {
      ...first,
      amount: list.reduce((a, x) => a + Number(x.amount), 0),
      remaining: total,
      invoice_no: list.map(invLabel).join(', '),
      doc_no: null,
      invoice_date: list.map((x) => x.invoice_date).filter(Boolean).sort().pop() || first.invoice_date,
      payments: allPays,
      supplier_name: o.beneficiary || supplier.name || first.supplier_name,
      supplier_bank_account: (o.bank_account ?? supplier.bank_account ?? '').replace(/\s+/g, ''),
      supplier_bank_name: o.bank_name ?? supplier.bank_name ?? '',
    };
    if (!p.supplier_bank_account) throw httpError(400, 'Nhà cung cấp chưa có số tài khoản – nhập số tài khoản hoặc cập nhật ở mục Nhà cung cấp');
    if (o.update_supplier && (o.bank_account || o.bank_name)) {
      await query(`UPDATE suppliers SET bank_account = COALESCE(NULLIF($1,''), bank_account), bank_name = COALESCE(NULLIF($2,''), bank_name) WHERE id = $3`,
        [p.supplier_bank_account, p.supplier_bank_name || '', first.supplier_id]);
    }
    const out = await renderDntt(req, p, o);
    // ghi nhận ĐNTT vào từng hóa đơn (phân bổ số tiền theo thứ tự hạn thanh toán)
    let left = o.amount;
    for (const x of list) {
      if (left <= 0) break;
      const part = Math.min(left, x.remaining);
      left -= part;
      await query('INSERT INTO payment_requests(payable_id, form, amount, content, requester, created_by, template_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [x.id, '01A', part, o.content, o.requester, req.user.id, o.template_id || null]);
    }
    await rememberRequester(o, req.user.id);
    await logPayable(null, { kind: 'dntt', title: `${who(req)} lập ĐNTT gộp ${list.length} HĐ: ${p.supplier_name} – ${p.invoice_no}`, amount: o.amount, supplier_id: first.supplier_id, company_id: first.company_id, user_id: req.user.id });
    sendDntt(res, p.supplier_name, list.length > 1 ? `${list.length}HD` : invLabel(first), out);
  }));
};
