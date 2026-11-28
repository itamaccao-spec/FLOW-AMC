/** Nhật ký hoạt động, danh sách và xuất Excel hồ sơ nhân sự */
const {
  EMP_FROM, EMP_TYPE, ExcelJS, ROLE_LABEL, STATUS, ah, can, empWhere, fmt, httpError, inScope, need,
  query, today,
} = require('./_shared');

const EMP_LIST = `u.id, u.employee_code, u.username, u.full_name, u.email, u.phone, u.position, u.role, u.company_id, u.department_id, u.is_active,
  c.name AS company_name, c.code AS company_code, d.name AS department_name,
  p.gender, p.birth_date, p.hire_date, p.employment_type, p.work_status, p.id_number, p.id_issue_date, p.id_issue_place, p.probation_end, p.resign_date, p.job_level,
  p.official_date, p.office, p.work_schedule, p.salary_policy, p.specialty, p.work_location, p.personal_tax_code, p.social_insurance_no, p.health_insurance_no,
  p.personal_email, p.current_address, p.permanent_address, p.emergency_name, p.emergency_phone, p.bank_account, p.bank_name, p.education_level, p.major,
  p.employee_type, p.timesheet_code, p.salary_zone, p.dependents, p.nationality, p.ethnicity,
  m.full_name AS direct_manager_name,
  ac.contract_end, ac.contract_type, ac.contract_code, ac.contract_no, ac.salary_total, ac.base_salary, ac.insurance_salary, ac.allowance, ac.sign_status`;

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ===================== DỮ LIỆU HOẠT ĐỘNG ===================== */
  router.get('/activity', ah(async (req, res) => {
    if (req.user.role !== 'admin' && !(req.user.app_admin || []).includes('hrm')) throw httpError(403, 'Chỉ quản trị nhân sự xem được nhật ký hoạt động');
    const params = []; const where = ['TRUE'];
    const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
    if (req.query.area) add('a.area = ?', req.query.area);
    if (req.query.user_id) add('a.user_id = ?', req.query.user_id);
    if (req.query.from) add('a.created_at >= ?::date', req.query.from);
    if (req.query.to) add(`a.created_at < ?::date + INTERVAL '1 day'`, req.query.to);
    if (req.query.q) add('(a.summary ILIKE ? OR u.full_name ILIKE ? OR t.full_name ILIKE ?)', `%${req.query.q}%`);
    const lim = Math.min(Number(req.query.limit) || 200, 1000);
    const { rows } = await query(`SELECT a.id, a.method, a.path, a.area, a.summary, a.ip, a.created_at, u.full_name AS user_name, t.full_name AS target_name, a.target_user
       FROM hrm_activity a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN users t ON t.id = a.target_user
       WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ${lim}`, params);
    const areas = (await query('SELECT DISTINCT area FROM hrm_activity WHERE area IS NOT NULL ORDER BY area')).rows.map((r) => r.area);
    res.json({ rows, areas });
  }));
  router.get('/employees', need('hrm_profile', 'view'), ah(async (req, res) => {
    const { params, where } = empWhere(req, can(req.user, 'hrm_profile', 'view'));
    const { rows } = await query(`SELECT ${EMP_LIST} ${EMP_FROM} WHERE ${where}
       ORDER BY c.sort_order NULLS FIRST, c.name, d.sort_order NULLS FIRST, d.name, u.full_name LIMIT 5000`, params);
    const ksc = can(req.user, 'hrm_contract', 'view');
    res.json(rows.map((r) => {
      const o = { ...r, work_status: r.work_status || 'working', role_label: ROLE_LABEL[r.role] };
      if (!inScope(req.user, ksc, r)) ['salary_total', 'base_salary', 'insurance_salary', 'allowance'].forEach((k) => { o[k] = null; });
      return o;
    }));
  }));
  router.get('/employees/export', need('hrm_profile', 'export'), ah(async (req, res) => {
    const { params, where } = empWhere(req, can(req.user, 'hrm_profile', 'export'));
    const { rows } = await query(`SELECT u.*, c.name AS company_name, d.name AS department_name, p.* ${EMP_FROM} WHERE ${where} ORDER BY c.name, d.name, u.full_name`, params);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Danh sách nhân sự');
    const cols = [['STT', 6], ['Mã NV', 12], ['Họ tên', 26], ['Giới tính', 9], ['Ngày sinh', 12], ['CCCD', 15], ['Ngày cấp', 12], ['Nơi cấp', 20], ['Điện thoại', 13],
      ['Email', 26], ['Công ty', 30], ['Phòng ban', 22], ['Chức danh', 20], ['Loại hình', 14], ['Trạng thái', 14], ['Ngày vào làm', 12],
      ['Thường trú', 34], ['Chỗ ở hiện tại', 34], ['MST cá nhân', 14], ['Số BHXH', 14], ['STK', 18], ['Ngân hàng', 22], ['Trình độ', 14], ['Chuyên ngành', 20]];
    ws.columns = cols.map(([h, w]) => ({ header: h, width: w }));
    ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; });
    const G = { male: 'Nam', female: 'Nữ', other: 'Khác' };
    rows.forEach((r, i) => ws.addRow([i + 1, r.employee_code, r.full_name, G[r.gender] || '', fmt(r.birth_date || ''), r.id_number, fmt(r.id_issue_date || ''), r.id_issue_place,
      r.phone, r.email, r.company_name, r.department_name, r.position, EMP_TYPE[r.employment_type] || '', STATUS[r.work_status || 'working'], fmt(r.hire_date || ''),
      r.permanent_address, r.current_address, r.personal_tax_code, r.social_insurance_no, r.bank_account, r.bank_name, r.education_level, r.major]));
    ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="nhan-su-${today()}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  }));
};
