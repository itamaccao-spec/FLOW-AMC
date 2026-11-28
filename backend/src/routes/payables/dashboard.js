/** Tổng quan công nợ */
const {
  addDays, ah, query, scope, today,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ======================= TỔNG QUAN ======================= */
  router.get('/dashboard', ah(async (req, res) => {
    const params = [];
    const where = [scope(req.user, params), `p.status IN ('unpaid','partial')`];
    if (req.query.company_id) { params.push(req.query.company_id); where.push(`p.company_id = $${params.length}`); }
    const W = where.join(' AND ');
    const t = today();
    // Ngày do server tự tính (định dạng YYYY-MM-DD cố định) nên chèn trực tiếp an toàn
    const [iT, i7, i30] = [t, addDays(t, 7), addDays(t, 30)].map((d) => `'${d}'::date`);

    const totals = (await query(
      `SELECT COUNT(*) AS open_count,
              COALESCE(SUM(p.amount - p.paid_amount), 0) AS remaining,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date < ${iT}), 0) AS overdue,
              COUNT(*) FILTER (WHERE p.due_date < ${iT}) AS overdue_count,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date BETWEEN ${iT} AND ${i7}), 0) AS due_7,
              COUNT(*) FILTER (WHERE p.due_date BETWEEN ${iT} AND ${i7}) AS due_7_count,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date BETWEEN ${iT} AND ${i30}), 0) AS due_30,
              -- Tuổi nợ (tính theo số ngày quá hạn)
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date IS NULL OR p.due_date >= ${iT}), 0) AS age_current,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE ${iT} - p.due_date BETWEEN 1 AND 30), 0) AS age_1_30,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE ${iT} - p.due_date BETWEEN 31 AND 60), 0) AS age_31_60,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE ${iT} - p.due_date BETWEEN 61 AND 90), 0) AS age_61_90,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE ${iT} - p.due_date > 90), 0) AS age_90
         FROM payables p WHERE ${W}`,
      params
    )).rows[0];

    const bySupplier = (await query(
      `SELECT s.id, s.name, s.code, COUNT(*) AS count,
              SUM(p.amount - p.paid_amount) AS remaining,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date < ${iT}), 0) AS overdue
         FROM payables p JOIN suppliers s ON s.id = p.supplier_id
        WHERE ${W}
        GROUP BY s.id ORDER BY remaining DESC LIMIT 10`,
      params
    )).rows;

    const byCompany = (await query(
      `SELECT c.id, c.name, COUNT(*) AS count,
              SUM(p.amount - p.paid_amount) AS remaining,
              COALESCE(SUM(p.amount - p.paid_amount) FILTER (WHERE p.due_date < ${iT}), 0) AS overdue
         FROM payables p JOIN companies c ON c.id = p.company_id
        WHERE ${W}
        GROUP BY c.id ORDER BY remaining DESC`,
      params
    )).rows;

    const upcoming = (await query(
      `SELECT p.id, p.doc_no, p.description, p.due_date, p.amount, p.paid_amount, (p.amount - p.paid_amount) AS remaining,
              s.name AS supplier_name, c.name AS company_name, (${iT} - p.due_date) AS days_overdue
         FROM payables p JOIN suppliers s ON s.id = p.supplier_id JOIN companies c ON c.id = p.company_id
        WHERE ${W} AND p.due_date <= ${i30}
        ORDER BY p.due_date LIMIT 20`,
      params
    )).rows;

    // Số tiền đã thanh toán 6 tháng gần nhất
    const pp = [];
    const ppWhere = [scope(req.user, pp)];
    if (req.query.company_id) { pp.push(req.query.company_id); ppWhere.push(`p.company_id = $${pp.length}`); }
    const monthly = (await query(
      `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(SUM(pm.amount), 0) AS paid
         FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '5 months', date_trunc('month', CURRENT_DATE), interval '1 month') m
         LEFT JOIN payable_payments pm ON date_trunc('month', pm.pay_date) = m
          AND pm.payable_id IN (SELECT p.id FROM payables p WHERE ${ppWhere.join(' AND ')} AND p.status <> 'cancelled')
        GROUP BY m ORDER BY m`,
      pp
    )).rows;

    res.json({ date: t, totals, bySupplier, byCompany, upcoming, monthly });
  }));
};
