/** Hồ sơ nhân sự: xem, thêm, sửa, tài khoản đăng nhập */
const {
  ROLE_LABEL, ROLE_RANK, ah, bcrypt, can, guard, httpError, inScope, intOpt, leaveBalance, loadEmp,
  maxGrant, need, profileSchema, query, resolveCode, saveProfile, str, tx, validate, z,
} = require('./_shared');

const empSchema = z.object({
  employee_code: z.string().trim().max(30).optional().or(z.literal('')),
  full_name: z.string().trim().min(1).max(255),
  email: z.string().trim().email('Email không hợp lệ').optional().nullable().or(z.literal('')).transform((v) => v || null),
  phone: str(30), position: str(120),
  company_id: intOpt, department_id: intOpt,
  role: z.enum(['admin', 'group_director', 'company_director', 'manager', 'employee']).optional().default('employee'),
  // tài khoản
  create_account: z.boolean().optional().default(true),
  username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Tên đăng nhập chỉ gồm chữ không dấu, số, . _ -').optional().or(z.literal('')),
  password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').optional().or(z.literal('')),
  is_active: z.boolean().optional(),
  role_ids: z.array(z.coerce.number().int()).optional(),
  profile: profileSchema.prefault({}),
});
async function checkOrg(user, b) {
  if (b.department_id) {
    const d = (await query('SELECT company_id FROM departments WHERE id=$1', [b.department_id])).rows[0];
    if (!d) throw httpError(400, 'Phòng ban không tồn tại');
    b.company_id = d.company_id;
  }
  if (['company_director', 'manager', 'employee'].includes(b.role) && !b.company_id) throw httpError(400, 'Chọn công ty cho nhân sự');
  if (['manager', 'employee'].includes(b.role) && !b.department_id) throw httpError(400, 'Chọn phòng ban cho nhân sự');
  // chỉ quản trị mới cấp vai trò ngang / cao hơn mình
  const mg = maxGrant(user);
  if (user.role !== 'admin' && (!mg || ROLE_RANK[b.role] > ROLE_RANK[mg])) throw httpError(403, `Bạn không được cấp vai trò "${ROLE_LABEL[b.role]}"`);
}
async function saveRoles(c, actor, userId, ids) {
  if (ids === undefined) return;
  if (actor.role !== 'admin') throw httpError(403, 'Chỉ quản trị hệ thống được gán nhóm quyền');
  await c.query('DELETE FROM user_roles WHERE user_id=$1', [userId]);
  for (const r of ids) await c.query('INSERT INTO user_roles(user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, r]);
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/employees/:id(\\d+)', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    guard(req.user, 'hrm_profile', 'view', e);
    const canContract = inScope(req.user, can(req.user, 'hrm_contract', 'view'), e);
    const canReward = inScope(req.user, can(req.user, 'reward', 'view'), e);
    const [contracts, rewards, roles, leaves] = await Promise.all([
      canContract ? query(`SELECT k.id, k.contract_no, k.contract_type, k.type_id, t.code AS type_code, t.name AS type_name, k.sign_date, k.start_date, k.end_date, k.position,
                                  k.base_salary, k.salary_total, k.insurance_salary, k.allowance, k.status, k.sign_status, k.note,
                                  (SELECT COUNT(*) FROM contract_files f WHERE f.contract_id = k.id) AS file_count
                            FROM employee_contracts k LEFT JOIN contract_types t ON t.id = k.type_id WHERE k.user_id=$1 ORDER BY k.start_date DESC`, [e.id]) : { rows: [] },
      canReward ? query('SELECT * FROM employee_rewards WHERE user_id=$1 ORDER BY decision_date DESC', [e.id]) : { rows: [] },
      query('SELECT r.id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id=$1', [e.id]),
      query(`SELECT id, leave_type, from_date, to_date, days, status FROM leave_requests WHERE user_id=$1 ORDER BY from_date DESC LIMIT 20`, [e.id]),
    ]);
    const editSc = can(req.user, 'hrm_profile', 'edit');
    res.json({
      ...e, role_label: ROLE_LABEL[e.role], work_status: e.work_status || 'working',
      contracts: contracts.rows, rewards: rewards.rows, custom_roles: roles.rows, leaves: leaves.rows, leave_balance: await leaveBalance(e.id),
      permissions: {
        edit: inScope(req.user, editSc, e) || req.user.id === e.id,
        edit_full: inScope(req.user, editSc, e),
        account: inScope(req.user, can(req.user, 'account', 'edit'), e) && (req.user.role === 'admin' || ROLE_RANK[e.role] <= ROLE_RANK[maxGrant(req.user) || 'employee']) && e.id !== req.user.id,
        grant_max: maxGrant(req.user),
        contract_view: canContract,
        payroll_view: req.user.id === e.id || req.user.role === 'admin' || (req.user.app_admin || []).includes('hrm') || inScope(req.user, can(req.user, 'payroll', 'view'), e),
        contract_edit: inScope(req.user, can(req.user, 'hrm_contract', 'edit'), e),
        reward_edit: inScope(req.user, can(req.user, 'reward', 'create'), e),
        delete: inScope(req.user, can(req.user, 'hrm_profile', 'delete'), e) && e.id !== req.user.id,
        assign_roles: req.user.role === 'admin',
      },
    });
  }));
  router.post('/employees', need('hrm_profile', 'create'), ah(async (req, res) => {
    const b = validate(empSchema, req.body);
    await checkOrg(req.user, b);
    if (!inScope(req.user, can(req.user, 'hrm_profile', 'create'), { id: -1, company_id: b.company_id, department_id: b.department_id })) throw httpError(403, 'Bạn chỉ thêm nhân sự trong phạm vi được phân quyền');
    const withAcc = b.create_account && b.username;
    if (withAcc && !can(req.user, 'account', 'create')) throw httpError(403, 'Bạn không có quyền tạo tài khoản đăng nhập');
    if (withAcc && !b.password) throw httpError(400, 'Nhập mật khẩu cho tài khoản');
    b.employee_code = await resolveCode({ query }, b, 0);
    if (!b.employee_code) throw httpError(400, 'Nhập số CCCD (mã nhân viên = số CCCD)');
    const id = await tx(async (c) => {
      const username = withAcc ? b.username : `nv_${b.employee_code.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36)}`;
      const pw = withAcc ? b.password : require('crypto').randomBytes(24).toString('hex');
      const { rows } = await c.query(
        `INSERT INTO users(employee_code, username, password_hash, full_name, email, phone, position, role, company_id, department_id, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [b.employee_code, username, await bcrypt.hash(pw, 10), b.full_name, b.email, b.phone, b.position, b.role, b.company_id, b.department_id, withAcc ? (b.is_active ?? true) : false]
      );
      await saveProfile(c, rows[0].id, b.profile);
      await saveRoles(c, req.user, rows[0].id, b.role_ids);
      return rows[0].id;
    });
    res.status(201).json({ id });
  }));
  router.put('/employees/:id(\\d+)', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    const full = inScope(req.user, can(req.user, 'hrm_profile', 'edit'), e);
    const self = e.id === req.user.id;
    if (!full && !self) throw httpError(403, 'Bạn không có quyền sửa hồ sơ này');
    const b = validate(empSchema.partial({ employee_code: true, full_name: true }), req.body);
    await tx(async (c) => {
      if (full) {
        const nb = { ...b, role: e.role, company_id: b.company_id ?? e.company_id, department_id: b.department_id ?? e.department_id };
        if (nb.department_id !== e.department_id || nb.company_id !== e.company_id) {
          await checkOrg({ ...req.user, role: 'admin' }, nb);
          if (!inScope(req.user, can(req.user, 'hrm_profile', 'edit'), { id: -1, company_id: nb.company_id, department_id: nb.department_id })) throw httpError(403, 'Không thể chuyển nhân sự sang đơn vị ngoài phạm vi của bạn');
        }
        const code = await resolveCode(c, b, e.id);
        if (code && code !== e.employee_code && b.profile && !b.profile.old_employee_code) b.profile.old_employee_code = e.old_employee_code || e.employee_code;
        b.employee_code = code;
        await c.query(`UPDATE users SET employee_code=COALESCE($1,employee_code), full_name=COALESCE($2,full_name), email=$3, phone=$4, position=$5, company_id=$6, department_id=$7 WHERE id=$8`,
          [b.employee_code, b.full_name, b.email, b.phone, b.position, nb.company_id, nb.department_id, e.id]);
        if (b.profile) await saveProfile(c, e.id, { ...b.profile });
        if (b.profile?.work_status === 'resigned') await c.query('UPDATE users SET is_active = FALSE WHERE id=$1 AND id <> $2', [e.id, req.user.id]);
      } else {
        // tự cập nhật: thông tin liên hệ, địa chỉ, ngân hàng, người liên hệ khẩn cấp
        const SELF = ['current_address', 'personal_email', 'marital_status', 'bank_account', 'bank_name', 'emergency_name', 'emergency_phone', 'emergency_relation'];
        const cur = (await c.query('SELECT * FROM employee_profiles WHERE user_id=$1', [e.id])).rows[0] || {};
        const p = { ...cur };
        SELF.forEach((k) => { if (b.profile && k in b.profile) p[k] = b.profile[k]; });
        p.work_status = p.work_status || 'working'; p.employment_type = p.employment_type || 'fulltime'; p.dependents = p.dependents ?? 0;
        await saveProfile(c, e.id, p);
        await c.query('UPDATE users SET phone=COALESCE($1, phone), email=COALESCE($2, email) WHERE id=$3', [b.phone, b.email, e.id]);
      }
    });
    res.json({ ok: true });
  }));
  /** Tài khoản đăng nhập: tên đăng nhập, mật khẩu, khóa/mở, vai trò, nhóm quyền */
  router.put('/employees/:id(\\d+)/account', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    if (!inScope(req.user, can(req.user, 'account', 'edit'), e)) throw httpError(403, 'Bạn không có quyền quản lý tài khoản này');
    if (req.user.role !== 'admin' && ROLE_RANK[e.role] > ROLE_RANK[maxGrant(req.user) || 'employee'] ) throw httpError(403, 'Không thể sửa tài khoản cấp cao hơn quyền của bạn');
    if (req.user.role !== 'admin' && e.role === req.user.role && e.id !== req.user.id && ROLE_RANK[e.role] > 1) throw httpError(403, 'Không thể sửa tài khoản cấp ngang');
    const b = validate(z.object({
      username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Tên đăng nhập chỉ gồm chữ không dấu, số, . _ -'),
      password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').optional().or(z.literal('')),
      is_active: z.boolean(),
      role: z.enum(['admin', 'group_director', 'company_director', 'manager', 'employee']),
      role_ids: z.array(z.coerce.number().int()).optional(),
    }), req.body);
    if (b.role !== e.role) await checkOrg(req.user, { role: b.role, company_id: e.company_id, department_id: e.department_id });
    if (e.id === req.user.id && (!b.is_active || b.role !== e.role)) throw httpError(400, 'Không thể tự khóa hoặc đổi vai trò của chính mình');
    await tx(async (c) => {
      await c.query('UPDATE users SET username=$1, is_active=$2, role=$3 WHERE id=$4', [b.username, b.is_active, b.role, e.id]);
      if (b.password) await c.query('UPDATE users SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(b.password, 10), e.id]);
      if (b.role_ids !== undefined && req.user.role === 'admin') await saveRoles(c, req.user, e.id, b.role_ids);
    });
    res.json({ ok: true });
  }));
};
