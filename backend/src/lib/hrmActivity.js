/** Nhật ký hoạt động phân hệ Nhân sự (giống "Dữ liệu hoạt động" của Base HRM): ghi mọi thao tác thêm / sửa / xóa thành công */
const { query } = require('../db');
const AREAS = [
  [/^\/employees\/\d+\/account/, 'Tài khoản nhân sự'], [/^\/employees/, 'Hồ sơ nhân sự'], [/^\/contracts|^\/contract-gen/, 'Hợp đồng'],
  [/^\/leave/, 'Nghỉ phép'], [/^\/attendance|^\/timesheet-codes/, 'Chấm công'], [/^\/payroll/, 'Bảng lương'], [/^\/catalog/, 'Cài đặt danh mục'],
  [/^\/roles/, 'Nhóm quyền'], [/^\/records|^\/m\//, 'Phân hệ nhân sự'], [/^\/rewards/, 'Khen thưởng / kỷ luật'], [/^\/field-config/, 'Trường dữ liệu'],
];
const VERB = { POST: 'Thêm / thực hiện', PUT: 'Cập nhật', PATCH: 'Cập nhật', DELETE: 'Xóa' };
function hrmActivity(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user) return;
    const p = req.path.split('?')[0];
    if (/preview|\/fill$|\/scan|\/parse/.test(p) || req.body?.mode === 'preview') return; // thao tác xem trước, không đổi dữ liệu
    const area = (AREAS.find(([re]) => re.test(p)) || [null, 'Nhân sự'])[1];
    const m = p.match(/^\/(?:employees|timesheet-codes)\/(\d+)/) || p.match(/^\/payroll\/periods\/\d+\/items\/(\d+)/);
    const who = req.body?.full_name || req.body?.name || req.body?.title || '';
    const summary = `${VERB[req.method]} – ${area}${who ? `: ${String(who).slice(0, 120)}` : ''}`;
    query('INSERT INTO hrm_activity(user_id, method, path, area, target_user, summary, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [req.user.id, req.method, ('/hrm' + p).slice(0, 500), area, m ? Number(m[1]) : null, summary.slice(0, 500), String(req.ip || '').replace(/^::ffff:/, '').slice(0, 60)]).catch(() => {});
  });
  next();
}
module.exports = { hrmActivity };
