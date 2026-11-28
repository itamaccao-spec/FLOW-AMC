/**
 * Công nợ phải trả nhà cung cấp
 *  - Quản trị (admin): nhập / sửa nhà cung cấp, khoản nợ, ghi nhận thanh toán nhiều đợt
 *  - Ban TGĐ tập đoàn: xem toàn bộ
 *  - Giám đốc công ty: xem công nợ của công ty mình
 */
const {
  canPerm, requireAuth,
} = require('./_shared');
const router = require('express').Router();
router.use(requireAuth);
/** Admin, Ban TGĐ, GĐ công ty, hoặc người được gán nhóm quyền "Công nợ" */
router.use(require('../../lib/auth').requireApp('payables'));
router.use((req, res, next) => { req.user._payAll = req.user.role === 'admin' && req.get('X-Pay-All') === '1'; next(); });
router.use((req, res, next) => {
  if (canPerm(req.user, 'payables', 'view')) return next();
  return res.status(403).json({ error: 'Bạn không có quyền xem công nợ' });
});

// Các nhóm chức năng (giữ đúng thứ tự đăng ký route như bản gốc)
require('./suppliers')(router);
require('./importInvoices')(router);
require('./logReports')(router);
require('./mailSync')(router);
require('./dnttTemplates')(router);
require('./documents')(router);
require('./aiAsk')(router);
require('./dashboard')(router);
require('./list')(router);
require('./dntt')(router);
require('./crud')(router);

module.exports = router;

