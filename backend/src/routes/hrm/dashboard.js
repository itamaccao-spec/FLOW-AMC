/** Dashboard nhân sự */
const {
  EMP_TYPE, LEAVE, addDays, ah, can, httpError, need, query, scopeSql, today,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /* ===================== DASHBOARD NHÂN SỰ ===================== */
  router.get('/dashboard', need('hrm_profile', 'view'), ah(async (req, res) => {
    const sc = can(req.user, 'hrm_profile', 'view');
    if (sc === 'own') throw httpError(403, 'Bạn không có quyền xem tổng quan nhân sự');
    const params = [];
    const w = `${scopeSql(req.user, sc, params)} AND u.username <> 'admin'`;
    const d = today(); const m = d.slice(0, 7);
    const base = `FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments dp ON dp.id = u.department_id WHERE ${w}`;
    const active = `COALESCE(p.work_status,'working') <> 'resigned'`;
    const [tot, byCompany, byDept, byType, byGender, birthdays, expiring, probation, joins, leavesToday] = await Promise.all([
      query(`SELECT COUNT(*) FILTER (WHERE ${active}) AS active, COUNT(*) FILTER (WHERE p.work_status='probation') AS probation,
               COUNT(*) FILTER (WHERE to_char(p.hire_date,'YYYY-MM') = '${m}') AS new_month, COUNT(*) FILTER (WHERE to_char(p.resign_date,'YYYY-MM') = '${m}') AS resigned_month,
               COUNT(*) FILTER (WHERE p.work_status='resigned' AND p.resign_date >= '${addDays(d, -365)}') AS resigned_year,
               ROUND(AVG(EXTRACT(YEAR FROM age(p.birth_date))) FILTER (WHERE ${active} AND p.birth_date IS NOT NULL)) AS avg_age,
               ROUND(AVG(EXTRACT(EPOCH FROM age(p.hire_date)) / 31557600) FILTER (WHERE ${active} AND p.hire_date IS NOT NULL)::numeric, 1) AS avg_seniority ${base}`, params),
      query(`SELECT c.name AS label, COUNT(*) AS n ${base} AND ${active} GROUP BY c.name ORDER BY n DESC`, params),
      query(`SELECT COALESCE(dp.name,'(chưa có phòng)') AS label, c.code AS company_code, COUNT(*) AS n ${base} AND ${active} GROUP BY dp.name, c.code ORDER BY n DESC LIMIT 15`, params),
      query(`SELECT COALESCE(p.employment_type,'fulltime') AS key, COUNT(*) AS n ${base} AND ${active} GROUP BY 1`, params),
      query(`SELECT COALESCE(p.gender,'unknown') AS key, COUNT(*) AS n ${base} AND ${active} GROUP BY 1`, params),
      query(`SELECT u.id, u.full_name, dp.name AS department_name, p.birth_date ${base} AND ${active} AND EXTRACT(MONTH FROM p.birth_date) = ${Number(m.slice(5))} ORDER BY EXTRACT(DAY FROM p.birth_date)`, params),
      query(`SELECT u.id, u.full_name, dp.name AS department_name, k.end_date, k.contract_type
               FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments dp ON dp.id = u.department_id
               JOIN employee_contracts k ON k.user_id = u.id AND k.status='active' AND k.end_date BETWEEN '${d}' AND '${addDays(d, 45)}'
              WHERE ${w} AND ${active} ORDER BY k.end_date`, params),
      query(`SELECT u.id, u.full_name, dp.name AS department_name, p.probation_end ${base} AND p.work_status = 'probation' AND p.probation_end <= '${addDays(d, 30)}' ORDER BY p.probation_end`, params),
      query(`SELECT to_char(p.hire_date,'YYYY-MM') AS month, COUNT(*) AS n ${base} AND p.hire_date >= '${addDays(d, -365)}' GROUP BY 1 ORDER BY 1`, params),
      query(`SELECT u.full_name, l.leave_type, l.to_date FROM leave_requests l JOIN users u ON u.id = l.user_id LEFT JOIN employee_profiles p ON p.user_id = u.id
               WHERE ${w} AND l.status='approved' AND '${d}' BETWEEN l.from_date AND l.to_date`, params),
    ]);
    res.json({
      totals: tot.rows[0], by_company: byCompany.rows, by_department: byDept.rows,
      by_type: byType.rows.map((r) => ({ label: EMP_TYPE[r.key] || r.key, n: r.n })),
      by_gender: byGender.rows.map((r) => ({ label: { male: 'Nam', female: 'Nữ', other: 'Khác', unknown: 'Chưa nhập' }[r.key], n: r.n })),
      birthdays: birthdays.rows, contracts_expiring: expiring.rows, probation_ending: probation.rows, joins: joins.rows,
      on_leave_today: leavesToday.rows.map((r) => ({ ...r, type_label: LEAVE[r.leave_type] })),
    });
  }));
};
