/** Phiếu lương trong hồ sơ nhân sự */
const {
  ah, can, httpError, inScope, query,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ===================== PHIẾU LƯƠNG TRONG HỒ SƠ ===================== */
  router.get('/employees/:id(\\d+)/payslips', ah(async (req, res) => {
    const uid = Number(req.params.id);
    if (uid !== req.user.id) {
      const ok = req.user.role === 'admin' || (req.user.app_admin || []).includes('hrm') || can(req.user, 'payroll', 'view');
      const { rows: [t] } = await query('SELECT id, company_id, department_id FROM users WHERE id = $1', [uid]);
      if (!ok || !t || !(req.user.role === 'admin' || (req.user.app_admin || []).includes('hrm') || inScope(req.user, can(req.user, 'payroll', 'view'), t))) throw httpError(403, 'Bạn không có quyền xem lương của người này');
    }
    const { rows } = await query(`SELECT pp.id, pp.month, pp.title, pp.status, i.calc, i.manual FROM payroll_items i JOIN payroll_periods pp ON pp.id = i.period_id
       WHERE i.user_id = $1 ${uid === req.user.id ? `AND pp.status = 'locked'` : ''} ORDER BY pp.month DESC LIMIT 36`, [uid]);
    res.json(rows);
  }));
};
