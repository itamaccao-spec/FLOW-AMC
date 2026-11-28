/** Thêm/sửa/huỷ/xoá khoản phải trả, đánh dấu đã trả, thanh toán từng đợt */
const {
  ah, canEdit, dateStr, httpError, loadPayable, logPayable, money, optDate, ownSupplier, query, tx,
  validate, who, z,
} = require('./_shared');

const payableSchema = z.object({
  company_id: z.coerce.number().int(),
  supplier_id: z.coerce.number().int(),
  department_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
  doc_no: z.string().trim().max(100).optional().nullable(),
  description: z.string().trim().min(1, 'không được để trống').max(1000),
  invoice_date: optDate,
  due_date: optDate,
  amount: money,
  note: z.string().max(5000).optional().nullable(),
  // Tùy chọn: số đã trả trước khi đưa vào hệ thống (nhập số dư đầu kỳ)
  opening_paid: z.coerce.number().int().min(0).optional().default(0),
});
/** Tính lại số đã trả và trạng thái */
async function recalc(client, id) {
  await client.query(
    `UPDATE payables p SET
        paid_amount = x.paid,
        status = CASE WHEN p.status = 'cancelled' THEN 'cancelled'
                      WHEN x.paid >= p.amount THEN 'paid'
                      WHEN x.paid > 0 THEN 'partial' ELSE 'unpaid' END,
        updated_at = NOW()
       FROM (SELECT COALESCE(SUM(amount), 0) AS paid FROM payable_payments WHERE payable_id = $1) x
      WHERE p.id = $1`,
    [id]
  );
}
/* ---------- Đánh dấu nhanh Đã trả / Chưa trả (ô tick trong danh sách) ---------- */
const QUICK_NOTE = 'Đánh dấu đã trả (nhanh)';

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.post('/', canEdit, ah(async (req, res) => {
    const b = validate(payableSchema, req.body);
    if (b.opening_paid > b.amount) throw httpError(400, 'Số đã trả trước không được lớn hơn số phải trả');
    if (b.invoice_date && b.due_date && b.due_date < b.invoice_date) throw httpError(400, 'Hạn thanh toán phải sau ngày phát sinh');
    await ownSupplier(req.user, b.supplier_id); // chỉ chọn NCC của chính mình
    const id = await tx(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO payables(company_id, supplier_id, department_id, doc_no, description, invoice_date, due_date, amount, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [b.company_id, b.supplier_id, b.department_id, b.doc_no || null, b.description, b.invoice_date, b.due_date, b.amount, b.note || null, req.user.id]
      );
      if (b.opening_paid > 0) {
        await c.query(
          `INSERT INTO payable_payments(payable_id, pay_date, amount, method, note, created_by)
           VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, 'other', 'Số đã trả trước khi nhập hệ thống', $4)`,
          [rows[0].id, b.invoice_date, b.opening_paid, req.user.id]
        );
      }
      await recalc(c, rows[0].id);
      return rows[0].id;
    });
    await logPayable(null, { kind: 'invoice_new', title: `${who(req)} thêm khoản nợ: ${b.description}${b.doc_no ? ` (${b.doc_no})` : ''}`, amount: b.amount, source: 'manual', payable_id: id, supplier_id: b.supplier_id, company_id: b.company_id, user_id: req.user.id });
    res.status(201).json({ id });
  }));
  router.put('/:id(\\d+)', canEdit, ah(async (req, res) => {
    const b = validate(payableSchema.omit({ opening_paid: true }), req.body);
    const p = await loadPayable(req.user, req.params.id);
    if (b.supplier_id !== p.supplier_id) await ownSupplier(req.user, b.supplier_id);
    if (b.amount < p.paid_amount) throw httpError(400, `Số phải trả không được nhỏ hơn số đã trả (${p.paid_amount.toLocaleString('vi-VN')} đ)`);
    if (b.invoice_date && b.due_date && b.due_date < b.invoice_date) throw httpError(400, 'Hạn thanh toán phải sau ngày phát sinh');
    await tx(async (c) => {
      await c.query(
        `UPDATE payables SET company_id=$1, supplier_id=$2, department_id=$3, doc_no=$4, description=$5, invoice_date=$6,
                due_date=$7, amount=$8, note=$9, updated_at=NOW() WHERE id=$10`,
        [b.company_id, b.supplier_id, b.department_id, b.doc_no || null, b.description, b.invoice_date, b.due_date, b.amount, b.note || null, p.id]
      );
      await recalc(c, p.id);
    });
    res.json({ ok: true });
  }));
  router.post('/:id(\\d+)/cancel', canEdit, ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    const restore = req.body?.restore === true;
    if (!restore && p.status === 'paid') throw httpError(400, 'Khoản đã trả đủ, không thể hủy');
    await tx(async (c) => {
      await c.query(`UPDATE payables SET status=$1, updated_at=NOW() WHERE id=$2`, [restore ? 'unpaid' : 'cancelled', p.id]);
      if (restore) await recalc(c, p.id);
    });
    res.json({ ok: true });
  }));
  router.delete('/:id(\\d+)', canEdit, ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    if (p.paid_amount > 0) throw httpError(400, 'Khoản đã có thanh toán – hãy xóa các đợt thanh toán trước hoặc dùng "Hủy"');
    await query('DELETE FROM payables WHERE id=$1', [p.id]);
    await logPayable(null, { kind: 'delete', title: `${who(req)} xóa khoản nợ ${p.invoice_no || p.doc_no || ''} – ${p.supplier_name}`, amount: p.amount, supplier_id: p.supplier_id, company_id: p.company_id, user_id: req.user.id });
    res.json({ ok: true });
  }));
  router.post('/:id(\\d+)/mark-paid', canEdit, ah(async (req, res) => {
    const { pay_date } = validate(z.object({ pay_date: optDate }), req.body || {});
    const p = await loadPayable(req.user, req.params.id);
    if (p.status === 'cancelled') throw httpError(400, 'Khoản công nợ đã hủy');
    if (p.status === 'paid') return res.json({ ok: true });
    await tx(async (c) => {
      await c.query(
        `INSERT INTO payable_payments(payable_id, pay_date, amount, method, note, created_by) VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, 'other', $4, $5)`,
        [p.id, pay_date, p.remaining, QUICK_NOTE, req.user.id]
      );
      await recalc(c, p.id);
    });
    await logPayable(null, { kind: 'paid', title: `${who(req)} tick ĐÃ TRẢ: HĐ ${p.invoice_no || p.doc_no || p.id} – ${p.supplier_name}`, amount: p.remaining, payable_id: p.id, supplier_id: p.supplier_id, company_id: p.company_id, user_id: req.user.id });
    res.json({ ok: true });
  }));
  router.post('/:id(\\d+)/mark-unpaid', canEdit, ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    const n = await tx(async (c) => {
      const r = await c.query('DELETE FROM payable_payments WHERE payable_id=$1 AND note=$2', [p.id, QUICK_NOTE]);
      await recalc(c, p.id);
      return r.rowCount;
    });
    if (!n) throw httpError(400, 'Khoản này được ghi thanh toán chi tiết – hãy xóa đợt thanh toán trong trang chi tiết');
    await logPayable(null, { kind: 'unpaid', title: `${who(req)} bỏ tick đã trả: HĐ ${p.invoice_no || p.doc_no || p.id} – ${p.supplier_name}`, amount: p.amount, payable_id: p.id, supplier_id: p.supplier_id, company_id: p.company_id, user_id: req.user.id });
    res.json({ ok: true });
  }));
  /* ---------- Thanh toán từng đợt ---------- */
  router.post('/:id(\\d+)/payments', canEdit, ah(async (req, res) => {
    const b = validate(z.object({
      pay_date: dateStr,
      amount: money,
      method: z.enum(['bank', 'cash', 'offset', 'other']).default('bank'),
      reference: z.string().trim().max(100).optional().nullable(),
      note: z.string().max(2000).optional().nullable(),
    }), req.body);
    const p = await loadPayable(req.user, req.params.id);
    if (p.status === 'cancelled') throw httpError(400, 'Khoản công nợ đã hủy');
    if (b.amount > p.remaining) throw httpError(400, `Số tiền vượt quá số còn nợ (${p.remaining.toLocaleString('vi-VN')} đ)`);
    await tx(async (c) => {
      await c.query(
        `INSERT INTO payable_payments(payable_id, pay_date, amount, method, reference, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [p.id, b.pay_date, b.amount, b.method, b.reference || null, b.note || null, req.user.id]
      );
      await recalc(c, p.id);
    });
    await logPayable(null, { kind: 'payment', title: `${who(req)} ghi thanh toán HĐ ${p.invoice_no || p.doc_no || p.id} – ${p.supplier_name}`, amount: b.amount, payable_id: p.id, supplier_id: p.supplier_id, company_id: p.company_id, user_id: req.user.id });
    res.status(201).json({ ok: true });
  }));
  router.delete('/payments/:pid(\\d+)', canEdit, ah(async (req, res) => {
    const { rows } = await query('SELECT payable_id FROM payable_payments WHERE id=$1', [req.params.pid]);
    if (!rows[0]) throw httpError(404, 'Không tìm thấy đợt thanh toán');
    await tx(async (c) => {
      await c.query('DELETE FROM payable_payments WHERE id=$1', [req.params.pid]);
      await recalc(c, rows[0].payable_id);
    });
    res.json({ ok: true });
  }));
};
