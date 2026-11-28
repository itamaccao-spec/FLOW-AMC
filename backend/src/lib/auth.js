const jwt = require('jsonwebtoken');
const { query } = require('../db');

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 16) {
  console.warn('[auth] CẢNH BÁO: JWT_SECRET chưa được đặt hoặc quá ngắn!');
}

/** Thứ bậc vai trò - số càng lớn quyền càng cao */
const ROLE_RANK = { employee: 1, manager: 2, company_director: 3, group_director: 4, admin: 5 };
const ROLE_LABEL = {
  employee: 'Nhân viên',
  manager: 'Trưởng phòng',
  company_director: 'Giám đốc công ty',
  group_director: 'Ban TGĐ Tập đoàn',
  admin: 'Quản trị hệ thống',
};

/** remember = "Ghi nhớ đăng nhập": phiên dài (mặc định 30 ngày) */
function signToken(user, remember = false) {
  return jwt.sign({ uid: user.id, role: user.role }, SECRET, {
    expiresIn: remember ? (process.env.JWT_REMEMBER_EXPIRES_IN || '30d') : (process.env.JWT_EXPIRES_IN || '12h'),
  });
}

/** Middleware: bắt buộc đăng nhập, nạp req.user từ DB (để quyền luôn mới nhất) */
async function requireAuth(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Chưa đăng nhập' });
    let payload;
    try {
      payload = jwt.verify(token, SECRET);
    } catch {
      return res.status(401).json({ error: 'Phiên đăng nhập hết hạn, vui lòng đăng nhập lại' });
    }
    const { rows } = await query(
      `SELECT u.id, u.username, u.full_name, u.employee_code, u.email, u.position, u.role,
              u.company_id, u.department_id, u.is_active,
              c.name AS company_name, d.name AS department_name,
              (SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'scope', r.scope, 'permissions', r.permissions))
                 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS custom_roles,
              COALESCE((SELECT array_agg(DISTINCT s.company_id) FROM user_scopes s WHERE s.user_id = u.id AND s.company_id IS NOT NULL), '{}') AS scope_company_ids,
              COALESCE((SELECT array_agg(DISTINCT s.department_id) FROM user_scopes s WHERE s.user_id = u.id AND s.department_id IS NOT NULL), '{}') AS scope_department_ids,
              COALESCE((SELECT array_agg(a.code ORDER BY a.sort_order) FROM apps a
                 WHERE u.role = 'admin' OR (
                   NOT EXISTS (SELECT 1 FROM app_members m WHERE m.app_code = a.code AND m.user_id = u.id AND m.access = 'deny')
                   AND (a.default_all
                        OR EXISTS (SELECT 1 FROM app_members m WHERE m.app_code = a.code AND m.user_id = u.id AND m.access = 'allow')
                        OR EXISTS (SELECT 1 FROM app_groups g JOIN user_group_members gm ON gm.group_id = g.group_id
                                    WHERE g.app_code = a.code AND gm.user_id = u.id)))), '{}') AS apps,
              COALESCE((SELECT array_agg(a.code) FROM apps a WHERE
                   EXISTS (SELECT 1 FROM app_members m WHERE m.app_code = a.code AND m.user_id = u.id AND m.access = 'allow')
                   OR EXISTS (SELECT 1 FROM app_groups g JOIN user_group_members gm ON gm.group_id = g.group_id
                               WHERE g.app_code = a.code AND gm.user_id = u.id)), '{}') AS app_explicit,
              COALESCE((SELECT array_agg(m.app_code) FROM app_members m WHERE m.user_id = u.id AND m.is_admin AND m.access = 'allow'), '{}') AS app_admin,
              u.allowed_ips, u.module_perms
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.id = $1`,
      [payload.uid]
    );
    const user = rows[0];
    if (!user || !user.is_active) return res.status(401).json({ error: 'Tài khoản không còn hiệu lực' });
    user.custom_roles = user.custom_roles || [];
    if (user.allowed_ips && user.role !== 'admin') {
      const ips = user.allowed_ips.split(/[\s,;]+/).filter(Boolean);
      const ip = String(req.ip || '').replace(/^::ffff:/, '');
      if (ips.length && !ips.includes(ip)) return res.status(403).json({ error: 'Tài khoản không được phép truy cập từ địa chỉ IP này' });
    }
    // ai đang online: lần hoạt động cuối + IP, thiết bị, trang đang xem (header X-Page do giao diện gửi)
    let page = null;
    try { page = req.get('X-Page') ? decodeURIComponent(req.get('X-Page')).slice(0, 200) : null; } catch { page = null; }
    query(`UPDATE users SET last_seen_at = NOW(), last_ip = $2, last_ua = $3, last_page = COALESCE($4, last_page)
            WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '30 seconds' OR ($4::text IS NOT NULL AND last_page IS DISTINCT FROM $4))`,
    [user.id, String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').slice(0, 64), String(req.get('user-agent') || '').slice(0, 300), page]).catch(() => {});
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

/** Middleware: yêu cầu vai trò tối thiểu */
const requireRole = (minRole) => (req, res, next) => {
  if (ROLE_RANK[req.user.role] >= ROLE_RANK[minRole]) return next();
  return res.status(403).json({ error: 'Bạn không có quyền thực hiện thao tác này' });
};

/** Middleware: user phải được cấp quyền dùng ứng dụng (Tài khoản & phân quyền) */
const APP_NAME = { report: 'Báo cáo công việc', work: 'Công việc & dự án', hrm: 'Nhân sự', payables: 'Công nợ', office: 'Office', asset: 'Tài sản', sales: 'Bán hàng' };
function hasApp(user, app) {
  if (user.role === 'admin') return true;
  if ((user.apps || []).includes(app)) return true;
  // tương thích: người đã có quyền công nợ qua vai trò / nhóm quyền vẫn dùng được
  if (app === 'payables') return !!require('./perm').can(user, 'payables', 'view');
  if (app === 'sales') return !!require('./perm').can(user, 'sales', 'view'); // giám đốc / người được cấp quyền Bán hàng
  return false;
}
const requireApp = (app) => (req, res, next) => (hasApp(req.user, app) ? next()
  : res.status(403).json({ error: `Bạn chưa được cấp quyền dùng ứng dụng ${APP_NAME[app] || app}` }));

/** Phạm vi mở rộng (công ty / phòng ban được cấp thêm) */
function extraScope(user, a, params) {
  const out = [];
  if (user.scope_company_ids?.length) { params.push(user.scope_company_ids); out.push(`${a}company_id = ANY($${params.length}::int[])`); }
  if (user.scope_department_ids?.length) { params.push(user.scope_department_ids); out.push(`${a}department_id = ANY($${params.length}::int[])`); }
  return out;
}
function inExtra(user, companyId, departmentId) {
  return (user.scope_company_ids || []).includes(companyId) || (departmentId != null && (user.scope_department_ids || []).includes(departmentId));
}

/**
 * Phạm vi dữ liệu người dùng được xem.
 * Trả về điều kiện SQL áp dụng cho bảng có cột company_id / department_id / user_id.
 *   - admin, group_director : toàn tập đoàn
 *   - company_director      : công ty của mình
 *   - manager               : phòng ban của mình
 *   - employee              : chỉ dữ liệu của mình
 * @param alias   tiền tố bảng, vd 'r'
 * @param userCol tên cột chủ sở hữu (user_id / assignee_id)
 * @param params  mảng tham số SQL sẽ được push thêm
 */
function scopeWhere(user, alias, params, userCol = 'user_id') {
  const a = alias ? `${alias}.` : '';
  const base = scopeWhereBase(user, a, params, userCol);
  if (base === 'TRUE') return base;
  const ex = extraScope(user, a, params);
  return ex.length ? `(${base} OR ${ex.join(' OR ')})` : base;
}
function scopeWhereBase(user, a, params, userCol) {
  switch (user.role) {
    case 'admin':
    case 'group_director':
      return 'TRUE';
    case 'company_director':
      params.push(user.company_id);
      return `${a}company_id = $${params.length}`;
    case 'manager':
      params.push(user.department_id);
      params.push(user.id);
      return `(${a}department_id = $${params.length - 1} OR ${a}${userCol} = $${params.length})`;
    default:
      params.push(user.id);
      return `${a}${userCol} = $${params.length}`;
  }
}

/** Kiểm tra user có quyền "quản lý" một đối tượng thuộc (company_id, department_id) */
function canManage(user, companyId, departmentId) {
  if (user.role === 'admin' || user.role === 'group_director') return true;
  if (inExtra(user, companyId, departmentId)) return true;
  if (user.role === 'company_director') return user.company_id === companyId;
  if (user.role === 'manager') return user.department_id === departmentId;
  return false;
}

/** Kiểm tra user có quyền xem dữ liệu của ownerId thuộc (companyId, departmentId) */
function canView(user, ownerId, companyId, departmentId) {
  return user.id === ownerId || canManage(user, companyId, departmentId);
}

module.exports = { requireApp, hasApp, extraScope, inExtra, APP_NAME, signToken, requireAuth, requireRole, scopeWhere, canManage, canView, ROLE_RANK, ROLE_LABEL };
