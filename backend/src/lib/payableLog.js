/** Ghi nhật ký công nợ (không làm hỏng thao tác chính nếu ghi lỗi) */
const { query } = require('../db');
async function logPayable(q, e) {
  const run = q || query;
  try {
    await run(
      `INSERT INTO payable_log(kind, title, amount, source, payable_id, supplier_id, company_id, detail, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [e.kind, String(e.title).slice(0, 1000), e.amount ?? null, e.source || null, e.payable_id || null, e.supplier_id || null, e.company_id || null,
        e.detail ? JSON.stringify(e.detail) : null, e.user_id || null]
    );
  } catch (err) { console.error('[payable_log]', err.message); }
}
module.exports = { logPayable };
