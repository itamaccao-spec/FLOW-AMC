/**
 * Danh mục tổ chức: Công ty, Phòng ban, Người dùng, Cấu hình
 */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, requireRole, scopeWhere, ROLE_LABEL } = require('../lib/auth');
const { ah, validate, httpError, intOrNull, clearSettingsCache, getSettings } = require('../lib/util');

router.use(requireAuth);

/* ===================== CÔNG TY ===================== */
router.get('/companies', ah(async (req, res) => {
  const { rows } = await query(
    `SELECT c.*,
            (SELECT COUNT(*) FROM departments d WHERE d.company_id = c.id) AS department_count,
            (SELECT COUNT(*) FROM users u WHERE u.company_id = c.id AND u.is_active) AS user_count
       FROM companies c
      ORDER BY c.sort_order, c.name`
  );
  res.json(rows);
}));

const companySchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(255),
  address: z.string().trim().max(500).optional().nullable(),
  tax_code: z.string().trim().max(30).optional().nullable().transform((v) => v || null),
  representative: z.string().trim().max(255).optional().nullable(), representative_title: z.string().trim().max(255).optional().nullable(),
  phone: z.string().trim().max(60).optional().nullable(), bank_account: z.string().trim().max(60).optional().nullable(), bank_name: z.string().trim().max(255).optional().nullable(),
  is_active: z.boolean().optional().default(true),
  sort_order: z.coerce.number().int().optional().default(0),
});

router.post('/companies', requireRole('admin'), ah(async (req, res) => {
  const b = validate(companySchema, req.body);
  const { rows } = await query(
    `INSERT INTO companies(code, name, address, is_active, sort_order, tax_code) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [b.code, b.name, b.address || null, b.is_active, b.sort_order, b.tax_code]
  );
  res.status(201).json(rows[0]);
}));

router.put('/companies/:id', requireRole('admin'), ah(async (req, res) => {
  const b = validate(companySchema, req.body);
  const { rows } = await query(
    `UPDATE companies SET code=$1, name=$2, address=$3, is_active=$4, sort_order=$5, tax_code=$6,
       representative=COALESCE($8, representative), representative_title=COALESCE($9, representative_title), phone=COALESCE($10, phone),
       bank_account=COALESCE($11, bank_account), bank_name=COALESCE($12, bank_name) WHERE id=$7 RETURNING *`,
    [b.code, b.name, b.address || null, b.is_active, b.sort_order, b.tax_code, req.params.id, b.representative ?? null, b.representative_title ?? null, b.phone ?? null, b.bank_account ?? null, b.bank_name ?? null]
  );
  if (!rows[0]) throw httpError(404, 'Không tìm thấy công ty');
  res.json(rows[0]);
}));

router.delete('/companies/:id', requireRole('admin'), ah(async (req, res) => {
  await query('DELETE FROM companies WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ===================== PHÒNG BAN ===================== */
router.get('/departments', ah(async (req, res) => {
  const params = [];
  const where = [];
  if (req.query.company_id) {
    params.push(req.query.company_id);
    where.push(`d.company_id = $${params.length}`);
  }
  const { rows } = await query(
    `SELECT d.*, c.name AS company_name, c.code AS company_code,
            (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.is_active) AS user_count,
            (SELECT string_agg(u.full_name, ', ') FROM users u
              WHERE u.department_id = d.id AND u.role = 'manager' AND u.is_active) AS managers
       FROM departments d
       JOIN companies c ON c.id = d.company_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY c.sort_order, c.name, d.sort_order, d.name`,
    params
  );
  res.json(rows);
}));

const deptSchema = z.object({
  company_id: z.coerce.number().int(),
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(255),
  is_active: z.boolean().optional().default(true),
  sort_order: z.coerce.number().int().optional().default(0),
});

router.post('/departments', requireRole('admin'), ah(async (req, res) => {
  const b = validate(deptSchema, req.body);
  const { rows } = await query(
    `INSERT INTO departments(company_id, code, name, is_active, sort_order) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [b.company_id, b.code, b.name, b.is_active, b.sort_order]
  );
  res.status(201).json(rows[0]);
}));

router.put('/departments/:id', requireRole('admin'), ah(async (req, res) => {
  const b = validate(deptSchema, req.body);
  const { rows } = await query(
    `UPDATE departments SET company_id=$1, code=$2, name=$3, is_active=$4, sort_order=$5 WHERE id=$6 RETURNING *`,
    [b.company_id, b.code, b.name, b.is_active, b.sort_order, req.params.id]
  );
  if (!rows[0]) throw httpError(404, 'Không tìm thấy phòng ban');
  res.json(rows[0]);
}));

router.delete('/departments/:id', requireRole('admin'), ah(async (req, res) => {
  await query('DELETE FROM departments WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ===================== NGƯỜI DÙNG ===================== */
/** Danh bạ rút gọn (chọn người theo dõi / thành viên dự án): cùng công ty, cấp tập đoàn thấy hết */
router.get('/users/directory', ah(async (req, res) => {
  const all = ['admin', 'group_director'].includes(req.user.role);
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.position, u.company_id, u.department_id, d.name AS department_name, c.code AS company_code
       FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.is_active ${all ? '' : 'AND (u.company_id = $1 OR u.role IN (\'group_director\'))'}
      ORDER BY c.code NULLS FIRST, d.name NULLS FIRST, u.full_name`,
    all ? [] : [req.user.company_id]
  );
  res.json(rows);
}));

router.get('/users', ah(async (req, res) => {
  const params = [];
  const where = [scopeWhere(req.user, 'u', params, 'id')];
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  if (req.query.active !== 'all') where.push('u.is_active');
  if (req.query.q) {
    params.push(`%${req.query.q}%`);
    where.push(`(u.full_name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.employee_code ILIKE $${params.length})`);
  }
  const { rows } = await query(
    `SELECT u.id, u.employee_code, u.username, u.full_name, u.email, u.phone, u.position, u.role,
            u.company_id, u.department_id, u.is_active, u.last_login_at,
            c.name AS company_name, d.name AS department_name, u.last_seen_at,
            (u.last_seen_at > NOW() - INTERVAL '5 minutes') AS online,
            CASE WHEN $${params.push(req.user.role === 'admin')}::boolean THEN u.last_ip END AS last_ip,
            CASE WHEN $${params.length}::boolean THEN u.last_ua END AS last_ua,
            CASE WHEN $${params.length}::boolean THEN u.last_page END AS last_page
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN departments d ON d.id = u.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.sort_order NULLS FIRST, d.sort_order NULLS FIRST, u.role DESC, u.full_name`,
    params
  );
  res.json(rows.map((r) => ({ ...r, role_label: ROLE_LABEL[r.role] })));
}));

const userSchema = z.object({
  employee_code: z.string().trim().min(1).max(30),
  username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'chỉ gồm chữ không dấu, số, . _ -'),
  full_name: z.string().trim().min(1).max(255),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(30).optional().nullable(),
  position: z.string().trim().max(120).optional().nullable(),
  role: z.enum(['admin', 'group_director', 'company_director', 'manager', 'employee']),
  company_id: z.coerce.number().int().optional().nullable(),
  department_id: z.coerce.number().int().optional().nullable(),
  department_name: z.string().trim().max(255).optional().nullable(), // tự nhập → tự tạo phòng ban nếu chưa có
  is_active: z.boolean().optional().default(true),
  password: z.string().min(6, 'tối thiểu 6 ký tự').optional(),
});

/** Tìm phòng ban theo tên trong công ty, chưa có thì tạo (mã tự sinh từ chữ cái đầu) */
async function ensureDepartment(companyId, name) {
  const nm = name.replace(/\s+/g, ' ').trim();
  const { rows: [found] } = await query('SELECT id FROM departments WHERE company_id = $1 AND lower(name) = lower($2)', [companyId, nm]);
  if (found) { await query('UPDATE departments SET is_active = TRUE WHERE id = $1', [found.id]); return found.id; }
  const plain = nm.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'D');
  const words = plain.split(/[^A-Za-z0-9]+/).filter((w) => w && !/^(phong|ban|bo|phan|va)$/i.test(w));
  let base = (words.map((w) => w[0]).join('') || 'PB').toUpperCase().slice(0, 12);
  let code = base;
  for (let i = 2; (await query('SELECT 1 FROM departments WHERE company_id = $1 AND code = $2', [companyId, code])).rowCount; i++) code = `${base}${i}`;
  const { rows: [d] } = await query(
    `INSERT INTO departments(company_id, code, name, sort_order)
     VALUES ($1, $2, $3, COALESCE((SELECT MAX(sort_order) + 1 FROM departments WHERE company_id = $1), 0)) RETURNING id`, [companyId, code, nm]);
  return d.id;
}

async function checkUserOrg(b) {
  if (!b.department_id && b.department_name && b.company_id && ['manager', 'employee'].includes(b.role)) {
    b.department_id = await ensureDepartment(b.company_id, b.department_name);
  }
  if (b.department_id) {
    const { rows } = await query('SELECT company_id FROM departments WHERE id = $1', [b.department_id]);
    if (!rows[0]) throw httpError(400, 'Phòng ban không tồn tại');
    if (b.company_id && rows[0].company_id !== b.company_id) throw httpError(400, 'Phòng ban không thuộc công ty đã chọn');
    b.company_id = rows[0].company_id;
  }
  if (['company_director', 'manager', 'employee'].includes(b.role) && !b.company_id) {
    throw httpError(400, 'Vai trò này bắt buộc chọn công ty');
  }
  if (['manager', 'employee'].includes(b.role) && !b.department_id) {
    throw httpError(400, 'Vai trò này bắt buộc chọn phòng ban');
  }
}

/** Báo rõ trùng tên đăng nhập / mã nhân viên với tài khoản nào (kể cả tài khoản đã khóa, không hiện trong danh sách) */
async function checkUserDup(b, selfId = null) {
  const { rows } = await query(`SELECT u.id, u.username, u.employee_code, u.full_name, u.is_active, c.name AS company FROM users u LEFT JOIN companies c ON c.id = u.company_id
    WHERE (lower(u.username) = lower($1) OR lower(u.employee_code) = lower($2)) AND u.id <> $3`, [b.username, b.employee_code, selfId || 0]);
  for (const u of rows) {
    const who = `${u.full_name}${u.company ? ` – ${u.company}` : ''}${u.is_active ? '' : ' (tài khoản đang khóa / ngừng hoạt động)'}`;
    if (u.username.toLowerCase() === String(b.username).toLowerCase()) throw httpError(409, `Tên đăng nhập "${b.username}" đã được dùng cho ${who}. Hãy đặt tên đăng nhập khác, hoặc mở lại tài khoản cũ đó.`);
    throw httpError(409, `Mã nhân viên "${b.employee_code}" đã được dùng cho ${who}. Hãy nhập mã khác (VD số CCCD hoặc mã HRM), hoặc mở lại tài khoản cũ đó.`);
  }
}

router.post('/users', requireRole('admin'), ah(async (req, res) => {
  const b = validate(userSchema, req.body);
  if (!b.password) throw httpError(400, 'Vui lòng nhập mật khẩu');
  await checkUserDup(b);
  await checkUserOrg(b);
  const { rows } = await query(
    `INSERT INTO users(employee_code, username, password_hash, full_name, email, phone, position, role,
                       company_id, department_id, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [b.employee_code, b.username, await bcrypt.hash(b.password, 10), b.full_name, b.email || null,
     b.phone || null, b.position || null, b.role, intOrNull(b.company_id), intOrNull(b.department_id), b.is_active]
  );
  res.status(201).json(rows[0]);
}));

router.put('/users/:id', requireRole('admin'), ah(async (req, res) => {
  const b = validate(userSchema, req.body);
  await checkUserDup(b, Number(req.params.id));
  await checkUserOrg(b);
  if (Number(req.params.id) === req.user.id && (b.role !== 'admin' || !b.is_active)) {
    throw httpError(400, 'Không thể tự hạ quyền hoặc khóa tài khoản của chính mình');
  }
  const { rowCount } = await query(
    `UPDATE users SET employee_code=$1, username=$2, full_name=$3, email=$4, phone=$5, position=$6, role=$7,
                      company_id=$8, department_id=$9, is_active=$10
      WHERE id=$11`,
    [b.employee_code, b.username, b.full_name, b.email || null, b.phone || null, b.position || null, b.role,
     intOrNull(b.company_id), intOrNull(b.department_id), b.is_active, req.params.id]
  );
  if (!rowCount) throw httpError(404, 'Không tìm thấy người dùng');
  if (b.password) {
    await query('UPDATE users SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(b.password, 10), req.params.id]);
  }
  res.json({ ok: true });
}));

/* ===================== CẤU HÌNH ===================== */
// không bao giờ trả khóa bí mật (secret_*) ra trình duyệt
const publicSettings = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith('secret_') && !k.startsWith('dntt_')));
router.get('/settings', ah(async (req, res) => res.json(publicSettings(await getSettings()))));

router.put('/settings', requireRole('admin'), ah(async (req, res) => {
  const b = validate(
    z.object({
      daily_deadline: z.string().regex(/^\d{2}:\d{2}$/),
      weekly_deadline_day: z.coerce.number().int().min(1).max(7),
      monthly_deadline_day: z.coerce.number().int().min(1).max(28),
      payable_due_days: z.coerce.number().int().min(0).max(365).optional().default(30),
      workload_max_tasks: z.coerce.number().int().min(1).max(200).optional(),
      reminders_enabled: z.union([z.boolean(), z.coerce.number()]).optional().transform((v) => (v === undefined ? undefined : v ? 1 : 0)),
      report_remind_before_min: z.coerce.number().int().min(0).max(600).optional(),
    }),
    req.body
  );
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue;
    await query(
      'INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      [k, String(v)]
    );
  }
  clearSettingsCache();
  res.json(publicSettings(await getSettings()));
}));

module.exports = router;
