/** Danh mục dùng chung của module nhân sự (trạng thái, loại hình, phòng ban...) */
const {
  ACTION_LABEL, EMP_TYPE, MODULES, ROLE_LABEL, STATUS, ah, permSummary, query,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/meta', ah(async (req, res) => {
    // gợi ý giá trị đã dùng cho các ô văn phòng / lịch làm việc / chính sách lương / chuyên môn
    const opts = (await query(`SELECT array_remove(array_agg(DISTINCT office), NULL) AS office, array_remove(array_agg(DISTINCT work_schedule), NULL) AS work_schedule,
       array_remove(array_agg(DISTINCT salary_policy), NULL) AS salary_policy, array_remove(array_agg(DISTINCT specialty), NULL) AS specialty FROM employee_profiles`)).rows[0];
    res.json({ status: STATUS, employment_type: EMP_TYPE, modules: MODULES, actions: ACTION_LABEL, perms: permSummary(req.user), roles: ROLE_LABEL, options: opts });
  }));
};
