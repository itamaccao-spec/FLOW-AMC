/**
 * Đầu việc (tham khảo 1Office 1Work)
 *  - Giao việc, người theo dõi, dự án/giai đoạn, việc con, check-list, thảo luận, đính kèm
 *  - Tiến độ: tự nhập | theo check-list | theo tỷ trọng việc con (tự cập nhật lên việc cha)
 *  - Trạng thái: Chưa làm -> Đang làm -> Chờ nghiệm thu -> Hoàn thành (Hủy / Mở lại)
 *  - Nhân bản, chuyển giao, đổi trạng thái kéo-thả (Kanban)
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, scopeWhere, canManage } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');
const { today } = require('../lib/period');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('work'));

const STATUS_LABEL = { todo: 'Chưa làm', in_progress: 'Đang làm', review: 'Chờ nghiệm thu', done: 'Hoàn thành', cancelled: 'Đã hủy', failed: 'Thất bại' };
const OPEN = ['todo', 'in_progress', 'review'];
const dateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null);
const idOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);

const taskSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().max(20000).optional().nullable(),
  assignee_id: z.coerce.number().int(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  start_date: dateOpt,
  due_date: dateOpt,
  project_id: idOpt,
  phase_id: idOpt,
  parent_id: idOpt,
  progress_mode: z.enum(['manual', 'checklist', 'subtasks']).default('manual'),
  weight: z.coerce.number().int().min(1).max(100).optional().default(1),
  follower_ids: z.array(z.coerce.number().int()).max(50).optional(),
  checklist: z.array(z.string().trim().min(1).max(500)).max(100).optional(),
  group_id: idOpt,
  labels: z.array(z.string().trim().min(1).max(50)).max(20).optional().default([]),
  estimate_hours: z.coerce.number().min(0).max(100000).optional().nullable().or(z.literal('')).transform((v) => (v === '' || v == null ? null : v)),
  important: z.boolean().optional().default(false),
  goal_id: idOpt,
  custom: z.record(z.string(), z.any()).optional(),
  dep_ids: z.array(z.coerce.number().int()).max(50).optional(),
});

/* ---------- Cài đặt dự án (Base Wework: Tùy chỉnh) ---------- */
const PROJECT_DEFAULTS = {
  review_enabled: true,      // Chờ đánh giá: việc báo xong phải được người giao duyệt
  fail_enabled: true,        // cho phép đánh dấu thất bại
  require_due: false,        // công việc mới bắt buộc có thời hạn
  require_description: false,
  require_result: false,     // bắt buộc nhập kết quả khi hoàn thành
  lock_done: false,          // không cho sửa thông tin công việc đã hoàn thành
  custom_fields: [],         // [{ key, label, type: text|number|date|select, options: [] }]
  default_view: 'list',
};
async function projectSettings(projectId, c = { query }) {
  if (!projectId) return { ...PROJECT_DEFAULTS };
  const r = (await c.query('SELECT settings FROM projects WHERE id=$1', [projectId])).rows[0];
  return { ...PROJECT_DEFAULTS, ...(r?.settings || {}) };
}
function cleanCustom(defs, custom) {
  const out = {};
  for (const d of defs || []) {
    let v = custom?.[d.key];
    if (v === undefined || v === null || v === '') continue;
    if (d.type === 'number') { v = Number(v); if (!Number.isFinite(v)) continue; }
    else if (d.type === 'date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) continue; }
    else if (d.type === 'select') { if (!(d.options || []).includes(v)) continue; }
    else v = String(v).slice(0, 2000);
    out[d.key] = v;
  }
  return out;
}
async function saveDeps(c, taskId, projectId, ids) {
  if (!ids) return;
  await c.query('DELETE FROM task_deps WHERE task_id=$1', [taskId]);
  for (const d of [...new Set(ids)].filter((x) => x !== taskId)) {
    const ok = (await c.query('SELECT 1 FROM tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2', [d, projectId])).rows[0];
    if (!ok) continue;
    // chống vòng lặp: d không được (gián tiếp) phụ thuộc vào taskId
    const loop = (await c.query(`WITH RECURSIVE ch(id) AS (SELECT depends_on FROM task_deps WHERE task_id=$1 UNION SELECT td.depends_on FROM task_deps td JOIN ch ON td.task_id = ch.id)
      SELECT 1 FROM ch WHERE id=$2`, [d, taskId])).rows[0];
    if (loop) throw httpError(400, 'Phụ thuộc tạo vòng lặp (công việc A chờ B, B lại chờ A)');
    await c.query('INSERT INTO task_deps(task_id, depends_on) VALUES ($1,$2) ON CONFLICT DO NOTHING', [taskId, d]);
  }
}
async function checkGoal(goalId, projectId) {
  if (!goalId) return null;
  const g = (await query('SELECT id FROM project_goals WHERE id=$1 AND project_id=$2', [goalId, projectId])).rows[0];
  if (!g) throw httpError(400, 'Mục tiêu không thuộc dự án này');
  return g.id;
}

/* ---------- Quyền ---------- */
async function projectRole(userId, projectId) {
  if (!projectId) return null;
  const { rows } = await query(
    `SELECT CASE WHEN p.manager_id = $1 THEN 'manager' ELSE pm.role END AS role
       FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
      WHERE p.id = $2`,
    [userId, projectId]
  );
  return rows[0]?.role || null;
}
async function isFollower(userId, taskId) {
  return !!(await query('SELECT 1 FROM task_followers WHERE task_id=$1 AND user_id=$2', [taskId, userId])).rows[0];
}
/** Quản lý đầu việc: người giao, cấp quản lý phạm vi, quản lý dự án */
async function canEditTask(user, t) {
  if (t.assigner_id === user.id) return true;
  if (user.id !== t.assignee_id && canManage(user, t.company_id, t.department_id)) return true;
  return (await projectRole(user.id, t.project_id)) === 'manager';
}
async function canSeeTask(user, t) {
  if ([t.assigner_id, t.assignee_id].includes(user.id)) return true;
  if (canManage(user, t.company_id, t.department_id)) return true;
  if (await isFollower(user.id, t.id)) return true;
  if (await projectRole(user.id, t.project_id)) return true;
  if (t.parent_id) {
    const p = (await query('SELECT assigner_id, assignee_id FROM tasks WHERE id=$1', [t.parent_id])).rows[0];
    if (p && [p.assigner_id, p.assignee_id].includes(user.id)) return true;
  }
  return false;
}

async function loadTask(id) {
  const { rows } = await query(
    `SELECT t.*, a.full_name AS assignee_name, g.full_name AS assigner_name,
            d.name AS department_name, c.name AS company_name, pr.name AS project_name, ph.name AS phase_name,
            pt.title AS parent_title
       FROM tasks t
       JOIN users a ON a.id = t.assignee_id
       JOIN users g ON g.id = t.assigner_id
       LEFT JOIN departments d ON d.id = t.department_id
       LEFT JOIN companies c ON c.id = t.company_id
       LEFT JOIN projects pr ON pr.id = t.project_id
       LEFT JOIN project_phases ph ON ph.id = t.phase_id
       LEFT JOIN tasks pt ON pt.id = t.parent_id
      WHERE t.id = $1`,
    [id]
  );
  if (!rows[0]) throw httpError(404, 'Không tìm thấy đầu việc');
  return rows[0];
}
async function loadVisible(user, id) {
  const t = await loadTask(id);
  if (!(await canSeeTask(user, t))) throw httpError(403, 'Bạn không có quyền xem đầu việc này');
  return t;
}

/* ---------- Tính lại tiến độ (và lan lên việc cha) ---------- */
async function recalc(c, taskId, depth = 0) {
  if (!taskId || depth > 10) return;
  const t = (await c.query('SELECT id, parent_id, progress_mode, progress, status, assigner_id, assignee_id FROM tasks WHERE id=$1', [taskId])).rows[0];
  if (!t) return;
  let progress = null;
  if (t.progress_mode === 'checklist') {
    const r = (await c.query('SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE done) AS d FROM task_checklist WHERE task_id=$1', [taskId])).rows[0];
    if (r.n > 0) progress = Math.round((r.d / r.n) * 100);
  } else if (t.progress_mode === 'subtasks') {
    const r = (await c.query(
      `SELECT SUM(weight * CASE WHEN status='done' THEN 100 ELSE progress END) AS s, SUM(weight) AS w
         FROM tasks WHERE parent_id=$1 AND status <> 'cancelled'`, [taskId]
    )).rows[0];
    if (r.w > 0) progress = Math.round(r.s / r.w);
  }
  if (progress !== null && progress !== t.progress && !['done', 'cancelled'].includes(t.status)) {
    let status = t.status;
    if (progress >= 100) status = t.assigner_id === t.assignee_id ? 'done' : 'review';
    else if (progress > 0 && (status === 'todo' || status === 'review')) status = 'in_progress';
    else if (progress === 0 && status === 'review') status = 'todo';
    await c.query(
      `UPDATE tasks SET progress=$1, status=$2, updated_at=NOW(), completed_at = CASE WHEN $2::varchar='done' THEN NOW() ELSE completed_at END WHERE id=$3`,
      [progress, status, taskId]
    );
    if (status !== t.status) {
      await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)',
        [taskId, t.assignee_id, progress, status, `Tự động: tiến độ ${progress}% theo ${t.progress_mode === 'checklist' ? 'check-list' : 'việc con'}`]);
    }
  }
  if (t.parent_id) await recalc(c, t.parent_id, depth + 1);
}

/* ---------- Danh sách ---------- */
const LIST_COLS = `t.*, a.full_name AS assignee_name, g.full_name AS assigner_name, d.name AS department_name,
  pr.name AS project_name, ph.name AS phase_name, (SELECT tg.name FROM task_groups tg WHERE tg.id = t.group_id) AS group_name,
  (t.due_date < CURRENT_DATE AND t.status IN ('todo','in_progress','review')) AS is_overdue,
  (SELECT COUNT(*) FROM tasks s WHERE s.parent_id = t.id) AS subtask_count,
  (SELECT COUNT(*) FROM task_checklist k WHERE k.task_id = t.id) AS checklist_total,
  (SELECT COUNT(*) FROM task_checklist k WHERE k.task_id = t.id AND k.done) AS checklist_done,
  (SELECT COUNT(*) FROM task_comments m WHERE m.task_id = t.id) AS comment_count,
  (SELECT COUNT(*) FROM task_attachments f WHERE f.task_id = t.id) AS attachment_count,
  (SELECT pg.title FROM project_goals pg WHERE pg.id = t.goal_id) AS goal_title,
  (SELECT COUNT(*) FROM task_deps td JOIN tasks x ON x.id = td.depends_on WHERE td.task_id = t.id AND x.status NOT IN ('done','cancelled')) AS blocked_by,
  (SELECT array_agg(td.depends_on) FROM task_deps td WHERE td.task_id = t.id) AS dep_ids`;
const LIST_FROM = `FROM tasks t
  JOIN users a ON a.id = t.assignee_id
  JOIN users g ON g.id = t.assigner_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN projects pr ON pr.id = t.project_id
  LEFT JOIN project_phases ph ON ph.id = t.phase_id`;

function visibleWhere(user, params) {
  params.push(user.id);
  const me = `$${params.length}`;
  return `(${scopeWhere(user, 't', params, 'assignee_id')} OR t.assigner_id = ${me}
           OR EXISTS (SELECT 1 FROM task_followers f WHERE f.task_id = t.id AND f.user_id = ${me})
           OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = t.project_id AND pm.user_id = ${me})
           OR EXISTS (SELECT 1 FROM projects pj WHERE pj.id = t.project_id AND pj.manager_id = ${me}))`;
}

router.get('/', ah(async (req, res) => {
  const params = [];
  const where = [];
  const f = req.query;
  const add = (cond, val) => { params.push(val); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.mine === '1') add('t.assignee_id = ?', req.user.id);
  else if (f.assigned_by_me === '1') add('t.assigner_id = ?', req.user.id);
  else if (f.following === '1') add('EXISTS (SELECT 1 FROM task_followers f WHERE f.task_id = t.id AND f.user_id = ?)', req.user.id);
  else where.push(visibleWhere(req.user, params));
  if (f.project_id) add('t.project_id = ?', f.project_id);
  if (f.parent_id) add('t.parent_id = ?', f.parent_id);
  else if (f.include_sub !== '1' && f.mine !== '1' && !f.project_id) where.push('t.parent_id IS NULL');
  if (f.status === 'open') where.push(`t.status IN ('todo','in_progress','review')`);
  else if (f.status) add('t.status = ?', f.status);
  if (f.priority) add('t.priority = ?', f.priority);
  if (f.company_id) add('t.company_id = ?', f.company_id);
  if (f.department_id) add('t.department_id = ?', f.department_id);
  if (f.assignee_id) add('t.assignee_id = ?', f.assignee_id);
  if (f.overdue === '1') { add('t.due_date < ?::date', today()); where.push(`t.status IN ('todo','in_progress','review')`); }
  if (f.from) add('COALESCE(t.due_date, t.start_date) >= ?::date', f.from);
  if (f.to) add('COALESCE(t.start_date, t.due_date) <= ?::date', f.to);
  if (f.q) add('t.title ILIKE ?', `%${f.q}%`);
  if (f.label) add('? = ANY(t.labels)', f.label);
  if (f.group_id) add('t.group_id = ?', f.group_id);
  if (f.goal_id) add('t.goal_id = ?', f.goal_id);

  const { rows } = await query(
    `SELECT ${LIST_COLS} ${LIST_FROM}
      WHERE ${where.join(' AND ') || 'TRUE'}
      ORDER BY CASE t.status WHEN 'review' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 ELSE 3 END,
               CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
               t.due_date NULLS LAST, t.id DESC
      LIMIT 1000`,
    params
  );
  res.json(rows);
}));

/* ---------- Chi tiết ---------- */
router.get('/:id(\\d+)', ah(async (req, res) => {
  const t = await loadVisible(req.user, req.params.id);
  const [updates, reports, checklist, subtasks, followers, comments, attachments] = await Promise.all([
    query(`SELECT tu.*, u.full_name FROM task_updates tu JOIN users u ON u.id = tu.user_id WHERE tu.task_id = $1 ORDER BY tu.created_at DESC`, [t.id]),
    query(`SELECT r.id, r.type, r.period_start, ri.content, ri.result, ri.progress
             FROM report_items ri JOIN reports r ON r.id = ri.report_id
            WHERE ri.task_id = $1 AND r.status <> 'draft' ORDER BY r.period_start DESC`, [t.id]),
    query(`SELECT k.*, u.full_name AS done_by_name FROM task_checklist k LEFT JOIN users u ON u.id = k.done_by WHERE k.task_id=$1 ORDER BY k.sort_order, k.id`, [t.id]),
    query(`SELECT s.id, s.title, s.status, s.progress, s.due_date, s.weight, a.full_name AS assignee_name,
                  (s.due_date < CURRENT_DATE AND s.status IN ('todo','in_progress','review')) AS is_overdue
             FROM tasks s JOIN users a ON a.id = s.assignee_id WHERE s.parent_id = $1 ORDER BY s.id`, [t.id]),
    query(`SELECT u.id, u.full_name FROM task_followers f JOIN users u ON u.id = f.user_id WHERE f.task_id=$1 ORDER BY u.full_name`, [t.id]),
    query(`SELECT m.*, u.full_name FROM task_comments m JOIN users u ON u.id = m.user_id WHERE m.task_id=$1 ORDER BY m.created_at`, [t.id]),
    query(`SELECT id, file_name, mime, size, created_at, kind FROM task_attachments WHERE task_id=$1 ORDER BY id`, [t.id]),
  ]);
  const [deps, dependents, goal, settings] = await Promise.all([
    query(`SELECT x.id, x.title, x.status, x.due_date, a.full_name AS assignee_name FROM task_deps td JOIN tasks x ON x.id = td.depends_on JOIN users a ON a.id = x.assignee_id WHERE td.task_id=$1 ORDER BY x.id`, [t.id]),
    query(`SELECT x.id, x.title, x.status, x.due_date, a.full_name AS assignee_name FROM task_deps td JOIN tasks x ON x.id = td.task_id JOIN users a ON a.id = x.assignee_id WHERE td.depends_on=$1 ORDER BY x.id`, [t.id]),
    t.goal_id ? query('SELECT id, title, status, due_date FROM project_goals WHERE id=$1', [t.goal_id]) : { rows: [] },
    projectSettings(t.project_id),
  ]);
  const mgr = await canEditTask(req.user, t);
  const isAssignee = t.assignee_id === req.user.id;
  res.json({
    ...t,
    status_label: STATUS_LABEL[t.status],
    updates: updates.rows, reports: reports.rows, checklist: checklist.rows, subtasks: subtasks.rows,
    followers: followers.rows, comments: comments.rows,
    attachments: attachments.rows.filter((a) => a.kind !== 'result'), result_files: attachments.rows.filter((a) => a.kind === 'result'),
    deps: deps.rows, dependents: dependents.rows, goal: goal.rows[0] || null,
    project_settings: { custom_fields: settings.custom_fields, review_enabled: settings.review_enabled, fail_enabled: settings.fail_enabled, require_result: settings.require_result },
    permissions: {
      result: (isAssignee || mgr) && !['cancelled'].includes(t.status),
      edit: mgr,
      update_progress: isAssignee && ['todo', 'in_progress'].includes(t.status) && t.progress_mode === 'manual',
      report_done: isAssignee && ['todo', 'in_progress'].includes(t.status),
      checklist: (isAssignee || mgr) && OPEN.includes(t.status),
      add_subtask: (isAssignee || mgr) && OPEN.includes(t.status),
      approve: mgr && t.status === 'review',
      cancel: mgr && !['done', 'cancelled'].includes(t.status),
      reopen: mgr && ['done', 'cancelled', 'failed'].includes(t.status),
      transfer: mgr && OPEN.includes(t.status),
      attach: true,
      delete: t.assigner_id === req.user.id || req.user.role === 'admin',
    },
  });
}));

/* ---------- Tạo / sửa ---------- */
async function checkAssignee(user, assigneeId, projectId, parent) {
  const a = (await query('SELECT id, full_name, company_id, department_id, is_active FROM users WHERE id=$1', [assigneeId])).rows[0];
  if (!a || !a.is_active) throw httpError(400, 'Người nhận việc không hợp lệ');
  if (a.id === user.id) return a;
  if (canManage(user, a.company_id, a.department_id)) return a;
  // Quản lý dự án được giao cho thành viên dự án
  if (projectId && (await projectRole(user.id, projectId)) === 'manager' && (await projectRole(a.id, projectId))) return a;
  // Người thực hiện việc cha được tạo việc con cho chính mình (đã xử lý ở trên)
  if (parent && parent.assignee_id === user.id && a.id === user.id) return a;
  throw httpError(403, 'Bạn chỉ được giao việc cho nhân sự trong phạm vi quản lý / thành viên dự án');
}

async function setFollowers(c, taskId, ids, actor, title) {
  const old = (await c.query('SELECT user_id FROM task_followers WHERE task_id=$1', [taskId])).rows.map((r) => r.user_id);
  await c.query('DELETE FROM task_followers WHERE task_id=$1', [taskId]);
  const uniq = [...new Set(ids || [])];
  for (const u of uniq) await c.query('INSERT INTO task_followers(task_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [taskId, u]);
  const added = uniq.filter((u) => !old.includes(u) && u !== actor.id);
  if (added.length) await notify(added, `${actor.full_name} thêm bạn theo dõi công việc: ${title}`, `/tasks/${taskId}`, c);
}

router.post('/', ah(async (req, res) => {
  const b = validate(taskSchema, req.body);
  let parent = null;
  if (b.parent_id) {
    parent = await loadVisible(req.user, b.parent_id);
    if (!(parent.assignee_id === req.user.id || (await canEditTask(req.user, parent)))) throw httpError(403, 'Không thể tạo việc con cho công việc này');
    b.project_id = parent.project_id;
    if (!b.phase_id) b.phase_id = parent.phase_id;
  }
  if (b.project_id && !(await projectRole(req.user.id, b.project_id)) && !['admin', 'group_director'].includes(req.user.role)) {
    const p = (await query('SELECT company_id, department_id FROM projects WHERE id=$1', [b.project_id])).rows[0];
    if (!p || !canManage(req.user, p.company_id, p.department_id)) throw httpError(403, 'Bạn không thuộc dự án này');
  }
  const a = await checkAssignee(req.user, b.assignee_id, b.project_id, parent);
  const ps = await projectSettings(b.project_id);
  if (ps.require_due && !b.due_date) throw httpError(400, 'Dự án yêu cầu công việc phải có thời hạn');
  if (ps.require_description && !String(b.description || '').trim()) throw httpError(400, 'Dự án yêu cầu nhập mô tả công việc');
  b.goal_id = b.project_id ? await checkGoal(b.goal_id, b.project_id) : null;
  b.custom = cleanCustom(ps.custom_fields, b.custom);
  if (b.start_date && b.due_date && b.due_date < b.start_date) throw httpError(400, 'Hạn hoàn thành phải sau ngày bắt đầu');
  if (parent?.due_date && b.due_date && b.due_date > parent.due_date) throw httpError(400, `Hạn việc con không được sau hạn việc cha (${parent.due_date.split('-').reverse().join('/')})`);
  const id = await tx(async (c) => {
    const ins = await c.query(
      `INSERT INTO tasks(title, description, company_id, department_id, assigner_id, assignee_id, priority, start_date, due_date,
                         project_id, phase_id, parent_id, progress_mode, weight, group_id, labels)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [b.title, b.description || null, a.company_id, a.department_id, req.user.id, a.id, b.priority, b.start_date, b.due_date,
       b.project_id, b.phase_id, b.parent_id, b.checklist?.length && b.progress_mode === 'manual' ? 'checklist' : b.progress_mode, b.weight,
       b.project_id ? b.group_id : null, b.labels]
    );
    const tid = ins.rows[0].id;
    await c.query('UPDATE tasks SET estimate_hours=$1, important=$2, goal_id=$3, custom=$4 WHERE id=$5', [b.estimate_hours, b.important, b.goal_id, JSON.stringify(b.custom), tid]);
    await saveDeps(c, tid, b.project_id, b.dep_ids);
    let i = 0;
    for (const item of b.checklist || []) await c.query('INSERT INTO task_checklist(task_id, content, sort_order) VALUES ($1,$2,$3)', [tid, item, i++]);
    if (b.follower_ids?.length) await setFollowers(c, tid, b.follower_ids, req.user, b.title);
    await c.query(`INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,0,'todo',$3)`,
      [tid, req.user.id, a.id === req.user.id ? 'Tự tạo đầu việc' : `Giao việc cho ${a.full_name}`]);
    if (b.parent_id) await recalc(c, b.parent_id);
    return tid;
  });
  if (a.id !== req.user.id) await notify([a.id], `${req.user.full_name} giao việc mới: ${b.title}`, `/tasks/${id}`);
  res.status(201).json({ id });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const t = await loadVisible(req.user, req.params.id);
  if (!(await canEditTask(req.user, t))) throw httpError(403, 'Bạn không có quyền sửa đầu việc này');
  const b = validate(taskSchema, req.body);
  const a = await checkAssignee(req.user, b.assignee_id, b.project_id ?? t.project_id, null);
  const projId = t.parent_id ? t.project_id : b.project_id;
  const ps = await projectSettings(projId);
  if (ps.lock_done && t.status === 'done' && req.user.role !== 'admin') throw httpError(400, 'Dự án không cho sửa công việc đã hoàn thành');
  if (ps.require_due && !b.due_date) throw httpError(400, 'Dự án yêu cầu công việc phải có thời hạn');
  b.goal_id = projId ? await checkGoal(b.goal_id, projId) : null;
  b.custom = cleanCustom(ps.custom_fields, b.custom ?? t.custom);
  if (b.start_date && b.due_date && b.due_date < b.start_date) throw httpError(400, 'Hạn hoàn thành phải sau ngày bắt đầu');
  await tx(async (c) => {
    await c.query('UPDATE tasks SET estimate_hours=$1, important=$2, goal_id=$3, custom=$4 WHERE id=$5', [b.estimate_hours, b.important, b.goal_id, JSON.stringify(b.custom), t.id]);
    await saveDeps(c, t.id, projId, b.dep_ids);
    await c.query(
      `UPDATE tasks SET title=$1, description=$2, assignee_id=$3, company_id=$4, department_id=$5, priority=$6,
              start_date=$7, due_date=$8, project_id=$9, phase_id=$10, progress_mode=$11, weight=$12, group_id=$14, labels=$15, updated_at=NOW() WHERE id=$13`,
      [b.title, b.description || null, a.id, a.company_id, a.department_id, b.priority, b.start_date, b.due_date,
       t.parent_id ? t.project_id : b.project_id, b.phase_id, b.progress_mode, b.weight, t.id, b.group_id, b.labels]
    );
    // dự án của việc con đi theo việc cha
    await c.query('UPDATE tasks SET project_id = $1 WHERE parent_id = $2', [t.parent_id ? t.project_id : b.project_id, t.id]);
    if (b.follower_ids) await setFollowers(c, t.id, b.follower_ids, req.user, b.title);
    await recalc(c, t.id);
    if (t.parent_id) await recalc(c, t.parent_id);
  });
  if (a.id !== t.assignee_id) await notify([a.id], `${req.user.full_name} chuyển giao việc cho bạn: ${b.title}`, `/tasks/${t.id}`);
  res.json({ ok: true });
}));

/* ---------- Người thực hiện cập nhật tiến độ (chế độ tự nhập) ---------- */
router.post('/:id(\\d+)/progress', ah(async (req, res) => {
  const b = validate(z.object({ progress: z.coerce.number().int().min(0).max(100), note: z.string().max(5000).optional().nullable(), result: z.string().max(20000).optional().nullable() }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (t.assignee_id !== req.user.id) throw httpError(403, 'Chỉ người thực hiện mới cập nhật tiến độ');
  if (!['todo', 'in_progress'].includes(t.status)) throw httpError(400, 'Đầu việc không ở trạng thái đang thực hiện');
  if (t.progress_mode !== 'manual' && b.progress < 100) throw httpError(400, 'Tiến độ đầu việc này tự tính theo check-list / việc con');
  const ps = await projectSettings(t.project_id);
  if (b.result != null && b.result.trim()) await query('UPDATE tasks SET result=$1 WHERE id=$2', [b.result.trim(), t.id]);
  const hasResult = !!String(b.result ?? t.result ?? '').trim();
  if (b.progress >= 100 && ps.require_result && !hasResult) throw httpError(400, 'Dự án yêu cầu nhập "Kết quả công việc" trước khi báo hoàn thành');
  const selfTask = t.assigner_id === req.user.id;
  const status = b.progress >= 100 ? (selfTask || !ps.review_enabled ? 'done' : 'review') : b.progress > 0 ? 'in_progress' : 'todo';
  await tx(async (c) => {
    await c.query(`UPDATE tasks SET progress=$1, status=$2, updated_at=NOW(), completed_at = CASE WHEN $2::varchar = 'done' THEN NOW() ELSE NULL END WHERE id=$3`,
      [b.progress, status, t.id]);
    await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)', [t.id, req.user.id, b.progress, status, b.note || null]);
    if (t.parent_id) await recalc(c, t.parent_id);
  });
  if (status === 'review') await notify([t.assigner_id], `${req.user.full_name} báo hoàn thành, chờ nghiệm thu: ${t.title}`, `/tasks/${t.id}`);
  else if (status === 'done' && t.assigner_id !== req.user.id) await notify([t.assigner_id], `${req.user.full_name} đã hoàn thành: ${t.title}`, `/tasks/${t.id}`);
  res.json({ ok: true, status });
}));

/* ---------- Đổi trạng thái (kéo thả Kanban) ---------- */
router.put('/:id(\\d+)/status', ah(async (req, res) => {
  const { status, note } = validate(z.object({ status: z.enum(['todo', 'in_progress', 'review', 'done', 'cancelled', 'failed']), note: z.string().max(2000).optional() }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (t.status === status) return res.json({ ok: true });
  const mgr = await canEditTask(req.user, t);
  const isAssignee = t.assignee_id === req.user.id;
  const selfTask = t.assigner_id === t.assignee_id;
  const allowed = mgr || (isAssignee && (['todo', 'in_progress', 'review'].includes(status) || (selfTask && status === 'done')) && OPEN.includes(t.status));
  if (!allowed) throw httpError(403, status === 'done' ? 'Chỉ người giao việc / quản lý mới nghiệm thu hoàn thành' : 'Bạn không đổi được trạng thái này');
  const ps = await projectSettings(t.project_id);
  if (status === 'failed' && !ps.fail_enabled) throw httpError(400, 'Dự án không dùng trạng thái Thất bại');
  if (status === 'done' && ps.require_result && !String(t.result || '').trim()) throw httpError(400, 'Dự án yêu cầu nhập "Kết quả công việc" trước khi hoàn thành');
  const progress = status === 'done' ? 100 : status === 'todo' && t.progress_mode === 'manual' ? 0 : t.progress;
  await tx(async (c) => {
    await c.query(`UPDATE tasks SET status=$1, progress=$2, updated_at=NOW(), completed_at = CASE WHEN $1::varchar='done' THEN NOW() ELSE NULL END WHERE id=$3`,
      [status, progress, t.id]);
    await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)',
      [t.id, req.user.id, progress, status, note || `Chuyển sang "${STATUS_LABEL[status]}"`]);
    if (t.parent_id) await recalc(c, t.parent_id);
  });
  const target = isAssignee ? t.assigner_id : t.assignee_id;
  if (target !== req.user.id) await notify([target], `${req.user.full_name} chuyển "${t.title}" sang ${STATUS_LABEL[status]}`, `/tasks/${t.id}`);
  res.json({ ok: true });
}));

/** Nghiệm thu, làm lại, hủy, mở lại */
router.post('/:id(\\d+)/action', ah(async (req, res) => {
  const b = validate(z.object({ action: z.enum(['approve', 'rework', 'cancel', 'reopen', 'fail']), note: z.string().max(5000).optional().nullable() }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (!(await canEditTask(req.user, t))) throw httpError(403, 'Bạn không có quyền với đầu việc này');
  const map = {
    approve: { from: ['review'], status: 'done', label: 'Nghiệm thu hoàn thành' },
    rework: { from: ['review'], status: 'in_progress', label: 'Yêu cầu làm lại' },
    cancel: { from: OPEN, status: 'cancelled', label: 'Hủy đầu việc' },
    fail: { from: OPEN, status: 'failed', label: 'Đánh giá thất bại' },
    reopen: { from: ['done', 'cancelled', 'failed'], status: 'in_progress', label: 'Mở lại đầu việc' },
  };
  const m = map[b.action];
  if (!m.from.includes(t.status)) throw httpError(400, 'Thao tác không phù hợp với trạng thái hiện tại');
  if (b.action === 'fail' && !(await projectSettings(t.project_id)).fail_enabled) throw httpError(400, 'Dự án không dùng trạng thái Thất bại');
  const progress = b.action === 'approve' ? 100 : b.action === 'rework' ? Math.min(t.progress, 90) : t.progress;
  await tx(async (c) => {
    await c.query(`UPDATE tasks SET status=$1, progress=$2, updated_at=NOW(), completed_at = CASE WHEN $1::varchar = 'done' THEN NOW() ELSE NULL END WHERE id=$3`,
      [m.status, progress, t.id]);
    await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)',
      [t.id, req.user.id, progress, m.status, [m.label, b.note].filter(Boolean).join(': ')]);
    if (t.parent_id) await recalc(c, t.parent_id);
  });
  await notify([t.assignee_id].filter((id) => id !== req.user.id), `${m.label}: ${t.title}`, `/tasks/${t.id}`);
  res.json({ ok: true });
}));

/* ---------- Chuyển giao ---------- */
router.post('/:id(\\d+)/transfer', ah(async (req, res) => {
  const b = validate(z.object({ assignee_id: z.coerce.number().int(), note: z.string().max(2000).optional().nullable(), include_subtasks: z.boolean().optional().default(false) }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (!(await canEditTask(req.user, t))) throw httpError(403, 'Bạn không có quyền chuyển giao đầu việc này');
  const a = await checkAssignee(req.user, b.assignee_id, t.project_id, null);
  const n = await tx(async (c) => {
    const ids = [t.id];
    if (b.include_subtasks) {
      const sub = (await c.query(`SELECT id FROM tasks WHERE parent_id=$1 AND assignee_id=$2 AND status IN ('todo','in_progress','review')`, [t.id, t.assignee_id])).rows;
      ids.push(...sub.map((x) => x.id));
    }
    await c.query('UPDATE tasks SET assignee_id=$1, company_id=$2, department_id=$3, updated_at=NOW() WHERE id = ANY($4)', [a.id, a.company_id, a.department_id, ids]);
    for (const id of ids) {
      await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,NULL,NULL,$3)',
        [id, req.user.id, `Chuyển giao từ ${t.assignee_name} sang ${a.full_name}${b.note ? ': ' + b.note : ''}`]);
    }
    // người cũ chuyển sang theo dõi để nắm tình hình
    await c.query('INSERT INTO task_followers(task_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [t.id, t.assignee_id]);
    return ids.length;
  });
  await notify([a.id], `${req.user.full_name} chuyển giao cho bạn: ${t.title}`, `/tasks/${t.id}`);
  res.json({ ok: true, count: n });
}));

/* ---------- Nhân bản ---------- */
router.post('/:id(\\d+)/duplicate', ah(async (req, res) => {
  const t = await loadVisible(req.user, req.params.id);
  if (!(await canEditTask(req.user, t)) && t.assignee_id !== req.user.id) throw httpError(403, 'Không thể nhân bản đầu việc này');
  const id = await tx(async (c) => {
    const ins = await c.query(
      `INSERT INTO tasks(title, description, company_id, department_id, assigner_id, assignee_id, priority, start_date, due_date,
                         project_id, phase_id, parent_id, progress_mode, weight)
       SELECT title || ' (bản sao)', description, company_id, department_id, $2, assignee_id, priority, start_date, due_date,
              project_id, phase_id, parent_id, progress_mode, weight FROM tasks WHERE id=$1 RETURNING id`,
      [t.id, req.user.id]
    );
    const nid = ins.rows[0].id;
    await c.query('INSERT INTO task_checklist(task_id, content, sort_order) SELECT $1, content, sort_order FROM task_checklist WHERE task_id=$2', [nid, t.id]);
    await c.query('INSERT INTO task_followers(task_id, user_id) SELECT $1, user_id FROM task_followers WHERE task_id=$2', [nid, t.id]);
    await c.query(`INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,0,'todo',$3)`, [nid, req.user.id, `Nhân bản từ #${t.id}`]);
    if (t.parent_id) await recalc(c, t.parent_id);
    return nid;
  });
  res.status(201).json({ id });
}));

/* ---------- Người theo dõi ---------- */
router.put('/:id(\\d+)/followers', ah(async (req, res) => {
  const { user_ids } = validate(z.object({ user_ids: z.array(z.coerce.number().int()).max(50) }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (!(await canEditTask(req.user, t)) && t.assignee_id !== req.user.id) throw httpError(403, 'Không có quyền');
  await tx((c) => setFollowers(c, t.id, user_ids, req.user, t.title));
  res.json({ ok: true });
}));

/* ---------- Check-list ---------- */
async function checklistGuard(user, taskId) {
  const t = await loadVisible(user, taskId);
  if (!(t.assignee_id === user.id || (await canEditTask(user, t)))) throw httpError(403, 'Chỉ người thực hiện / người giao việc được sửa check-list');
  if (!OPEN.includes(t.status)) throw httpError(400, 'Đầu việc đã kết thúc');
  return t;
}
router.post('/:id(\\d+)/checklist', ah(async (req, res) => {
  const { content } = validate(z.object({ content: z.string().trim().min(1).max(500) }), req.body);
  const t = await checklistGuard(req.user, req.params.id);
  await tx(async (c) => {
    await c.query(`INSERT INTO task_checklist(task_id, content, sort_order)
                   VALUES ($1,$2,(SELECT COALESCE(MAX(sort_order),0)+1 FROM task_checklist WHERE task_id=$1))`, [t.id, content]);
    if (t.progress_mode === 'manual' && t.progress === 0) await c.query(`UPDATE tasks SET progress_mode='checklist' WHERE id=$1`, [t.id]);
    await recalc(c, t.id);
  });
  res.status(201).json({ ok: true });
}));
router.put('/checklist/:cid(\\d+)', ah(async (req, res) => {
  const b = validate(z.object({ done: z.boolean().optional(), content: z.string().trim().min(1).max(500).optional() }), req.body);
  const item = (await query('SELECT task_id FROM task_checklist WHERE id=$1', [req.params.cid])).rows[0];
  if (!item) throw httpError(404, 'Không tìm thấy mục check-list');
  const t = await checklistGuard(req.user, item.task_id);
  await tx(async (c) => {
    if (b.content) await c.query('UPDATE task_checklist SET content=$1 WHERE id=$2', [b.content, req.params.cid]);
    if (b.done !== undefined) {
      await c.query('UPDATE task_checklist SET done=$1, done_by=$2, done_at=CASE WHEN $1 THEN NOW() ELSE NULL END WHERE id=$3',
        [b.done, b.done ? req.user.id : null, req.params.cid]);
    }
    await recalc(c, t.id);
  });
  res.json({ ok: true });
}));
router.delete('/checklist/:cid(\\d+)', ah(async (req, res) => {
  const item = (await query('SELECT task_id FROM task_checklist WHERE id=$1', [req.params.cid])).rows[0];
  if (!item) throw httpError(404, 'Không tìm thấy mục check-list');
  const t = await checklistGuard(req.user, item.task_id);
  await tx(async (c) => { await c.query('DELETE FROM task_checklist WHERE id=$1', [req.params.cid]); await recalc(c, t.id); });
  res.json({ ok: true });
}));

/* ---------- Thảo luận ---------- */
router.post('/:id(\\d+)/comments', ah(async (req, res) => {
  const { content } = validate(z.object({ content: z.string().trim().min(1).max(5000) }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  const { rows } = await query('INSERT INTO task_comments(task_id, user_id, content) VALUES ($1,$2,$3) RETURNING *', [t.id, req.user.id, content]);
  const followers = (await query('SELECT user_id FROM task_followers WHERE task_id=$1', [t.id])).rows.map((r) => r.user_id);
  const talkers = (await query('SELECT DISTINCT user_id FROM task_comments WHERE task_id=$1', [t.id])).rows.map((r) => r.user_id);
  await notify([t.assignee_id, t.assigner_id, ...followers, ...talkers].filter((x) => x !== req.user.id),
    `${req.user.full_name} thảo luận trong "${t.title}": ${content.slice(0, 80)}`, `/tasks/${t.id}`);
  res.status(201).json(rows[0]);
}));
router.delete('/comments/:mid(\\d+)', ah(async (req, res) => {
  const m = (await query('SELECT user_id FROM task_comments WHERE id=$1', [req.params.mid])).rows[0];
  if (!m) throw httpError(404, 'Không tìm thấy');
  if (m.user_id !== req.user.id && req.user.role !== 'admin') throw httpError(403, 'Chỉ xóa được bình luận của mình');
  await query('DELETE FROM task_comments WHERE id=$1', [req.params.mid]);
  res.json({ ok: true });
}));

/* ---------- Đính kèm ---------- */
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', zip: 'application/zip', xml: 'application/xml' };
router.post('/:id(\\d+)/attachments', ah(async (req, res) => {
  const { files, kind } = validate(z.object({ files: z.array(z.object({ name: z.string().max(255), content: z.string() })).min(1).max(30), kind: z.enum(['file', 'result']).default('file') }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  let n = 0;
  for (const f of files) {
    const buf = Buffer.from(f.content, 'base64');
    if (!buf.length || buf.length > 20 * 1024 * 1024) continue;
    const ext = (f.name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1];
    await query('INSERT INTO task_attachments(task_id, file_name, mime, size, data, created_by, kind) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [t.id, f.name.slice(0, 255), MIME[ext] || 'application/octet-stream', buf.length, buf, req.user.id, kind]);
    n++;
  }
  res.status(201).json({ ok: true, count: n });
}));
router.get('/attachments/:aid(\\d+)', ah(async (req, res) => {
  const a = (await query('SELECT task_id, file_name, mime, data FROM task_attachments WHERE id=$1', [req.params.aid])).rows[0];
  if (!a) throw httpError(404, 'Không tìm thấy tệp');
  await loadVisible(req.user, a.task_id);
  res.setHeader('Content-Type', a.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`);
  res.end(a.data);
}));
router.delete('/attachments/:aid(\\d+)', ah(async (req, res) => {
  const a = (await query('SELECT task_id, created_by FROM task_attachments WHERE id=$1', [req.params.aid])).rows[0];
  if (!a) throw httpError(404, 'Không tìm thấy tệp');
  const t = await loadVisible(req.user, a.task_id);
  if (a.created_by !== req.user.id && !(await canEditTask(req.user, t))) throw httpError(403, 'Không có quyền xóa tệp này');
  await query('DELETE FROM task_attachments WHERE id=$1', [req.params.aid]);
  res.json({ ok: true });
}));

/* ---------- Kết quả công việc ---------- */
router.put('/:id(\\d+)/result', ah(async (req, res) => {
  const b = validate(z.object({ result: z.string().max(20000) }), req.body);
  const t = await loadVisible(req.user, req.params.id);
  if (t.assignee_id !== req.user.id && !(await canEditTask(req.user, t))) throw httpError(403, 'Chỉ người thực hiện / người giao mới cập nhật kết quả');
  const ps = await projectSettings(t.project_id);
  if (ps.lock_done && t.status === 'done' && req.user.role !== 'admin') throw httpError(400, 'Dự án không cho sửa kết quả công việc đã hoàn thành');
  await tx(async (c) => {
    await c.query('UPDATE tasks SET result=$1, updated_at=NOW() WHERE id=$2', [b.result.trim() || null, t.id]);
    await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,NULL,$4)', [t.id, req.user.id, t.progress, `Cập nhật kết quả: ${b.result.trim().slice(0, 300)}`]);
  });
  if (t.assigner_id !== req.user.id) await notify([t.assigner_id], `${req.user.full_name} cập nhật kết quả: ${t.title}`, `/tasks/${t.id}`);
  res.json({ ok: true });
}));

/* ---------- Tác vụ hàng loạt ---------- */
router.post('/bulk', ah(async (req, res) => {
  const b = validate(z.object({
    ids: z.array(z.coerce.number().int()).min(1).max(500),
    action: z.enum(['status', 'assignee', 'due_date', 'priority', 'group', 'goal', 'important', 'label', 'delete']),
    value: z.any().optional(),
  }), req.body);
  let ok = 0; const skipped = [];
  for (const id of b.ids) {
    try {
      const t = await loadVisible(req.user, id);
      const mgr = await canEditTask(req.user, t);
      if (b.action === 'delete') {
        if (t.assigner_id !== req.user.id && req.user.role !== 'admin') throw httpError(403, 'không phải người giao');
        await tx(async (c) => { await c.query('DELETE FROM tasks WHERE id=$1', [t.id]); if (t.parent_id) await recalc(c, t.parent_id); });
      } else if (b.action === 'status') {
        const st = String(b.value);
        if (!STATUS_LABEL[st]) throw httpError(400, 'trạng thái không hợp lệ');
        if (!mgr) throw httpError(403, 'không có quyền');
        const progress = st === 'done' ? 100 : t.progress;
        await tx(async (c) => {
          await c.query(`UPDATE tasks SET status=$1, progress=$2, updated_at=NOW(), completed_at = CASE WHEN $1::varchar='done' THEN NOW() ELSE NULL END WHERE id=$3`, [st, progress, t.id]);
          await c.query('INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)', [t.id, req.user.id, progress, st, `Cập nhật hàng loạt: ${STATUS_LABEL[st]}`]);
          if (t.parent_id) await recalc(c, t.parent_id);
        });
      } else {
        if (!mgr) throw httpError(403, 'không có quyền');
        if (b.action === 'assignee') {
          const a = await checkAssignee(req.user, Number(b.value), t.project_id, null);
          await query('UPDATE tasks SET assignee_id=$1, company_id=$2, department_id=$3, updated_at=NOW() WHERE id=$4', [a.id, a.company_id, a.department_id, t.id]);
          if (a.id !== req.user.id) await notify([a.id], `${req.user.full_name} giao việc cho bạn: ${t.title}`, `/tasks/${t.id}`);
        } else if (b.action === 'due_date') {
          const v = b.value || null;
          if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw httpError(400, 'ngày không hợp lệ');
          await query('UPDATE tasks SET due_date=$1, updated_at=NOW() WHERE id=$2', [v, t.id]);
        } else if (b.action === 'priority') {
          if (!['low', 'normal', 'high', 'urgent'].includes(b.value)) throw httpError(400, 'mức ưu tiên không hợp lệ');
          await query('UPDATE tasks SET priority=$1, updated_at=NOW() WHERE id=$2', [b.value, t.id]);
        } else if (b.action === 'group') {
          const g = b.value ? (await query('SELECT id FROM task_groups WHERE id=$1 AND project_id=$2', [b.value, t.project_id])).rows[0] : null;
          if (b.value && !g) throw httpError(400, 'nhóm không thuộc dự án');
          await query('UPDATE tasks SET group_id=$1, updated_at=NOW() WHERE id=$2', [g?.id || null, t.id]);
        } else if (b.action === 'goal') {
          const g = b.value ? await checkGoal(Number(b.value), t.project_id) : null;
          await query('UPDATE tasks SET goal_id=$1, updated_at=NOW() WHERE id=$2', [g, t.id]);
        } else if (b.action === 'important') {
          await query('UPDATE tasks SET important=$1, updated_at=NOW() WHERE id=$2', [!!b.value, t.id]);
        } else if (b.action === 'label') {
          const l = String(b.value || '').trim().slice(0, 50);
          if (l) await query('UPDATE tasks SET labels = array_append(labels, $1::text), updated_at=NOW() WHERE id=$2 AND NOT ($1 = ANY(labels))', [l, t.id]);
        }
      }
      ok++;
    } catch (e) { skipped.push({ id, error: e.message }); }
  }
  res.json({ ok, skipped });
}));

/* ---------- Xuất / nhập Excel ---------- */
const PRIO_LABEL = { low: 'Thấp', normal: 'Bình thường', high: 'Cao', urgent: 'Khẩn cấp' };
const vnDate = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
router.get('/export', ah(async (req, res) => {
  const params = []; const where = [visibleWhere(req.user, params)];
  if (req.query.project_id) { params.push(req.query.project_id); where.push(`t.project_id = $${params.length}`); }
  if (req.query.mine === '1') { params.push(req.user.id); where.push(`t.assignee_id = $${params.length}`); }
  const { rows } = await query(`SELECT ${LIST_COLS} ${LIST_FROM} WHERE ${where.join(' AND ')} ORDER BY t.project_id, t.group_id NULLS LAST, t.id LIMIT 10000`, params);
  const ps = await projectSettings(req.query.project_id);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Công việc');
  const cf = ps.custom_fields || [];
  ws.columns = [
    { header: 'ID', key: 'id', width: 8 }, { header: 'Tên công việc', key: 'title', width: 45 }, { header: 'Mô tả', key: 'description', width: 40 },
    { header: 'Dự án', key: 'project_name', width: 22 }, { header: 'Nhóm', key: 'group_name', width: 18 }, { header: 'Mục tiêu', key: 'goal_title', width: 22 },
    { header: 'Người thực hiện', key: 'assignee_name', width: 22 }, { header: 'Người giao', key: 'assigner_name', width: 22 },
    { header: 'Trạng thái', key: 'status', width: 15 }, { header: 'Ưu tiên', key: 'priority', width: 12 }, { header: 'Quan trọng', key: 'important', width: 10 },
    { header: 'Ngày bắt đầu', key: 'start_date', width: 13 }, { header: 'Hạn', key: 'due_date', width: 13 }, { header: 'Hoàn thành lúc', key: 'completed_at', width: 18 },
    { header: 'Tiến độ (%)', key: 'progress', width: 10 }, { header: 'Thời lượng dự kiến (giờ)', key: 'estimate_hours', width: 12 },
    { header: 'Nhãn', key: 'labels', width: 18 }, { header: 'Kết quả công việc', key: 'result', width: 40 },
    ...cf.map((f) => ({ header: f.label, key: `cf_${f.key}`, width: 16 })),
  ];
  for (const t of rows) {
    ws.addRow({ ...t, status: STATUS_LABEL[t.status], priority: PRIO_LABEL[t.priority], important: t.important ? 'Có' : '', start_date: vnDate(t.start_date), due_date: vnDate(t.due_date),
      completed_at: t.completed_at ? new Date(t.completed_at).toLocaleString('vi-VN') : '', labels: (t.labels || []).join(', '),
      ...Object.fromEntries(cf.map((f) => [`cf_${f.key}`, t.custom?.[f.key] ?? ''])) });
  }
  ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('cong-viec.xlsx')}`);
  await wb.xlsx.write(res); res.end();
}));

const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
function cellDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const m = String(v).trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()) ? String(v).trim() : null;
}
router.post('/import', ah(async (req, res) => {
  const b = validate(z.object({ project_id: z.coerce.number().int(), data: z.string().min(10), mode: z.enum(['preview', 'commit']).default('preview') }), req.body);
  const role = await projectRole(req.user.id, b.project_id);
  const p = (await query('SELECT id, company_id, department_id FROM projects WHERE id=$1', [b.project_id])).rows[0];
  if (!p) throw httpError(404, 'Không tìm thấy dự án');
  if (!role && !['admin', 'group_director'].includes(req.user.role) && !canManage(req.user, p.company_id, p.department_id)) throw httpError(403, 'Bạn không thuộc dự án này');
  const XLSX = require('xlsx');
  const wb = XLSX.read(Buffer.from(b.data, 'base64'), { type: 'buffer', cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const col = (r, ...names) => { for (const k of Object.keys(r)) if (names.some((n) => norm(k) === norm(n) || norm(k).startsWith(norm(n)))) return r[k]; return ''; };
  const users = (await query(`SELECT id, full_name, username, email, employee_code FROM users WHERE is_active`)).rows;
  const findUser = (v) => {
    const n = norm(v); if (!n) return null;
    const exact = users.filter((u) => [u.username, u.email, u.employee_code].some((x) => x && norm(x) === n));
    if (exact.length === 1) return exact[0];
    const byName = users.filter((u) => norm(u.full_name) === n);
    return byName.length === 1 ? byName[0] : null;
  };
  const groups = (await query('SELECT id, name FROM task_groups WHERE project_id=$1', [p.id])).rows;
  const PR = { thap: 'low', 'binh thuong': 'normal', cao: 'high', 'khan cap': 'urgent', khan: 'urgent', gap: 'urgent' };
  const out = [];
  for (const [i, r] of rows.entries()) {
    const title = String(col(r, 'Tên công việc', 'Công việc', 'Tiêu đề', 'title')).trim();
    if (!title) continue;
    const who = col(r, 'Người thực hiện', 'Giao cho', 'assignee');
    const u = who ? findUser(who) : req.user;
    out.push({ line: i + 2, title: title.slice(0, 500), description: String(col(r, 'Mô tả', 'description')).trim() || null,
      assignee: u ? { id: u.id, full_name: u.full_name } : null, assignee_raw: String(who || ''),
      start_date: cellDate(col(r, 'Ngày bắt đầu', 'Bắt đầu')), due_date: cellDate(col(r, 'Hạn', 'Hạn hoàn thành', 'Deadline')),
      priority: PR[norm(col(r, 'Ưu tiên', 'priority'))] || 'normal', group: String(col(r, 'Nhóm', 'Nhóm công việc')).trim(),
      labels: String(col(r, 'Nhãn', 'labels')).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20),
      estimate_hours: Number(col(r, 'Thời lượng', 'Thời lượng dự kiến')) || null });
  }
  if (b.mode === 'preview') return res.json({ total: out.length, ok: out.filter((x) => x.assignee).length, rows: out.slice(0, 500) });
  let created = 0; const errors = [];
  for (const x of out) {
    try {
      if (!x.assignee) throw httpError(400, `không tìm thấy người thực hiện "${x.assignee_raw}"`);
      const a = await checkAssignee(req.user, x.assignee.id, p.id, null);
      let g = x.group ? groups.find((y) => norm(y.name) === norm(x.group)) : null;
      if (x.group && !g) { g = (await query('INSERT INTO task_groups(project_id, name) VALUES ($1,$2) RETURNING id, name', [p.id, x.group.slice(0, 255)])).rows[0]; groups.push(g); }
      const id = (await query(`INSERT INTO tasks(title, description, company_id, department_id, assigner_id, assignee_id, priority, start_date, due_date, project_id, group_id, labels, estimate_hours)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [x.title, x.description, a.company_id, a.department_id, req.user.id, a.id, x.priority, x.start_date, x.due_date && x.start_date && x.due_date < x.start_date ? null : x.due_date, p.id, g?.id || null, x.labels, x.estimate_hours])).rows[0].id;
      await query(`INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,0,'todo','Nhập từ Excel')`, [id, req.user.id]);
      created++;
    } catch (e) { errors.push(`Dòng ${x.line}: ${e.message}`); }
  }
  res.json({ created, errors });
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const t = await loadVisible(req.user, req.params.id);
  if (t.assigner_id !== req.user.id && req.user.role !== 'admin') throw httpError(403, 'Chỉ người giao việc mới xóa được');
  await tx(async (c) => {
    await c.query('DELETE FROM tasks WHERE id=$1', [t.id]);
    if (t.parent_id) await recalc(c, t.parent_id);
  });
  res.json({ ok: true });
}));

module.exports = router;
module.exports.recalc = recalc;
