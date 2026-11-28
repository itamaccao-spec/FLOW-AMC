/**
 * Phân quyền chi tiết theo chức năng (module) + hành động + phạm vi dữ liệu.
 *  - Quyền mặc định suy ra từ vai trò gốc (nhân viên / trưởng phòng / GĐ công ty / Ban TGĐ / quản trị)
 *  - Cộng thêm quyền từ các nhóm quyền tùy chỉnh gán cho người dùng (bảng roles / user_roles)
 */
const { httpError } = require('./util');

const MODULES = {
  hrm_profile: { label: 'Hồ sơ nhân sự', actions: ['view', 'create', 'edit', 'delete', 'export'] },
  hrm_contract: { label: 'Hợp đồng lao động', actions: ['view', 'create', 'edit', 'delete', 'export'] },
  leave: { label: 'Nghỉ phép', actions: ['view', 'approve', 'edit'] },
  attendance: { label: 'Chấm công', actions: ['view', 'edit', 'import', 'export'] },
  reward: { label: 'Khen thưởng / kỷ luật', actions: ['view', 'create', 'edit', 'delete'] },
  account: { label: 'Tài khoản đăng nhập', actions: ['view', 'create', 'edit'] },
  payables: { label: 'Công nợ phải trả', actions: ['view', 'create', 'edit', 'delete', 'export'] },
  payroll: { label: 'Bảng lương', actions: ['view', 'edit', 'export'] },
  biz_contract: { label: 'Hợp đồng mua / bán (Work+)', actions: ['view', 'create', 'edit', 'delete', 'manage'] },
  fin_report: { label: 'Báo cáo tài chính (Work+)', actions: ['view', 'create', 'delete', 'manage'] },
  asset: { label: 'Tài sản, thiết bị', actions: ['view', 'create', 'edit', 'delete', 'lend', 'audit'] },
  sales: { label: 'Bán hàng (bảng kê hóa đơn bán)', actions: ['view', 'import', 'export', 'cost', 'delete'] },
};
const ACTION_LABEL = { cost: 'Xem giá vốn / lãi gộp', lend: 'Cho mượn / trả', audit: 'Kiểm kê', view: 'Xem', create: 'Thêm', edit: 'Sửa', delete: 'Xóa', export: 'Xuất Excel', approve: 'Duyệt', import: 'Nhập Excel', manage: 'Quản lý mẫu & quy trình duyệt / mẫu báo cáo' };
const SCOPE_RANK = { own: 1, department: 2, company: 3, group: 4 };
const ROLE_SCOPE = { employee: 'own', manager: 'department', company_director: 'company', group_director: 'group', admin: 'group' };

/** Quyền mặc định theo vai trò gốc */
function basePerm(role, module, action) {
  if (role === 'admin') return 'group';
  const sc = ROLE_SCOPE[role];
  const mgr = role !== 'employee';
  switch (module) {
    case 'hrm_profile': case 'hrm_contract': case 'reward':
      return action === 'view' ? sc : null;           // ai cũng xem được hồ sơ của mình; quản lý xem trong phạm vi
    case 'leave':
      if (action === 'view') return sc;
      if (action === 'approve') return mgr ? sc : null;
      return null;
    case 'attendance':
      return action === 'view' || action === 'export' ? (action === 'export' && !mgr ? null : sc) : null;
    case 'biz_contract':
      if (action === 'create') return 'own';
      if (action === 'view') return mgr ? sc : null;                 // quản lý xem hợp đồng trong phạm vi
      if (action === 'manage') return ['group_director'].includes(role) ? 'group' : null;
      return null;
    case 'asset':
      if (action === 'view') return sc;                 // nhân viên: tài sản mình giữ / đang mượn
      // giám đốc công ty / tập đoàn: quản lý tài sản trong phạm vi (xóa: chỉ tập đoàn)
      if (['company_director', 'group_director'].includes(role)) return action === 'delete' && role !== 'group_director' ? null : sc;
      return null;
    case 'fin_report':
      if (['company_director', 'group_director'].includes(role) && ['view', 'create'].includes(action)) return sc;
      if (role === 'group_director' && action === 'manage') return 'group';
      return null;
    case 'sales': // giám đốc công ty / tập đoàn: xem, nhập, xuất, xem giá vốn trong phạm vi; xóa đợt nhập: quản trị / được cấp
      return ['company_director', 'group_director'].includes(role) && action !== 'delete' ? sc : null;
    case 'payables':
      return ['company_director', 'group_director'].includes(role) && ['view', 'export'].includes(action) ? sc : null;
    default:
      return null;
  }
}

/** Trả về phạm vi được phép ('own'|'department'|'company'|'group') hoặc null */
const MODULE_APP = { hrm_profile: 'hrm', hrm_contract: 'hrm', leave: 'hrm', attendance: 'hrm', reward: 'hrm', payroll: 'hrm', payables: 'payables', biz_contract: 'work', fin_report: 'work', asset: 'asset', sales: 'sales' };
function can(user, module, action) {
  let best = basePerm(user.role, module, action);
  const app = MODULE_APP[module];
  if (app && (user.app_admin || []).includes(app)) return 'group';      // quản trị ứng dụng: toàn quyền
  if (app === 'payables' && (user.app_explicit || []).includes('payables') && action !== 'delete'
      && (!best || SCOPE_RANK[best] < SCOPE_RANK.company)) best = 'company';  // thành viên công nợ được cấp

  for (const r of user.custom_roles || []) {
    if ((r.permissions?.[module] || []).includes(action) && (!best || SCOPE_RANK[r.scope] > SCOPE_RANK[best])) best = r.scope;
  }
  // quyền cấp riêng cho tài khoản (màn Phân quyền)
  const own = user.module_perms?.[module]?.[action];
  if (own && SCOPE_RANK[own] && (!best || SCOPE_RANK[own] > SCOPE_RANK[best])) best = own;
  return best;
}
const need = (module, action) => (req, res, next) => (can(req.user, module, action) ? next() : next(httpError(403, `Bạn không có quyền ${ACTION_LABEL[action]?.toLowerCase() || action} ${MODULES[module]?.label.toLowerCase() || module}`)));

/** Điều kiện SQL theo phạm vi (bảng có company_id, department_id, cột người dùng) */
function scopeSql(user, scope, params, cols = {}) {
  const base = scopeSqlBase(user, scope, params, cols);
  if (!scope || base === 'TRUE') return base;
  const { company = 'u.company_id', dept = 'u.department_id' } = cols;
  const ex = [];
  if (user.scope_company_ids?.length) { params.push(user.scope_company_ids); ex.push(`${company} = ANY($${params.length}::int[])`); }
  if (user.scope_department_ids?.length) { params.push(user.scope_department_ids); ex.push(`${dept} = ANY($${params.length}::int[])`); }
  return ex.length ? `(${base} OR ${ex.join(' OR ')})` : base;
}
function scopeSqlBase(user, scope, params, { company = 'u.company_id', dept = 'u.department_id', owner = 'u.id' } = {}) {
  switch (scope) {
    case 'group': return 'TRUE';
    case 'company': params.push(user.company_id); return `${company} = $${params.length}`;
    case 'department': params.push(user.department_id, user.id); return `(${dept} = $${params.length - 1} OR ${owner} = $${params.length})`;
    case 'own': params.push(user.id); return `${owner} = $${params.length}`;
    default: return 'FALSE';
  }
}
/** Kiểm tra 1 đối tượng (của target {id, company_id, department_id}) có nằm trong phạm vi */
function inScope(user, scope, target) {
  if (!scope || !target) return false;
  if (scope === 'group') return true;
  if ((user.scope_company_ids || []).includes(target.company_id) || (user.scope_department_ids || []).includes(target.department_id)) return true;
  if (scope === 'company') return target.company_id === user.company_id;
  if (scope === 'department') return target.department_id === user.department_id || target.id === user.id;
  return target.id === user.id;
}
function permSummary(user) {
  const out = {};
  for (const m of Object.keys(MODULES)) {
    out[m] = {};
    for (const a of MODULES[m].actions) { const s = can(user, m, a); if (s) out[m][a] = s; }
  }
  return out;
}

/** Vai trò gốc cao nhất được phép cấp khi tạo / sửa tài khoản */
const GRANT_BY_SCOPE = { group: 'company_director', company: 'manager', department: 'employee' };
function maxGrant(user) {
  if (user.role === 'admin') return 'admin';
  const RANK = { employee: 1, manager: 2, company_director: 3, group_director: 4, admin: 5 };
  const cands = [];
  const sc = can(user, 'account', 'create') || can(user, 'account', 'edit');
  if (sc && GRANT_BY_SCOPE[sc]) cands.push(GRANT_BY_SCOPE[sc]);
  // cấp quản lý luôn được cấp vai trò thấp hơn mình
  const lower = Object.keys(RANK).filter((r) => RANK[r] === RANK[user.role] - 1)[0];
  if (lower) cands.push(lower);
  return cands.sort((a, b) => RANK[b] - RANK[a])[0] || null;
}

module.exports = { basePerm, MODULE_APP, maxGrant, MODULES, ACTION_LABEL, SCOPE_RANK, can, need, scopeSql, inScope, permSummary };
