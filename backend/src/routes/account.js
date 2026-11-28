/**
 * Tài khoản & phân quyền (kiểu Base Account)
 *  - Ứng dụng: ai được vào ứng dụng nào (mặc định tất cả / thành viên / nhóm / chặn), quản trị ứng dụng
 *  - Thành viên: cấp quyền ứng dụng, phạm vi công ty / phòng ban được xem thêm, nhóm, IP, khóa / mở, đặt mật khẩu
 *  - Nhóm người dùng, lịch sử đăng nhập
 */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, ROLE_LABEL } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');

router.use(requireAuth);
const isAdmin = (u) => u.role === 'admin';
const adminOnly = (req, res, next) => (isAdmin(req.user) ? next() : next(httpError(403, 'Chỉ quản trị hệ thống được thao tác')));
/** Quản trị hệ thống hoặc quản trị của ứng dụng :code */
const appAdmin = (req, res, next) => (isAdmin(req.user) || (req.user.app_admin || []).includes(req.params.code)
  ? next() : next(httpError(403, 'Bạn không phải quản trị ứng dụng này')));
const ids = z.array(z.coerce.number().int().positive()).default([]);

/* ---------- Ứng dụng ---------- */
router.get('/apps', ah(async (req, res) => {
  const { rows } = await query(
    `SELECT a.*,
       (SELECT COUNT(*)::int FROM app_members m WHERE m.app_code = a.code AND m.access = 'allow') AS member_count,
       (SELECT COUNT(*)::int FROM app_members m WHERE m.app_code = a.code AND m.access = 'deny') AS deny_count,
       COALESCE((SELECT json_agg(json_build_object('id', u.id, 'full_name', u.full_name) ORDER BY u.full_name)
          FROM app_members m JOIN users u ON u.id = m.user_id WHERE m.app_code = a.code AND m.is_admin), '[]') AS admins,
       COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name)) FROM app_groups ag JOIN user_groups g ON g.id = ag.group_id
          WHERE ag.app_code = a.code), '[]') AS groups
     FROM apps a ORDER BY a.sort_order`);
  res.json(rows.map((r) => ({ ...r, can_manage: isAdmin(req.user) || (req.user.app_admin || []).includes(r.code) })));
}));

router.put('/apps/:code', adminOnly, ah(async (req, res) => {
  const b = validate(z.object({ default_all: z.boolean() }), req.body);
  const { rowCount } = await query('UPDATE apps SET default_all = $1 WHERE code = $2', [b.default_all, req.params.code]);
  if (!rowCount) throw httpError(404, 'Không tìm thấy ứng dụng');
  res.json({ ok: true });
}));

router.get('/apps/:code/members', appAdmin, ah(async (req, res) => {
  const { rows } = await query(
    `SELECT m.user_id, m.access, m.is_admin, u.full_name, u.username, u.position, u.is_active,
            c.name AS company_name, d.name AS department_name
       FROM app_members m JOIN users u ON u.id = m.user_id
       LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
      WHERE m.app_code = $1 ORDER BY m.is_admin DESC, m.access, u.full_name`, [req.params.code]);
  res.json(rows);
}));

/** Thêm / cập nhật thành viên ứng dụng hàng loạt */
router.put('/apps/:code/members', appAdmin, ah(async (req, res) => {
  const b = validate(z.object({ user_ids: ids, access: z.enum(['allow', 'deny']).default('allow'), is_admin: z.boolean().default(false) }), req.body);
  if (b.is_admin && !isAdmin(req.user)) throw httpError(403, 'Chỉ quản trị hệ thống được chỉ định quản trị ứng dụng');
  for (const uid of b.user_ids) {
    await query(
      `INSERT INTO app_members(app_code, user_id, access, is_admin) VALUES ($1,$2,$3,$4)
       ON CONFLICT (app_code, user_id) DO UPDATE SET access = EXCLUDED.access, is_admin = EXCLUDED.is_admin`,
      [req.params.code, uid, b.access, b.access === 'allow' && b.is_admin]);
  }
  res.json({ ok: true });
}));
router.delete('/apps/:code/members/:uid(\\d+)', appAdmin, ah(async (req, res) => {
  await query('DELETE FROM app_members WHERE app_code = $1 AND user_id = $2', [req.params.code, req.params.uid]);
  res.json({ ok: true });
}));
router.put('/apps/:code/groups', adminOnly, ah(async (req, res) => {
  const b = validate(z.object({ group_ids: ids }), req.body);
  await tx(async (c) => {
    await c.query('DELETE FROM app_groups WHERE app_code = $1', [req.params.code]);
    for (const g of b.group_ids) await c.query('INSERT INTO app_groups(app_code, group_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.code, g]);
  });
  res.json({ ok: true });
}));

/* ---------- Thành viên ---------- */
router.get('/members', adminOnly, ah(async (req, res) => {
  const tab = req.query.tab || 'all';
  const params = [];
  const where = [];
  if (tab === 'disabled') where.push('NOT u.is_active'); else where.push('u.is_active');
  if (tab === 'admins') where.push(`(u.role = 'admin' OR EXISTS (SELECT 1 FROM app_members m WHERE m.user_id = u.id AND m.is_admin))`);
  if (tab === 'online') where.push(`u.last_seen_at > NOW() - INTERVAL '5 minutes'`);
  if (tab === 'locked') where.push('u.locked_until > NOW()');
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  if (req.query.group_id) { params.push(req.query.group_id); where.push(`EXISTS (SELECT 1 FROM user_group_members gm WHERE gm.user_id = u.id AND gm.group_id = $${params.length})`); }
  if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(u.full_name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.employee_code ILIKE $${params.length})`); }
  const { rows } = await query(
    `SELECT u.id, u.employee_code, u.username, u.full_name, u.email, u.phone, u.position, u.role, u.is_active,
            u.company_id, u.department_id, u.last_login_at, u.last_seen_at, u.allowed_ips, u.totp_enabled,
            (u.locked_until > NOW()) AS locked, u.locked_until, u.failed_logins,
            c.name AS company_name, d.name AS department_name,
            COALESCE((SELECT json_agg(json_build_object('app', m.app_code, 'access', m.access, 'is_admin', m.is_admin)) FROM app_members m WHERE m.user_id = u.id), '[]') AS app_members,
            COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name)) FROM user_group_members gm JOIN user_groups g ON g.id = gm.group_id WHERE gm.user_id = u.id), '[]') AS groups,
            (SELECT COUNT(*)::int FROM user_scopes s WHERE s.user_id = u.id) AS scope_count
       FROM users u LEFT JOIN companies c ON c.id = u.company_id LEFT JOIN departments d ON d.id = u.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY u.full_name`, params);
  // ứng dụng thực tế được dùng
  const apps = (await query('SELECT code, default_all FROM apps ORDER BY sort_order')).rows;
  const grp = (await query('SELECT ag.app_code, gm.user_id FROM app_groups ag JOIN user_group_members gm ON gm.group_id = ag.group_id')).rows;
  const counts = (await query(`SELECT
      COUNT(*) FILTER (WHERE is_active)::int AS all,
      COUNT(*) FILTER (WHERE NOT is_active)::int AS disabled,
      COUNT(*) FILTER (WHERE locked_until > NOW())::int AS locked,
      COUNT(*) FILTER (WHERE is_active AND last_seen_at > NOW() - INTERVAL '5 minutes')::int AS online,
      COUNT(*) FILTER (WHERE is_active AND (role = 'admin' OR EXISTS (SELECT 1 FROM app_members m WHERE m.user_id = users.id AND m.is_admin)))::int AS admins
    FROM users`)).rows[0];
  res.json({
    counts,
    rows: rows.map((u) => ({ ...u, role_label: ROLE_LABEL[u.role], apps: effectiveApps(u, apps, grp) })),
  });
}));

function effectiveApps(u, apps, grp) {
  if (u.role === 'admin') return apps.map((a) => a.code);
  return apps.filter((a) => {
    const m = u.app_members.find((x) => x.app === a.code);
    if (m?.access === 'deny') return false;
    return a.default_all || m?.access === 'allow' || grp.some((g) => g.app_code === a.code && g.user_id === u.id);
  }).map((a) => a.code);
}

/** Danh mục để phân quyền khi tạo / sửa người dùng: ứng dụng, nhóm quyền chức năng, nhóm người dùng */
router.get('/access-meta', adminOnly, ah(async (req, res) => {
  const { MODULES, ACTION_LABEL } = require('../lib/perm');
  const [apps, roles, groups] = await Promise.all([
    query('SELECT code, name, icon, default_all FROM apps ORDER BY sort_order'),
    query('SELECT id, name, description, scope, permissions, is_system FROM roles ORDER BY is_system DESC, name'),
    query('SELECT id, name FROM user_groups ORDER BY name'),
  ]);
  res.json({ apps: apps.rows, roles: roles.rows, groups: groups.rows, modules: MODULES, actions: ACTION_LABEL });
}));

/** Danh mục chức năng (tự lấy từ MODULES – chức năng mới tự hiện) + quyền mặc định theo vai trò */
function moduleMeta(role) {
  const { MODULES, ACTION_LABEL, MODULE_APP, basePerm } = require('../lib/perm');
  return {
    actions: ACTION_LABEL,
    list: Object.entries(MODULES).map(([code, m]) => ({
      code, label: m.label, app: MODULE_APP[code] || null, actions: m.actions,
      base: Object.fromEntries(m.actions.map((a) => [a, basePerm(role, code, a)]).filter(([, v]) => v)),
    })),
  };
}

router.get('/users/:id(\\d+)/access', adminOnly, ah(async (req, res) => {
  const uid = req.params.id;
  const [u, apps, members, groups, uroles, scopes] = await Promise.all([
    query('SELECT id, full_name, role, company_id, department_id, allowed_ips, module_perms FROM users WHERE id = $1', [uid]),
    query('SELECT code, name, icon, default_all FROM apps ORDER BY sort_order'),
    query('SELECT app_code, access, is_admin FROM app_members WHERE user_id = $1', [uid]),
    query('SELECT group_id FROM user_group_members WHERE user_id = $1', [uid]),
    query('SELECT role_id FROM user_roles WHERE user_id = $1', [uid]),
    query(`SELECT s.company_id, s.department_id, c.name AS company_name, d.name AS department_name
             FROM user_scopes s LEFT JOIN companies c ON c.id = s.company_id LEFT JOIN departments d ON d.id = s.department_id
            WHERE s.user_id = $1 ORDER BY s.id`, [uid]),
  ]);
  if (!u.rows[0]) throw httpError(404, 'Không tìm thấy người dùng');
  res.json({
    user: u.rows[0],
    apps: apps.rows.map((a) => {
      const m = members.rows.find((x) => x.app_code === a.code);
      return { ...a, access: m?.access || 'default', is_admin: !!m?.is_admin };
    }),
    group_ids: groups.rows.map((g) => g.group_id),
    role_ids: uroles.rows.map((r) => r.role_id),
    scopes: scopes.rows,
    module_perms: u.rows[0].module_perms || {},
    modules: moduleMeta(u.rows[0].role),
  });
}));

router.put('/users/:id(\\d+)/access', adminOnly, ah(async (req, res) => {
  const b = validate(z.object({
    apps: z.array(z.object({ code: z.string(), access: z.enum(['default', 'allow', 'deny']), is_admin: z.boolean().default(false) })).optional(),
    group_ids: ids.optional(),
    role_ids: z.array(z.coerce.number().int().positive()).optional(), // không gửi = giữ nguyên
    scopes: z.array(z.object({ company_id: z.coerce.number().int().nullable().optional(), department_id: z.coerce.number().int().nullable().optional() })).optional(),
    allowed_ips: z.string().max(1000).nullable().optional(),
    module_perms: z.record(z.string(), z.record(z.string(), z.enum(['own', 'department', 'company', 'group']))).optional(),
  }), req.body);
  const uid = Number(req.params.id);
  if (b.module_perms) {
    const { MODULES } = require('../lib/perm');
    b.module_perms = Object.fromEntries(Object.entries(b.module_perms).filter(([m]) => MODULES[m])
      .map(([m, acts]) => [m, Object.fromEntries(Object.entries(acts).filter(([a]) => MODULES[m].actions.includes(a)))])
      .filter(([, acts]) => Object.keys(acts).length));
  }
  await tx(async (c) => {
    if (b.apps) {
      for (const a of b.apps) {
        if (a.access === 'default' && !a.is_admin) await c.query('DELETE FROM app_members WHERE app_code = $1 AND user_id = $2', [a.code, uid]);
        else await c.query(`INSERT INTO app_members(app_code, user_id, access, is_admin) VALUES ($1,$2,$3,$4)
             ON CONFLICT (app_code, user_id) DO UPDATE SET access = EXCLUDED.access, is_admin = EXCLUDED.is_admin`,
          [a.code, uid, a.access === 'deny' ? 'deny' : 'allow', a.access !== 'deny' && a.is_admin]);
      }
    }
    if (b.group_ids) {
      await c.query('DELETE FROM user_group_members WHERE user_id = $1', [uid]);
      for (const g of b.group_ids) await c.query('INSERT INTO user_group_members(group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [g, uid]);
    }
    if (b.role_ids) {
      await c.query('DELETE FROM user_roles WHERE user_id = $1', [uid]);
      for (const r of b.role_ids) await c.query('INSERT INTO user_roles(user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid, r]);
    }
    if (b.scopes) {
      await c.query('DELETE FROM user_scopes WHERE user_id = $1', [uid]);
      for (const s of b.scopes) {
        if (!s.company_id && !s.department_id) continue;
        await c.query('INSERT INTO user_scopes(user_id, company_id, department_id) VALUES ($1,$2,$3)', [uid, s.department_id ? null : s.company_id, s.department_id || null]);
      }
    }
    if (b.allowed_ips !== undefined) await c.query('UPDATE users SET allowed_ips = $1 WHERE id = $2', [b.allowed_ips?.trim() || null, uid]);
    if (b.module_perms) await c.query('UPDATE users SET module_perms = $1 WHERE id = $2', [JSON.stringify(b.module_perms), uid]);
  });
  res.json({ ok: true });
}));

router.post('/users/:id(\\d+)/active', adminOnly, ah(async (req, res) => {
  const b = validate(z.object({ is_active: z.boolean() }), req.body);
  if (Number(req.params.id) === req.user.id) throw httpError(400, 'Không thể tự khóa tài khoản của chính mình');
  await query('UPDATE users SET is_active = $1 WHERE id = $2', [b.is_active, req.params.id]);
  res.json({ ok: true });
}));
router.post('/users/:id(\\d+)/unlock', adminOnly, ah(async (req, res) => {
  await query('UPDATE users SET failed_logins = 0, lock_count = 0, locked_until = NULL WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));
router.post('/users/:id(\\d+)/reset-mfa', adminOnly, ah(async (req, res) => {
  await query('UPDATE users SET totp_secret = NULL, totp_enabled = FALSE, totp_last_step = NULL WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));
router.get('/guard', adminOnly, (req, res) => res.json(require('../lib/guard').status()));
router.post('/guard/unban', adminOnly, (req, res) => { require('../lib/guard').unban(String(req.body?.ip || '')); res.json({ ok: true }); });
router.post('/users/:id(\\d+)/password', adminOnly, ah(async (req, res) => {
  const b = validate(z.object({ password: z.string().min(8, 'tối thiểu 8 ký tự').max(200) }), req.body);
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(b.password, 10), req.params.id]);
  res.json({ ok: true });
}));

/* ---------- Nhóm người dùng ---------- */
router.get('/groups', ah(async (req, res) => {
  const { rows } = await query(
    `SELECT g.*, COALESCE((SELECT json_agg(json_build_object('id', u.id, 'full_name', u.full_name) ORDER BY u.full_name)
               FROM user_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = g.id), '[]') AS members,
            COALESCE((SELECT array_agg(ag.app_code) FROM app_groups ag WHERE ag.group_id = g.id), '{}') AS apps
       FROM user_groups g ORDER BY g.name`);
  res.json(rows);
}));
const groupSchema = z.object({
  name: z.string().trim().min(1).max(255),
  handle: z.string().trim().max(60).regex(/^[a-z0-9._-]*$/i, 'chỉ gồm chữ không dấu, số, . _ -').optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
  user_ids: ids.optional(),
  apps: z.array(z.string()).optional(),
});
async function saveGroup(c, gid, b) {
  if (b.user_ids) {
    await c.query('DELETE FROM user_group_members WHERE group_id = $1', [gid]);
    for (const u of b.user_ids) await c.query('INSERT INTO user_group_members(group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [gid, u]);
  }
  if (b.apps) {
    await c.query('DELETE FROM app_groups WHERE group_id = $1', [gid]);
    for (const a of b.apps) await c.query('INSERT INTO app_groups(app_code, group_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [a, gid]);
  }
}
router.post('/groups', adminOnly, ah(async (req, res) => {
  const b = validate(groupSchema, req.body);
  const id = await tx(async (c) => {
    const { rows } = await c.query('INSERT INTO user_groups(name, handle, description, created_by) VALUES ($1,$2,$3,$4) RETURNING id',
      [b.name, b.handle || null, b.description || null, req.user.id]);
    await saveGroup(c, rows[0].id, b);
    return rows[0].id;
  });
  res.status(201).json({ id });
}));
router.put('/groups/:id(\\d+)', adminOnly, ah(async (req, res) => {
  const b = validate(groupSchema, req.body);
  await tx(async (c) => {
    const { rowCount } = await c.query('UPDATE user_groups SET name=$1, handle=$2, description=$3 WHERE id=$4', [b.name, b.handle || null, b.description || null, req.params.id]);
    if (!rowCount) throw httpError(404, 'Không tìm thấy nhóm');
    await saveGroup(c, req.params.id, b);
  });
  res.json({ ok: true });
}));
router.delete('/groups/:id(\\d+)', adminOnly, ah(async (req, res) => {
  await query('DELETE FROM user_groups WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- Lịch sử đăng nhập ---------- */
router.get('/login-log', adminOnly, ah(async (req, res) => {
  const params = [];
  const where = ['TRUE'];
  if (req.query.user_id) { params.push(req.query.user_id); where.push(`l.user_id = $${params.length}`); }
  if (req.query.failed === '1') where.push('NOT l.success');
  params.push(Math.min(Number(req.query.limit) || 200, 1000));
  const { rows } = await query(
    `SELECT l.*, u.full_name FROM login_log l LEFT JOIN users u ON u.id = l.user_id
      WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC LIMIT $${params.length}`, params);
  res.json(rows);
}));

module.exports = router;
