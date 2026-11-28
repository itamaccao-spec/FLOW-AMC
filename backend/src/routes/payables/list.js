/** Danh sách khoản phải trả, xuất Excel, chi tiết */
const {
  LIST_SQL, addDays, ah, canPerm, loadPayable, query, scope, today,
} = require('./_shared');

const ExcelJS = require('exceljs');
/* ======================= KHOẢN PHẢI TRẢ ======================= */
function listFilter(req) {
  const params = [];
  const where = [scope(req.user, params)];
  const f = req.query;
  const add = (cond, val) => { params.push(val); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.status === 'open') where.push(`p.status IN ('unpaid','partial')`);
  else if (f.status) add('p.status = ?', f.status);
  if (f.company_id) add('p.company_id = ?', f.company_id);
  if (f.supplier_id) add('p.supplier_id = ?', f.supplier_id);
  if (f.overdue === '1') { add('p.due_date < ?::date', today()); where.push(`p.status IN ('unpaid','partial')`); }
  if (f.due_within) { add('p.due_date <= ?::date', addDays(today(), parseInt(f.due_within, 10) || 7)); where.push(`p.status IN ('unpaid','partial')`); }
  if (f.from) add('p.invoice_date >= ?::date', f.from);
  if (f.to) add('p.invoice_date <= ?::date', f.to);
  if (f.q) add('(p.description ILIKE ? OR p.doc_no ILIKE ? OR s.name ILIKE ?)', `%${f.q}%`);
  return { params, where };
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/', ah(async (req, res) => {
    const { params, where } = listFilter(req);
    const { rows } = await query(
      `${LIST_SQL(where.join(' AND '))}
       ORDER BY CASE p.status WHEN 'unpaid' THEN 0 WHEN 'partial' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END,
                p.due_date NULLS LAST, p.id DESC
       LIMIT 1000`,
      params
    );
    const sum = rows.reduce((a, r) => ({
      amount: a.amount + (r.status === 'cancelled' ? 0 : r.amount),
      paid: a.paid + (r.status === 'cancelled' ? 0 : r.paid_amount),
      remaining: a.remaining + (['unpaid', 'partial'].includes(r.status) ? r.remaining : 0),
    }), { amount: 0, paid: 0, remaining: 0 });
    res.json({ items: rows, sum });
  }));
  router.get('/export', ah(async (req, res) => {
    const { params, where } = listFilter(req);
    const { rows } = await query(`${LIST_SQL(where.join(' AND '))} ORDER BY s.name, p.due_date NULLS LAST`, params);
    const STATUS = { unpaid: 'Chưa trả', partial: 'Trả một phần', paid: 'Đã trả đủ', cancelled: 'Đã hủy' };
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Công nợ phải trả');
    ws.columns = [
      { header: 'STT', width: 6 }, { header: 'Nhà cung cấp', width: 32 }, { header: 'Công ty', width: 28 },
      { header: 'Số HĐ/HĐơn', width: 16 }, { header: 'Nội dung', width: 40 }, { header: 'Ngày phát sinh', width: 14 },
      { header: 'Hạn thanh toán', width: 14 }, { header: 'Phải trả', width: 16 }, { header: 'Đã trả', width: 16 },
      { header: 'Còn nợ', width: 16 }, { header: 'Quá hạn (ngày)', width: 12 }, { header: 'Trạng thái', width: 14 },
    ];
    ws.getRow(1).eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
    });
    const d = (s) => (s ? new Date(s + 'T00:00:00Z') : null);
    rows.forEach((r, i) => ws.addRow([
      i + 1, r.supplier_name, r.company_name, r.doc_no, r.description, d(r.invoice_date), d(r.due_date),
      r.amount, r.paid_amount, ['unpaid', 'partial'].includes(r.status) ? r.remaining : 0,
      r.is_overdue ? r.days_overdue : null, STATUS[r.status],
    ]));
    const last = rows.length + 1;
    const total = ws.addRow(['', 'TỔNG CỘNG', '', '', '', '', '', { formula: `SUM(H2:H${last})` }, { formula: `SUM(I2:I${last})` }, { formula: `SUM(J2:J${last})` }]);
    total.font = { bold: true };
    ['H', 'I', 'J'].forEach((col) => { ws.getColumn(col).numFmt = '#,##0'; });
    ['F', 'G'].forEach((col) => { ws.getColumn(col).numFmt = 'dd/mm/yyyy'; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="cong-no-phai-tra-${today()}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }));
  router.get('/:id(\\d+)', ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    const payments = (await query(
      `SELECT pm.*, u.full_name AS created_by_name FROM payable_payments pm
         LEFT JOIN users u ON u.id = pm.created_by
        WHERE pm.payable_id = $1 ORDER BY pm.pay_date, pm.id`,
      [p.id]
    )).rows;
    const requests = (await query(
      `SELECT pr.*, u.full_name AS created_by_name FROM payment_requests pr
         LEFT JOIN users u ON u.id = pr.created_by WHERE pr.payable_id = $1 ORDER BY pr.created_at DESC`,
      [p.id]
    )).rows;
    const attachments = (await query(
      'SELECT id, file_name, mime, size, created_at FROM payable_attachments WHERE payable_id=$1 ORDER BY id', [p.id]
    )).rows;
    res.json({ ...p, payments, requests, attachments, can_edit: req.user.role === 'admin' || !!canPerm(req.user, 'payables', 'edit') });
  }));
};
