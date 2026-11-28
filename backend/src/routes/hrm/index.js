/**
 * Quản lý nhân sự (HRM) – tham khảo Base HRM:
 *  - Hồ sơ nhân sự + tạo tài khoản đăng nhập
 *  - Hợp đồng lao động (kèm file scan), khen thưởng / kỷ luật
 *  - Nghỉ phép (đơn từ, duyệt, quỹ phép năm)
 *  - Chấm công theo tháng (nhập tay / import Excel / tự đồng bộ ngày nghỉ phép)
 *  - Nhóm quyền tùy chỉnh (ma trận quyền theo chức năng + phạm vi)
 *  - Dashboard nhân sự
 */
const {
  CODES, monthDays, requireAuth, timesheet, upsertCells,
} = require('./_shared');
const router = require('express').Router();
router.use(requireAuth);
router.use(require('../../lib/auth').requireApp('hrm'));

// Các nhóm chức năng (giữ đúng thứ tự đăng ký route như bản gốc)
require('./meta')(router);
require('./timesheetCodes')(router);
require('./payslips')(router);
require('./employeeList')(router);
require('./fieldConfig')(router);
require('./fastwork')(router);
require('./employees')(router);
require('./scan')(router);
require('./employeeDelete')(router);
require('./contracts')(router);
require('./rewards')(router);
require('./leave')(router);
require('./attendance')(router);
require('./dashboard')(router);
require('./roles')(router);

module.exports = router;
router.helpers = { upsertCells, timesheet, CODES, monthDays };
