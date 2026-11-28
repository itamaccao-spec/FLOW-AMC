/** Hỏi AI về công nợ */
const {
  ah, query, scope, validate, z,
} = require('./_shared');

/* ======================= HỎI AI VỀ CÔNG NỢ ======================= */
const askSchema = z.object({ question: z.string().trim().min(2).max(1000), history: z.array(z.object({ role: z.string(), text: z.string().max(5000) })).max(12).optional().default([]) });
async function payablesContext(user) {
  const params = [];
  const sc = scope(user, params);
  const vnd = (n) => Math.round(Number(n || 0)).toLocaleString('vi-VN');
  const d = (x) => (x ? String(x).slice(0, 10) : '');
  const open = (await query(`SELECT s.name AS ncc, c.name AS cty, p.invoice_no, p.invoice_date, p.due_date, p.amount, p.paid_amount, (p.amount - p.paid_amount) AS con,
      CASE WHEN p.due_date < CURRENT_DATE THEN CURRENT_DATE - p.due_date END AS qh, p.description
    FROM payables p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN companies c ON c.id = p.company_id
    WHERE ${sc} AND p.status IN ('unpaid','partial') ORDER BY p.due_date NULLS LAST LIMIT 700`, params)).rows;
  const paid = (await query(`SELECT pm.pay_date, s.name AS ncc, c.name AS cty, pm.amount FROM payable_payments pm JOIN payables p ON p.id = pm.payable_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN companies c ON c.id = p.company_id
    WHERE ${sc} AND pm.pay_date >= CURRENT_DATE - 90 ORDER BY pm.pay_date DESC LIMIT 300`, params)).rows;
  const tot = open.reduce((t, x) => { t.con += +x.con; if (x.qh > 0) t.qh += +x.con; return t; }, { con: 0, qh: 0 });
  return [
    `Tổng còn phải trả: ${vnd(tot.con)} đ, trong đó quá hạn ${vnd(tot.qh)} đ; ${open.length} khoản chưa trả xong${open.length >= 700 ? ' (đã cắt bớt, chỉ 700 khoản gần hạn nhất)' : ''}.`,
    '', 'CÁC KHOẢN CÔNG NỢ CHƯA TRẢ (NCC | công ty mua | số HĐ | ngày HĐ | hạn trả | tổng tiền | đã trả | còn nợ | số ngày quá hạn | nội dung):',
    ...open.map((x) => [x.ncc, x.cty, x.invoice_no || '', d(x.invoice_date), d(x.due_date), vnd(x.amount), vnd(x.paid_amount), vnd(x.con), x.qh > 0 ? x.qh : '', (x.description || '').slice(0, 80)].join(' | ')),
    '', 'ĐÃ THANH TOÁN 90 NGÀY GẦN ĐÂY (ngày | NCC | công ty | số tiền):',
    ...paid.map((x) => [d(x.pay_date), x.ncc, x.cty, vnd(x.amount)].join(' | ')),
  ].join('\n');
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.post('/ai-ask', ah(async (req, res) => {
    const b = validate(askSchema, req.body);
    const r = await require('../../lib/aiAsk').ask({ question: b.question, history: b.history, title: 'Công nợ phải trả', context: await payablesContext(req.user), userId: req.user.id, purpose: 'payables-ask' });
    res.json(r);
  }));
};
