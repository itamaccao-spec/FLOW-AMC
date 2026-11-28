/** Nhà cung cấp: danh sách, thêm/sửa/xoá */
const {
  ah, canEdit, httpError, logPayable, ownSupplier, query, scope, supScope, tx, uniqueSupplierCode,
  validate, who, z,
} = require('./_shared');

const supplierSchema = z.object({
  code: z.string().trim().max(100).optional().nullable(),
  name: z.string().trim().min(1).max(255),
  tax_code: z.string().trim().max(30).optional().nullable(),
  contact_name: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().max(255).optional().nullable(),
  address: z.string().trim().max(500).optional().nullable(),
  bank_account: z.string().trim().max(50).optional().nullable(),
  bank_name: z.string().trim().max(255).optional().nullable(),
  note: z.string().max(5000).optional().nullable(),
  payment_terms_days: z.coerce.number().int().min(0).max(365).optional().nullable().or(z.literal('')).transform((v) => (v === '' ? null : v)),
  is_active: z.boolean().optional().default(true),
});
const SUP_COLS = ['code', 'name', 'tax_code', 'contact_name', 'phone', 'email', 'address', 'bank_account', 'bank_name', 'note', 'payment_terms_days', 'is_active'];

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ======================= NHÀ CUNG CẤP ======================= */
  router.get('/suppliers', ah(async (req, res) => {
    const params = [];
    const pScope = scope(req.user, params);
    const where = [supScope(req.user, params)];
    if (req.query.active !== 'all') where.push('s.is_active');
    if (req.query.q) {
      params.push(`%${req.query.q}%`);
      where.push(`(s.name ILIKE $${params.length} OR s.code ILIKE $${params.length} OR s.tax_code ILIKE $${params.length})`);
    }
    const { rows } = await query(
      `SELECT s.*,
              COALESCE(x.remaining, 0) AS remaining, COALESCE(x.overdue, 0) AS overdue, COALESCE(x.open_count, 0) AS open_count
         FROM suppliers s
         LEFT JOIN (
           SELECT p.supplier_id,
                  SUM(p.amount - p.paid_amount) AS remaining,
                  SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date < CURRENT_DATE) AS overdue,
                  COUNT(*) AS open_count
             FROM payables p
            WHERE p.status IN ('unpaid','partial') AND ${pScope}
            GROUP BY p.supplier_id
         ) x ON x.supplier_id = s.id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY COALESCE(x.remaining, 0) DESC, s.name`,
      params
    );
    res.json(rows);
  }));
  router.post('/suppliers', canEdit, ah(async (req, res) => {
    const b = validate(supplierSchema, req.body);
    if (!b.code) b.code = await uniqueSupplierCode(query, b.name, null, req.user.id);
    if ((await query('SELECT 1 FROM suppliers WHERE lower(code) = lower($1) AND owner_id = $2', [b.code, req.user.id])).rowCount) throw httpError(400, `Mã NCC "${b.code}" đã có`);
    const { rows } = await query(
      `INSERT INTO suppliers(${SUP_COLS.join(',')}, owner_id, created_by) VALUES (${SUP_COLS.map((_, i) => `$${i + 1}`).join(',')}, $${SUP_COLS.length + 1}, $${SUP_COLS.length + 1}) RETURNING *`,
      [...SUP_COLS.map((c) => b[c] ?? null), req.user.id]
    );
    await logPayable(null, { kind: 'supplier_new', title: `${who(req)} thêm NCC: ${rows[0].name}`, source: 'manual', supplier_id: rows[0].id, user_id: req.user.id });
    res.status(201).json(rows[0]);
  }));
  router.put('/suppliers/:id(\\d+)', canEdit, ah(async (req, res) => {
    const b = validate(supplierSchema, req.body);
    const cur = await ownSupplier(req.user, req.params.id);
    if (!b.code) b.code = await uniqueSupplierCode(query, b.name, Number(req.params.id), cur.owner_id);
    const { rows } = await query(
      `UPDATE suppliers SET ${SUP_COLS.map((c, i) => `${c}=$${i + 1}`).join(',')} WHERE id=$${SUP_COLS.length + 1} RETURNING *`,
      [...SUP_COLS.map((c) => b[c] ?? null), req.params.id]
    );
    if (!rows[0]) throw httpError(404, 'Không tìm thấy nhà cung cấp');
    await logPayable(null, { kind: 'supplier_update', title: `${who(req)} sửa NCC: ${rows[0].name}`, supplier_id: rows[0].id, user_id: req.user.id, detail: { bank_account: rows[0].bank_account, bank_name: rows[0].bank_name } });
    res.json(rows[0]);
  }));
  router.delete('/suppliers/:id(\\d+)', canEdit, ah(async (req, res) => {
    const sname = (await ownSupplier(req.user, req.params.id)).name;
    const n = (await query('SELECT COUNT(*) AS n FROM payables WHERE supplier_id=$1', [req.params.id])).rows[0].n;
    if (n > 0 && req.query.force !== '1') {
      throw Object.assign(httpError(409, `Nhà cung cấp đang có ${n} khoản công nợ`), { extra: { payable_count: n } });
    }
    await tx(async (c) => {
      if (n > 0) await c.query('DELETE FROM payables WHERE supplier_id=$1', [req.params.id]); // xóa kèm thanh toán, chứng từ, ĐNTT
      await c.query('DELETE FROM suppliers WHERE id=$1', [req.params.id]);
    });
    await logPayable(null, { kind: 'supplier_delete', title: `${who(req)} xóa NCC: ${sname}${n ? ` (kèm ${n} khoản công nợ)` : ''}`, user_id: req.user.id });
    res.json({ ok: true, deleted_payables: n });
  }));
};
