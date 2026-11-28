/**
 * Dự án: thông tin, thành viên (quản lý / thành viên / người xem), giai đoạn, tiến độ
 *  - Ai thấy dự án: thành viên, người quản lý dự án, cấp quản lý theo phạm vi công ty/phòng ban, admin/Ban TGĐ
 *  - Ai tạo: Trưởng phòng trở lên
 *  - Ai sửa: quản lý dự án, người tạo, cấp quản lý phạm vi
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireRole, canManage } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('work'));

const STATUS = { planning: 'Lên kế hoạch', active: 'Đang thực hiện', on_hold: 'Tạm dừng', done: 'Hoàn thành', cancelled: 'Đã hủy' };
const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null);
const idOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);

async function loadProject(id) {
  const { rows } = await query(
    `SELECT p.*, m.full_name AS manager_name, c.name AS company_name, d.name AS department_name
       FROM projects p LEFT JOIN users m ON m.id = p.manager_id
       LEFT JOIN companies c ON c.id = p.company_id LEFT JOIN departments d ON d.id = p.department_id
      WHERE p.id = $1`, [id]);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy dự án');
  return rows[0];
}
async function roleIn(user, p) {
  if (p.manager_id === user.id) return 'manager';
  const r = (await query('SELECT role FROM project_members WHERE project_id=$1 AND user_id=$2', [p.id, user.id])).rows[0];
  if (r) return r.role;
  if (['admin', 'group_director'].includes(user.role)) return 'admin';
  if (canManage(user, p.company_id, p.department_id)) return 'admin';
  return null;
}
const canEditProject = (role, user, p) => role === 'manager' || role === 'admin' || p.created_by === user.id;

const projectStats = `
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.parent_id IS NULL AND t.status <> 'cancelled') AS task_count,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.parent_id IS NULL AND t.status = 'done') AS done_count,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status IN ('todo','in_progress','review') AND t.due_date < CURRENT_DATE) AS overdue_count,
  (SELECT COALESCE(ROUND(SUM(t.weight * CASE WHEN t.status='done' THEN 100 ELSE t.progress END)::numeric / NULLIF(SUM(t.weight),0)), 0)
     FROM tasks t WHERE t.project_id = p.id AND t.parent_id IS NULL AND t.status <> 'cancelled') AS progress,
  (SELECT COUNT(*) FROM project_members pm WHERE pm.project_id = p.id) AS member_count`;

router.get('/', ah(async (req, res) => {
  const u = req.user;
  const params = [u.id];
  let scope = `(p.manager_id = $1 OR p.created_by = $1 OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $1)`;
  if (['admin', 'group_director'].includes(u.role)) scope += ' OR TRUE';
  else if (u.role === 'company_director') { params.push(u.company_id); scope += ` OR p.company_id = $${params.length}`; }
  else if (u.role === 'manager') { params.push(u.department_id); scope += ` OR p.department_id = $${params.length}`; }
  if (u.scope_company_ids?.length) { params.push(u.scope_company_ids); scope += ` OR p.company_id = ANY($${params.length}::int[])`; }
  if (u.scope_department_ids?.length) { params.push(u.scope_department_ids); scope += ` OR p.department_id = ANY($${params.length}::int[])`; }
  scope += ')';
  const where = [scope];
  if (req.query.status === 'open') where.push(`p.status IN ('planning','active','on_hold')`);
  else if (req.query.status) { params.push(req.query.status); where.push(`p.status = $${params.length}`); }
  if (req.query.kind) { params.push(req.query.kind); where.push(`p.kind = $${params.length}`); }
  if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(p.name ILIKE $${params.length} OR p.code ILIKE $${params.length})`); }
  const { rows } = await query(
    `SELECT p.*, m.full_name AS manager_name, c.name AS company_name, d.name AS department_name, ${projectStats}
       FROM projects p LEFT JOIN users m ON m.id = p.manager_id
       LEFT JOIN companies c ON c.id = p.company_id LEFT JOIN departments d ON d.id = p.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END, p.end_date NULLS LAST, p.id DESC`,
    params
  );
  res.json(rows.map((r) => ({ ...r, status_label: STATUS[r.status] })));
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProject(req.params.id);
  const role = await roleIn(req.user, p);
  if (!role) throw httpError(403, 'Bạn không thuộc dự án này');
  const stats = (await query(`SELECT ${projectStats} FROM projects p WHERE p.id=$1`, [p.id])).rows[0];
  const members = (await query(
    `SELECT pm.user_id AS id, pm.role, u.full_name, u.position, d.name AS department_name,
            (SELECT COUNT(*) FROM tasks t WHERE t.project_id = $1 AND t.assignee_id = u.id AND t.status IN ('todo','in_progress','review')) AS open_tasks
       FROM project_members pm JOIN users u ON u.id = pm.user_id LEFT JOIN departments d ON d.id = u.department_id
      WHERE pm.project_id = $1 ORDER BY CASE pm.role WHEN 'manager' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, u.full_name`, [p.id])).rows;
  const phases = (await query(
    `SELECT ph.*,
            (SELECT COUNT(*) FROM tasks t WHERE t.phase_id = ph.id AND t.parent_id IS NULL AND t.status <> 'cancelled') AS task_count,
            (SELECT COALESCE(ROUND(AVG(CASE WHEN t.status='done' THEN 100 ELSE t.progress END)), 0) FROM tasks t WHERE t.phase_id = ph.id AND t.parent_id IS NULL AND t.status <> 'cancelled') AS progress
       FROM project_phases ph WHERE ph.project_id = $1 ORDER BY ph.sort_order, ph.start_date NULLS LAST, ph.id`, [p.id])).rows;
  const groups = (await query(
    `SELECT g.*, (SELECT COUNT(*)::int FROM tasks t WHERE t.group_id = g.id AND t.parent_id IS NULL) AS task_count
       FROM task_groups g WHERE g.project_id = $1 ORDER BY g.sort_order, g.id`, [p.id])).rows;
  const byStatus = (await query(`SELECT status, COUNT(*) AS n FROM tasks WHERE project_id=$1 GROUP BY status`, [p.id])).rows;
  res.json({
    ...p, ...stats, status_label: STATUS[p.status], members, phases, groups,
    by_status: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
    my_role: role,
    settings: { ...SETTING_DEFAULTS, ...(p.settings || {}) },
    goals: await goalList(p.id),
    permissions: { edit: canEditProject(role, req.user, p), add_task: role !== 'viewer' },
  });
}));

const projectSchema = z.object({
  code: z.string().trim().max(30).optional().nullable(),
  name: z.string().trim().min(1).max(255),
  description: z.string().max(20000).optional().nullable(),
  company_id: idOpt,
  department_id: idOpt,
  manager_id: idOpt,
  start_date: dateOpt,
  end_date: dateOpt,
  status: z.enum(['planning', 'active', 'on_hold', 'done', 'cancelled']).default('active'),
  kind: z.enum(['project', 'department']).default('project'),
  block: z.string().trim().max(255).optional().nullable(),
  groups: z.array(z.string().trim().min(1).max(255)).max(50).optional(),
  members: z.array(z.object({ user_id: z.coerce.number().int(), role: z.enum(['manager', 'member', 'viewer']).default('member') })).max(200).optional(),
  phases: z.array(z.object({ name: z.string().trim().min(1).max(255), start_date: dateOpt, end_date: dateOpt })).max(50).optional(),
});

async function saveMembers(c, projectId, members, actor, name) {
  const old = (await c.query('SELECT user_id FROM project_members WHERE project_id=$1', [projectId])).rows.map((r) => r.user_id);
  await c.query('DELETE FROM project_members WHERE project_id=$1', [projectId]);
  for (const m of members) {
    await c.query('INSERT INTO project_members(project_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role',
      [projectId, m.user_id, m.role]);
  }
  const added = members.map((m) => m.user_id).filter((x) => !old.includes(x) && x !== actor.id);
  if (added.length) await notify(added, `${actor.full_name} thêm bạn vào dự án: ${name}`, `/projects/${projectId}`, c);
}

router.post('/', requireRole('manager'), ah(async (req, res) => {
  const b = validate(projectSchema, req.body);
  if (b.start_date && b.end_date && b.end_date < b.start_date) throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
  const companyId = b.company_id || req.user.company_id;
  const deptId = b.department_id || (req.user.role === 'manager' ? req.user.department_id : null);
  const managerId = b.manager_id || req.user.id;
  const id = await tx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO projects(code, name, description, company_id, department_id, manager_id, start_date, end_date, status, created_by, kind, block)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [b.code || null, b.name, b.description || null, companyId, deptId, managerId, b.start_date, b.end_date, b.status, req.user.id, b.kind, b.block || null]
    );
    const pid = rows[0].id;
    let gi = 0;
    for (const g of b.groups || []) await c.query('INSERT INTO task_groups(project_id, name, sort_order) VALUES ($1,$2,$3)', [pid, g, gi++]);
    const members = [...(b.members || [])];
    if (!members.some((m) => m.user_id === managerId)) members.push({ user_id: managerId, role: 'manager' });
    await saveMembers(c, pid, members, req.user, b.name);
    let i = 0;
    for (const ph of b.phases || []) {
      await c.query('INSERT INTO project_phases(project_id, name, start_date, end_date, sort_order) VALUES ($1,$2,$3,$4,$5)', [pid, ph.name, ph.start_date, ph.end_date, i++]);
    }
    return pid;
  });
  res.status(201).json({ id });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProject(req.params.id);
  const role = await roleIn(req.user, p);
  if (!canEditProject(role, req.user, p)) throw httpError(403, 'Bạn không có quyền sửa dự án');
  const b = validate(projectSchema, req.body);
  if (b.start_date && b.end_date && b.end_date < b.start_date) throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
  await tx(async (c) => {
    await c.query(
      `UPDATE projects SET code=$1, name=$2, description=$3, company_id=$4, department_id=$5, manager_id=$6, start_date=$7, end_date=$8, status=$9, kind=$11, block=$12 WHERE id=$10`,
      [b.code || null, b.name, b.description || null, b.company_id || p.company_id, b.department_id, b.manager_id || p.manager_id,
       b.start_date, b.end_date, b.status, p.id, b.kind, b.block || null]
    );
    if (b.members) {
      const mgr = b.manager_id || p.manager_id;
      const members = [...b.members];
      if (!members.some((m) => m.user_id === mgr)) members.push({ user_id: mgr, role: 'manager' });
      await saveMembers(c, p.id, members, req.user, b.name);
    }
  });
  res.json({ ok: true });
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProject(req.params.id);
  if (p.created_by !== req.user.id && req.user.role !== 'admin') throw httpError(403, 'Chỉ người tạo dự án / quản trị mới xóa được');
  await query('DELETE FROM projects WHERE id=$1', [p.id]); // công việc giữ lại, bỏ liên kết dự án
  res.json({ ok: true });
}));

/* ---------- Giai đoạn ---------- */
const phaseSchema = z.object({ name: z.string().trim().min(1).max(255), start_date: dateOpt, end_date: dateOpt, sort_order: z.coerce.number().int().optional() });
async function guardEdit(user, id) {
  const p = await loadProject(id);
  if (!canEditProject(await roleIn(user, p), user, p)) throw httpError(403, 'Bạn không có quyền sửa dự án');
  return p;
}
router.post('/:id(\\d+)/phases', ah(async (req, res) => {
  const b = validate(phaseSchema, req.body);
  const p = await guardEdit(req.user, req.params.id);
  const { rows } = await query(
    `INSERT INTO project_phases(project_id, name, start_date, end_date, sort_order)
     VALUES ($1,$2,$3,$4,COALESCE($5,(SELECT COALESCE(MAX(sort_order),0)+1 FROM project_phases WHERE project_id=$1))) RETURNING id`,
    [p.id, b.name, b.start_date, b.end_date, b.sort_order ?? null]
  );
  res.status(201).json({ id: rows[0].id });
}));
router.put('/phases/:pid(\\d+)', ah(async (req, res) => {
  const b = validate(phaseSchema, req.body);
  const ph = (await query('SELECT project_id FROM project_phases WHERE id=$1', [req.params.pid])).rows[0];
  if (!ph) throw httpError(404, 'Không tìm thấy giai đoạn');
  await guardEdit(req.user, ph.project_id);
  await query('UPDATE project_phases SET name=$1, start_date=$2, end_date=$3, sort_order=COALESCE($4, sort_order) WHERE id=$5',
    [b.name, b.start_date, b.end_date, b.sort_order ?? null, req.params.pid]);
  res.json({ ok: true });
}));
router.delete('/phases/:pid(\\d+)', ah(async (req, res) => {
  const ph = (await query('SELECT project_id FROM project_phases WHERE id=$1', [req.params.pid])).rows[0];
  if (!ph) throw httpError(404, 'Không tìm thấy giai đoạn');
  await guardEdit(req.user, ph.project_id);
  await query('DELETE FROM project_phases WHERE id=$1', [req.params.pid]);
  res.json({ ok: true });
}));

/** Người có thể thêm vào dự án / giao việc trong dự án */
router.get('/:id(\\d+)/assignable', ah(async (req, res) => {
  const p = await loadProject(req.params.id);
  if (!(await roleIn(req.user, p))) throw httpError(403, 'Bạn không thuộc dự án này');
  const { rows } = await query(
    `SELECT u.id, u.full_name, d.name AS department_name FROM project_members pm JOIN users u ON u.id = pm.user_id
       LEFT JOIN departments d ON d.id = u.department_id WHERE pm.project_id=$1 AND pm.role <> 'viewer' AND u.is_active ORDER BY u.full_name`, [p.id]);
  res.json(rows);
}));

/* ---------- Nhóm công việc ---------- */
router.post('/:id(\\d+)/groups', ah(async (req, res) => {
  await guardEdit(req.user, req.params.id);
  const b = validate(z.object({ name: z.string().trim().min(1).max(255) }), req.body);
  const { rows } = await query(
    'INSERT INTO task_groups(project_id, name, sort_order) VALUES ($1,$2,(SELECT COALESCE(MAX(sort_order),0)+1 FROM task_groups WHERE project_id=$1)) RETURNING id',
    [req.params.id, b.name]);
  res.status(201).json(rows[0]);
}));
router.put('/groups/:gid(\\d+)', ah(async (req, res) => {
  const g = (await query('SELECT * FROM task_groups WHERE id=$1', [req.params.gid])).rows[0];
  if (!g) throw httpError(404, 'Không tìm thấy nhóm công việc');
  await guardEdit(req.user, g.project_id);
  const b = validate(z.object({ name: z.string().trim().min(1).max(255), sort_order: z.coerce.number().int().optional() }), req.body);
  await query('UPDATE task_groups SET name=$1, sort_order=COALESCE($2, sort_order) WHERE id=$3', [b.name, b.sort_order ?? null, g.id]);
  res.json({ ok: true });
}));
router.delete('/groups/:gid(\\d+)', ah(async (req, res) => {
  const g = (await query('SELECT * FROM task_groups WHERE id=$1', [req.params.gid])).rows[0];
  if (!g) throw httpError(404, 'Không tìm thấy nhóm công việc');
  await guardEdit(req.user, g.project_id);
  await query('DELETE FROM task_groups WHERE id=$1', [g.id]);
  res.json({ ok: true });
}));

/* ---------- Thảo luận / Tài liệu / Hoạt động ---------- */
async function guardView(user, id) {
  const p = await loadProject(id);
  const role = await roleIn(user, p);
  if (!role) throw httpError(403, 'Bạn không thuộc dự án này');
  return { p, role };
}
router.get('/:id(\\d+)/posts', ah(async (req, res) => {
  await guardView(req.user, req.params.id);
  const { rows } = await query(
    `SELECT pp.*, u.full_name FROM project_posts pp JOIN users u ON u.id = pp.user_id
      WHERE pp.project_id = $1 ORDER BY pp.created_at`, [req.params.id]);
  res.json(rows);
}));
router.post('/:id(\\d+)/posts', ah(async (req, res) => {
  const { p } = await guardView(req.user, req.params.id);
  const b = validate(z.object({ content: z.string().trim().min(1).max(20000), parent_id: idOpt }), req.body);
  const { rows } = await query('INSERT INTO project_posts(project_id, user_id, parent_id, content) VALUES ($1,$2,$3,$4) RETURNING id',
    [p.id, req.user.id, b.parent_id, b.content]);
  const mem = (await query('SELECT user_id FROM project_members WHERE project_id=$1', [p.id])).rows.map((r) => r.user_id).filter((x) => x !== req.user.id);
  await notify(mem, `${req.user.full_name} thảo luận trong dự án ${p.name}`, `/projects/${p.id}?tab=posts`);
  res.status(201).json(rows[0]);
}));
router.delete('/posts/:pid(\\d+)', ah(async (req, res) => {
  const pp = (await query('SELECT * FROM project_posts WHERE id=$1', [req.params.pid])).rows[0];
  if (!pp) throw httpError(404, 'Không tìm thấy bài thảo luận');
  if (pp.user_id !== req.user.id) await guardEdit(req.user, pp.project_id);
  await query('DELETE FROM project_posts WHERE id=$1', [pp.id]);
  res.json({ ok: true });
}));
router.get('/:id(\\d+)/files', ah(async (req, res) => {
  await guardView(req.user, req.params.id);
  const own = (await query(
    `SELECT f.id, f.file_name, f.mime, f.size, f.folder, f.created_at, u.full_name, NULL::int AS task_id, NULL AS task_title, 'project' AS source
       FROM project_files f LEFT JOIN users u ON u.id = f.created_by WHERE f.project_id = $1`, [req.params.id])).rows;
  const fromTasks = (await query(
    `SELECT a.id, a.file_name, a.mime, a.size, NULL AS folder, a.created_at, u.full_name, t.id AS task_id, t.title AS task_title, 'task' AS source
       FROM task_attachments a JOIN tasks t ON t.id = a.task_id LEFT JOIN users u ON u.id = a.created_by WHERE t.project_id = $1`, [req.params.id])).rows;
  res.json([...own, ...fromTasks].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
}));
router.post('/:id(\\d+)/files', ah(async (req, res) => {
  const { p, role } = await guardView(req.user, req.params.id);
  if (role === 'viewer') throw httpError(403, 'Người xem không tải tài liệu lên được');
  const b = validate(z.object({ file_name: z.string().trim().min(1).max(255), mime: z.string().max(120).optional().nullable(),
    data: z.string().min(1), folder: z.string().trim().max(255).optional().nullable() }), req.body);
  const buf = Buffer.from(b.data, 'base64');
  if (buf.length > 25 * 1024 * 1024) throw httpError(400, 'Tệp tối đa 25MB');
  const { rows } = await query('INSERT INTO project_files(project_id, file_name, mime, size, data, folder, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [p.id, b.file_name, b.mime || null, buf.length, buf, b.folder || null, req.user.id]);
  res.status(201).json(rows[0]);
}));
router.get('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT * FROM project_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  await guardView(req.user, f.project_id);
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.send(f.data);
}));
router.delete('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT project_id, created_by FROM project_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  if (f.created_by !== req.user.id) await guardEdit(req.user, f.project_id);
  await query('DELETE FROM project_files WHERE id=$1', [req.params.fid]);
  res.json({ ok: true });
}));
router.get('/:id(\\d+)/activity', ah(async (req, res) => {
  await guardView(req.user, req.params.id);
  const { rows } = await query(
    `SELECT * FROM (
       SELECT tu.created_at, u.full_name, t.id AS task_id, t.title AS task_title, tu.status, tu.progress, tu.note, 'task' AS kind
         FROM task_updates tu JOIN tasks t ON t.id = tu.task_id JOIN users u ON u.id = tu.user_id WHERE t.project_id = $1
       UNION ALL
       SELECT pp.created_at, u.full_name, NULL, NULL, NULL, NULL, LEFT(pp.content, 300), 'post'
         FROM project_posts pp JOIN users u ON u.id = pp.user_id WHERE pp.project_id = $1
     ) x ORDER BY created_at DESC LIMIT 200`, [req.params.id]);
  res.json(rows);
}));

/* ---------- Cài đặt dự án (Tùy chỉnh) ---------- */
const SETTING_DEFAULTS = { review_enabled: true, fail_enabled: true, require_due: false, require_description: false, require_result: false, lock_done: false, custom_fields: [], default_view: 'list' };
const fieldDef = z.object({
  key: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, 'mã trường chỉ gồm chữ thường không dấu, số, _'),
  label: z.string().trim().min(1).max(80),
  type: z.enum(['text', 'number', 'date', 'select']),
  options: z.array(z.string().trim().min(1).max(80)).max(50).optional().default([]),
});
router.put('/:id(\\d+)/settings', ah(async (req, res) => {
  const p = await guardEdit(req.user, req.params.id);
  const b = validate(z.object({
    review_enabled: z.boolean(), fail_enabled: z.boolean(), require_due: z.boolean(), require_description: z.boolean(),
    require_result: z.boolean(), lock_done: z.boolean(), custom_fields: z.array(fieldDef).max(30),
    default_view: z.enum(['list', 'kanban', 'gantt', 'calendar']), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable(),
  }), req.body);
  const keys = b.custom_fields.map((f) => f.key);
  if (new Set(keys).size !== keys.length) throw httpError(400, 'Mã trường tùy chỉnh bị trùng');
  const { color, ...settings } = b;
  await query('UPDATE projects SET settings=$1, color=COALESCE($2, color) WHERE id=$3', [JSON.stringify(settings), color || null, p.id]);
  res.json({ ok: true });
}));

/* ---------- Mục tiêu (Plan) ---------- */
async function goalList(projectId) {
  const { rows } = await query(
    `SELECT g.*, o.full_name AS owner_name,
            COUNT(t.id) FILTER (WHERE t.status <> 'cancelled')::int AS task_count,
            COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS done_count,
            COUNT(t.id) FILTER (WHERE t.status IN ('todo','in_progress','review') AND t.due_date < CURRENT_DATE)::int AS overdue_count,
            COALESCE(ROUND(SUM(t.weight * CASE WHEN t.status='done' THEN 100 ELSE t.progress END) FILTER (WHERE t.status <> 'cancelled')::numeric
              / NULLIF(SUM(t.weight) FILTER (WHERE t.status <> 'cancelled'), 0)), 0)::int AS progress
       FROM project_goals g LEFT JOIN users o ON o.id = g.owner_id LEFT JOIN tasks t ON t.goal_id = g.id AND t.parent_id IS NULL
      WHERE g.project_id = $1 GROUP BY g.id, o.full_name ORDER BY g.sort_order, g.due_date NULLS LAST, g.id`, [projectId]);
  return rows;
}
const goalSchema = z.object({
  title: z.string().trim().min(1).max(500), description: z.string().max(5000).optional().nullable(),
  owner_id: idOpt, start_date: dateOpt, due_date: dateOpt, status: z.enum(['open', 'done', 'cancelled']).default('open'),
  sort_order: z.coerce.number().int().optional().default(0),
});
router.get('/:id(\\d+)/goals', ah(async (req, res) => { const { p } = await guardView(req.user, req.params.id); res.json(await goalList(p.id)); }));
router.post('/:id(\\d+)/goals', ah(async (req, res) => {
  const p = await guardEdit(req.user, req.params.id);
  const b = validate(goalSchema, req.body);
  if (b.start_date && b.due_date && b.due_date < b.start_date) throw httpError(400, 'Hạn mục tiêu phải sau ngày bắt đầu');
  const { rows: [g] } = await query(`INSERT INTO project_goals(project_id, title, description, owner_id, start_date, due_date, status, sort_order, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [p.id, b.title, b.description || null, b.owner_id, b.start_date, b.due_date, b.status, b.sort_order, req.user.id]);
  res.status(201).json(g);
}));
router.put('/goals/:gid(\\d+)', ah(async (req, res) => {
  const g = (await query('SELECT project_id FROM project_goals WHERE id=$1', [req.params.gid])).rows[0];
  if (!g) throw httpError(404, 'Không tìm thấy mục tiêu');
  await guardEdit(req.user, g.project_id);
  const b = validate(goalSchema, req.body);
  await query(`UPDATE project_goals SET title=$1, description=$2, owner_id=$3, start_date=$4, due_date=$5, status=$6, sort_order=$7 WHERE id=$8`,
    [b.title, b.description || null, b.owner_id, b.start_date, b.due_date, b.status, b.sort_order, req.params.gid]);
  res.json({ ok: true });
}));
router.delete('/goals/:gid(\\d+)', ah(async (req, res) => {
  const g = (await query('SELECT project_id FROM project_goals WHERE id=$1', [req.params.gid])).rows[0];
  if (!g) throw httpError(404, 'Không tìm thấy mục tiêu');
  await guardEdit(req.user, g.project_id);
  await query('DELETE FROM project_goals WHERE id=$1', [req.params.gid]);
  res.json({ ok: true });
}));

/* ---------- Báo cáo dự án (như Base: tổng hợp, thành viên xuất sắc, đúng hạn, Eisenhower, theo ngày/tuần) ---------- */
router.get('/:id(\\d+)/report', ah(async (req, res) => {
  const { p } = await guardView(req.user, req.params.id);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : null;
  const params = [p.id]; let cond = 't.project_id = $1';
  if (from) { params.push(from); cond += ` AND t.created_at >= $${params.length}::date`; }
  if (to) { params.push(to); cond += ` AND t.created_at < $${params.length}::date + 1`; }
  const [sum, members, eis, daily, weekly, goals] = await Promise.all([
    query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status='done')::int AS done, COUNT(*) FILTER (WHERE status IN ('todo','in_progress'))::int AS doing,
        COUNT(*) FILTER (WHERE status='review')::int AS review, COUNT(*) FILTER (WHERE status='failed')::int AS failed,
        COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled,
        COUNT(*) FILTER (WHERE status IN ('todo','in_progress','review') AND due_date < CURRENT_DATE)::int AS overdue,
        COUNT(*) FILTER (WHERE status='done' AND due_date IS NOT NULL)::int AS done_with_due,
        COUNT(*) FILTER (WHERE status='done' AND due_date IS NOT NULL AND completed_at::date > due_date)::int AS done_late,
        COALESCE(SUM(estimate_hours) FILTER (WHERE status <> 'cancelled'), 0)::float AS estimate_hours,
        COALESCE(SUM(GREATEST(1, COALESCE(due_date, CURRENT_DATE) - COALESCE(start_date, created_at::date) + 1)) FILTER (WHERE status <> 'cancelled'), 0)::int AS duration_days
       FROM tasks t WHERE ${cond}`, params),
    query(`SELECT u.id, u.full_name, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE t.status='done')::int AS done,
        COUNT(*) FILTER (WHERE t.status IN ('todo','in_progress','review') AND t.due_date < CURRENT_DATE)::int AS overdue,
        COUNT(*) FILTER (WHERE t.status='done' AND t.due_date IS NOT NULL AND t.completed_at::date > t.due_date)::int AS late
       FROM tasks t JOIN users u ON u.id = t.assignee_id WHERE ${cond} AND t.status <> 'cancelled'
      GROUP BY u.id, u.full_name ORDER BY COUNT(*) FILTER (WHERE t.status='done')::float / COUNT(*) DESC, COUNT(*) DESC LIMIT 20`, params),
    query(`SELECT (t.priority IN ('high','urgent')) AS urgent, t.important, COUNT(*)::int AS n
       FROM tasks t WHERE ${cond} AND t.status IN ('todo','in_progress','review') GROUP BY 1, 2`, params),
    query(`SELECT d::date AS day,
        (SELECT COUNT(*) FROM tasks t WHERE ${cond} AND t.created_at::date <= d)::int AS created,
        (SELECT COUNT(*) FROM tasks t WHERE ${cond} AND t.status='done' AND t.completed_at::date <= d)::int AS done,
        (SELECT COUNT(*) FROM tasks t WHERE ${cond} AND t.status IN ('todo','in_progress','review') AND t.due_date < d AND t.created_at::date <= d)::int AS overdue
       FROM generate_series(CURRENT_DATE - 29, CURRENT_DATE, INTERVAL '1 day') d`, params),
    query(`SELECT to_char(date_trunc('week', d), 'YYYY-MM-DD') AS week,
        (SELECT COUNT(*) FROM tasks t WHERE ${cond} AND date_trunc('week', t.created_at) = date_trunc('week', d))::int AS created,
        (SELECT COUNT(*) FROM tasks t WHERE ${cond} AND t.status='done' AND date_trunc('week', t.completed_at) = date_trunc('week', d))::int AS done
       FROM generate_series(date_trunc('week', CURRENT_DATE) - INTERVAL '11 weeks', date_trunc('week', CURRENT_DATE), INTERVAL '1 week') d`, params),
    goalList(p.id),
  ]);
  const e = { do: 0, plan: 0, delegate: 0, drop: 0 };
  for (const r of eis.rows) e[r.urgent && r.important ? 'do' : !r.urgent && r.important ? 'plan' : r.urgent ? 'delegate' : 'drop'] += r.n;
  const sm = sum.rows[0];
  res.json({ summary: { ...sm, on_time_rate: sm.done_with_due ? Math.round(((sm.done_with_due - sm.done_late) / sm.done_with_due) * 100) : null, member_count: members.rows.length },
    members: members.rows, eisenhower: e, daily: daily.rows, weekly: weekly.rows, goals });
}));

module.exports = router;
