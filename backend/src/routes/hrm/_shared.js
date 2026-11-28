/** Dùng chung cho các module con của routes/hrm: thư viện, kiểm tra dữ liệu, phạm vi, hàm tiện ích */
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');
const { z } = require('zod');
const { query, tx } = require('../../db');
const { requireAuth, requireRole, ROLE_LABEL, ROLE_RANK } = require('../../lib/auth');
const { ah, validate, httpError, notify, getSettings } = require('../../lib/util');
const { can, need, scopeSql, inScope, MODULES, ACTION_LABEL, permSummary, maxGrant } = require('../../lib/perm');
const { today, addDays, fmt } = require('../../lib/period');
const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null);
const str = (n) => z.string().trim().max(n).optional().nullable().or(z.literal('')).transform((v) => v || null);
const intOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);
const moneyOpt = z.preprocess((v) => (v === '' || v === undefined || v === null ? null : v), z.coerce.number().min(0).max(1e13).nullable()).transform((v) => (v === null ? null : Math.round(v)));
async function loadEmp(id) {
  const { rows } = await query(
    `SELECT u.id, u.employee_code, u.username, u.full_name, u.email, u.phone, u.position, u.role, u.company_id, u.department_id,
            u.is_active, u.last_login_at, u.created_at, c.name AS company_name, d.name AS department_name, p.*,
            m.full_name AS direct_manager_name
       FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id
       LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN users m ON m.id = p.direct_manager_id
      WHERE u.id = $1`, [id]);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy nhân sự');
  rows[0].id = Number(id);
  return rows[0];
}
function guard(user, module, action, target) {
  const sc = can(user, module, action);
  if (!inScope(user, sc, target)) throw httpError(403, `Bạn không có quyền ${ACTION_LABEL[action].toLowerCase()} ${MODULES[module].label.toLowerCase()} của người này`);
  return sc;
}
/* ===================== HỒ SƠ NHÂN SỰ ===================== */
const STATUS = { probation: 'Thử việc', working: 'Đang làm việc', maternity: 'Nghỉ thai sản', suspended: 'Tạm nghỉ', resigned: 'Đã nghỉ việc' };
const EMP_TYPE = { fulltime: 'Toàn thời gian', parttime: 'Bán thời gian', probation: 'Thử việc', intern: 'Thực tập', seasonal: 'Thời vụ', collaborator: 'Cộng tác viên' };
const PROFILE_COLS = ['gender', 'birth_date', 'birth_place', 'id_number', 'id_issue_date', 'id_issue_place', 'permanent_address', 'current_address',
  'personal_email', 'marital_status', 'education_level', 'major', 'school', 'personal_tax_code', 'social_insurance_no', 'health_insurance_no',
  'bank_account', 'bank_name', 'hire_date', 'probation_end', 'employment_type', 'job_level', 'direct_manager_id', 'work_location', 'work_status',
  'resign_date', 'resign_reason', 'emergency_name', 'emergency_phone', 'emergency_relation', 'note',
  'official_date', 'office', 'work_schedule', 'salary_policy', 'specialty',
  'nationality', 'ethnicity', 'other_phone', 'nickname', 'bank_holder', 'bank_branch', 'insurance_place', 'salary_zone', 'dependents', 'employee_type', 'timesheet_code',
  'profile_kind', 'hometown', 'religion', 'id_expiry_date', 'work_phone', 'probation_start', 'probation_period', 'apprentice_start', 'apprentice_period',
  'apprentice_end', 'branch', 'unit_tree', 'pay_via_bank', 'bank_salary', 'annual_leave_days', 'concurrent_positions', 'synology_account',
  'training_certificates', 'political_theory', 'has_extra_info', 'documents_note', 'old_employee_code'];
const profileSchema = z.object({
  gender: z.enum(['male', 'female', 'other']).optional().nullable().or(z.literal('')).transform((v) => v || null),
  birth_date: dateOpt, birth_place: str(255), id_number: str(20), id_issue_date: dateOpt, id_issue_place: str(255),
  permanent_address: str(1000), current_address: str(1000), personal_email: str(255), marital_status: str(20),
  education_level: str(60), major: str(255), school: str(255), personal_tax_code: str(20), social_insurance_no: str(20), health_insurance_no: str(20),
  bank_account: str(50), bank_name: str(255), hire_date: dateOpt, probation_end: dateOpt,
  employment_type: z.enum(Object.keys(EMP_TYPE)).optional().default('fulltime'), job_level: str(60), direct_manager_id: intOpt, work_location: str(255),
  work_status: z.enum(Object.keys(STATUS)).optional().default('working'), resign_date: dateOpt, resign_reason: str(2000),
  emergency_name: str(255), emergency_phone: str(30), emergency_relation: str(60), note: str(5000),
  official_date: dateOpt, office: str(255), work_schedule: str(255), salary_policy: str(255), specialty: str(255),
  nationality: str(60), ethnicity: str(60), other_phone: str(30), nickname: str(120), bank_holder: str(255), bank_branch: str(255), insurance_place: str(255),
  salary_zone: str(20), dependents: z.coerce.number().int().min(0).max(20).optional().default(0), employee_type: str(120), timesheet_code: str(60),
  profile_kind: str(40), hometown: str(255), religion: str(60), id_expiry_date: dateOpt, work_phone: str(30), probation_start: dateOpt, probation_period: str(60),
  apprentice_start: dateOpt, apprentice_period: str(60), apprentice_end: dateOpt, branch: str(255), unit_tree: str(500),
  pay_via_bank: z.preprocess((v) => (v === '' || v === undefined ? null : v === 'true' ? true : v === 'false' ? false : v), z.boolean().nullable()).optional(),
  bank_salary: moneyOpt.optional(), annual_leave_days: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(365).nullable()).optional(),
  concurrent_positions: str(2000), synology_account: str(120), training_certificates: str(2000), political_theory: str(120), has_extra_info: str(30), documents_note: str(2000), old_employee_code: str(30),
  custom: z.record(z.string(), z.any()).optional(),
});
/** Mã nhân viên = số CCCD (9 hoặc 12 số). Trả về mã cuối cùng, báo lỗi nếu trùng */
const cccdOf = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 9 || d.length === 12 ? d : null; };
async function resolveCode(c, b, selfId) {
  const raw = b.profile?.id_number;
  if (raw && !cccdOf(raw)) throw httpError(400, 'Số CCCD phải gồm 12 chữ số (hoặc CMND 9 số)');
  const code = cccdOf(raw) || (b.employee_code || '').trim() || null;
  if (!code) return null;
  if (cccdOf(raw)) b.profile.id_number = cccdOf(raw);
  const dup = (await c.query('SELECT full_name FROM users WHERE employee_code = $1 AND id <> $2', [code, selfId || 0])).rows[0];
  if (dup) throw httpError(400, `Mã nhân viên / số CCCD ${code} đã thuộc về ${dup.full_name}`);
  return code;
}
async function saveProfile(c, userId, p) {
  const cols = p.custom && typeof p.custom === 'object' ? [...PROFILE_COLS, 'custom'] : PROFILE_COLS;
  await c.query(
    `INSERT INTO employee_profiles(user_id, ${cols.join(',')}, updated_at) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(',')}, NOW())
     ON CONFLICT (user_id) DO UPDATE SET ${cols.map((k) => `${k}=EXCLUDED.${k}`).join(',')}, updated_at = NOW()`,
    [userId, ...cols.map((k) => p[k] ?? null)]
  );
}
const ACTIVE_K = `LEFT JOIN LATERAL (SELECT ec.end_date AS contract_end, ec.contract_type, t.code AS contract_code, ec.contract_no, ec.salary_total, ec.base_salary,
    ec.insurance_salary, ec.allowance, ec.sign_status
    FROM employee_contracts ec LEFT JOIN contract_types t ON t.id = ec.type_id
   WHERE ec.user_id = u.id AND ec.status = 'active' AND ec.contract_type <> 'appendix' ORDER BY ec.start_date DESC LIMIT 1) ac ON TRUE`;
const EMP_FROM = `FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN users m ON m.id = p.direct_manager_id ${ACTIVE_K}`;
function empWhere(req, sc) {
  const params = [];
  const where = [scopeSql(req.user, sc, params)];
  const f = req.query;
  const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.company_id) add('u.company_id = ?', f.company_id);
  if (f.department_id) add('u.department_id = ?', f.department_id);
  if (f.work_status === 'active') where.push(`COALESCE(p.work_status,'working') <> 'resigned'`);
  else if (f.work_status) add(`COALESCE(p.work_status,'working') = ?`, f.work_status);
  if (f.employment_type) add('p.employment_type = ?', f.employment_type);
  if (f.q) add('(u.full_name ILIKE ? OR u.employee_code ILIKE ? OR u.username ILIKE ? OR u.phone ILIKE ? OR u.email ILIKE ? OR p.id_number ILIKE ?)', `%${f.q}%`);
  if (f.office) add('p.office = ?', f.office);
  if (f.work_schedule) add('p.work_schedule = ?', f.work_schedule);
  if (f.birthday_month) add('EXTRACT(MONTH FROM p.birth_date) = ?', f.birthday_month);
  if (f.hidden !== 'all') where.push(`u.username <> 'admin'`);
  return { params, where: where.join(' AND ') };
}
/* ---------- Cấu hình trường hồ sơ: ẩn trường có sẵn, thêm trường tùy chỉnh ---------- */
async function fieldConfig() {
  const v = (await query(`SELECT value FROM settings WHERE key='hr_field_config'`)).rows[0]?.value;
  try { const o = JSON.parse(v || '{}'); return { hidden: o.hidden || [], custom: o.custom || [] }; } catch { return { hidden: [], custom: [] }; }
}
/* ===================== NGHỈ PHÉP ===================== */
const LEAVE = { annual: 'Nghỉ phép năm', sick: 'Nghỉ ốm', unpaid: 'Nghỉ không lương', maternity: 'Nghỉ thai sản', wedding: 'Nghỉ cưới', funeral: 'Nghỉ tang', business: 'Đi công tác', remote: 'Làm việc từ xa', other: 'Khác' };
async function leaveBalance(userId, year = today().slice(0, 4)) {
  const s = await getSettings();
  const quota = Number(s.leave_annual_days || 12);
  const p = (await query('SELECT hire_date FROM employee_profiles WHERE user_id=$1', [userId])).rows[0];
  // thâm niên: +1 ngày mỗi 5 năm (Bộ luật Lao động 2019)
  const years = p?.hire_date ? Math.floor((new Date(`${year}-12-31`) - new Date(p.hire_date)) / (365.25 * 86400000)) : 0;
  let total = quota + Math.max(0, Math.floor(years / 5));
  // vào làm trong năm: tính theo tháng làm việc
  if (p?.hire_date && p.hire_date.slice(0, 4) === year) total = Math.round((quota * (12 - Number(p.hire_date.slice(5, 7)) + 1)) / 12 * 2) / 2;
  const used = (await query(`SELECT COALESCE(SUM(days),0) AS n FROM leave_requests WHERE user_id=$1 AND leave_type='annual' AND status IN ('approved','pending') AND EXTRACT(YEAR FROM from_date) = $2`, [userId, year])).rows[0].n;
  return { year: Number(year), total, used: Number(used), remain: total - Number(used) };
}
/* ===================== CHẤM CÔNG ===================== */
const CODES = { x: ['Đi làm', 1], late: ['Đi muộn / về sớm', 1], half: ['Nửa ngày', 0.5], leave: ['Nghỉ phép (có lương)', 0], unpaid: ['Nghỉ không lương', 0], absent: ['Vắng không phép', 0],
  business: ['Công tác', 1], remote: ['Làm từ xa', 1], holiday: ['Nghỉ lễ', 0], off: ['Ngày nghỉ', 0] };
const monthDays = (m) => { const [y, mo] = m.split('-').map(Number); const n = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`); };
async function timesheet(req, sc) {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : today().slice(0, 7);
  const params = [];
  const where = [scopeSql(req.user, sc, params), `u.username <> 'admin'`, `(u.is_active OR p.resign_date >= '${month}-01')`];
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  const users = (await query(`SELECT u.id, u.employee_code, u.full_name, u.position, d.name AS department_name FROM users u
       LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
      WHERE ${where.join(' AND ')} ORDER BY c.sort_order NULLS FIRST, d.sort_order NULLS FIRST, d.name, u.full_name`, params)).rows;
  const days = monthDays(month);
  const att = users.length ? (await query(`SELECT user_id, work_date, code, work_value, check_in, check_out, late_minutes, note, source FROM attendance
       WHERE user_id = ANY($1) AND work_date BETWEEN $2 AND $3`, [users.map((u) => u.id), days[0], days[days.length - 1]])).rows : [];
  const map = {};
  att.forEach((a) => { (map[a.user_id] ||= {})[a.work_date] = a; });
  const s = await getSettings();
  const sat = Number(s.work_saturday ?? 0.5);
  const standard = days.reduce((n, d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return n + (w === 0 ? 0 : w === 6 ? sat : 1); }, 0);
  const rows = users.map((u) => {
    const cells = map[u.id] || {};
    const vals = Object.values(cells);
    const sum = (codes) => vals.filter((a) => codes.includes(a.code)).length;
    return {
      ...u, cells,
      total_work: vals.reduce((n, a) => n + Number(a.work_value), 0),
      paid_leave: vals.filter((a) => a.code === 'leave' || (a.code === 'half' && a.source === 'leave')).reduce((n, a) => n + (a.code === 'half' ? 0.5 : 1), 0),
      unpaid: sum(['unpaid']), absent: sum(['absent']), late: sum(['late']), late_minutes: vals.reduce((n, a) => n + (a.late_minutes || 0), 0),
    };
  });
  return { month, days, standard, rows, codes: CODES };
}
async function upsertCells(user, cells, source) {
  const sc = can(user, 'attendance', source === 'excel' ? 'import' : 'edit');
  if (!sc) throw httpError(403, 'Bạn không có quyền chấm công');
  const ids = [...new Set(cells.map((c) => c.user_id))];
  const us = (await query('SELECT id, company_id, department_id FROM users WHERE id = ANY($1)', [ids])).rows;
  const ok = new Set(us.filter((u) => inScope(user, sc, u)).map((u) => u.id));
  const s = await getSettings();
  const start = s.work_start_time || '08:00';
  let n = 0;
  await tx(async (c) => {
    for (const x of cells) {
      if (!ok.has(x.user_id)) continue;
      if (!x.code) { await c.query('DELETE FROM attendance WHERE user_id=$1 AND work_date=$2', [x.user_id, x.work_date]); n++; continue; }
      let late = 0;
      let code = x.code;
      if (x.check_in && x.check_in.slice(0, 5) > start) {
        const [h1, m1] = x.check_in.split(':').map(Number); const [h0, m0] = start.split(':').map(Number);
        late = h1 * 60 + m1 - (h0 * 60 + m0);
        if (code === 'x' && late > 0) code = 'late';
      }
      const value = CODES[code][1] * (new Date(`${x.work_date}T00:00:00Z`).getUTCDay() === 6 && ['x', 'late', 'business', 'remote'].includes(code) ? Number(s.work_saturday ?? 0.5) || 1 : 1);
      await c.query(`INSERT INTO attendance(user_id, work_date, code, work_value, check_in, check_out, late_minutes, note, source, updated_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                     ON CONFLICT (user_id, work_date) DO UPDATE SET code=EXCLUDED.code, work_value=EXCLUDED.work_value, check_in=EXCLUDED.check_in, check_out=EXCLUDED.check_out,
                       late_minutes=EXCLUDED.late_minutes, note=EXCLUDED.note, source=EXCLUDED.source, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
      [x.user_id, x.work_date, code, value, x.check_in, x.check_out, late, x.note, source, user.id]);
      n++;
    }
  });
  return { saved: n, skipped: cells.length - n };
}

module.exports = {
  bcrypt,
  ExcelJS,
  z,
  query,
  tx,
  requireAuth,
  requireRole,
  ROLE_LABEL,
  ROLE_RANK,
  ah,
  validate,
  httpError,
  notify,
  getSettings,
  can,
  need,
  scopeSql,
  inScope,
  MODULES,
  ACTION_LABEL,
  permSummary,
  maxGrant,
  today,
  addDays,
  fmt,
  dateOpt,
  str,
  intOpt,
  moneyOpt,
  loadEmp,
  guard,
  STATUS,
  EMP_TYPE,
  PROFILE_COLS,
  profileSchema,
  cccdOf,
  resolveCode,
  saveProfile,
  ACTIVE_K,
  EMP_FROM,
  empWhere,
  fieldConfig,
  LEAVE,
  leaveBalance,
  CODES,
  monthDays,
  timesheet,
  upsertCells,
};
