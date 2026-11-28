/**
 * Quy trình (giống Base Workflow): thiết kế quy trình nhiều bước; nhiệm vụ chạy lần lượt qua từng bước,
 * mỗi bước có người phụ trách, thời hạn, trường dữ liệu cần nhập. Theo dõi, báo cáo, lịch sử.
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, ROLE_RANK } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('work'));

const STATUS = { running: 'Đang xử lý', done: 'Hoàn thành', failed: 'Thất bại', cancelled: 'Đã hủy' };
const ids = z.array(z.coerce.number().int().positive()).max(200).default([]);
const fieldDef = z.object({
  key: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, 'mã trường chỉ gồm chữ thường không dấu, số, _'),
  label: z.string().trim().min(1).max(120),
  type: z.enum(['text', 'textarea', 'number', 'money', 'date', 'select', 'user', 'checkbox', 'file']),
  required: z.boolean().optional().default(false),
  options: z.array(z.string().trim().min(1).max(120)).max(50).optional().default([]),
});
const stageDef = z.object({
  id: z.coerce.number().int().optional().nullable(),
  name: z.string().trim().min(1).max(255),
  assignee_ids: ids,
  assign_mode: z.enum(['pick', 'first', 'creator']).default('pick'),
  duration_hours: z.coerce.number().int().min(0).max(24 * 365).optional().nullable(),
  fields: z.array(fieldDef).max(40).default([]),
  require_note: z.boolean().optional().default(false),
  routes: z.array(z.object({
    label: z.string().trim().max(80).optional().nullable(),
    to: z.union([z.literal('done'), z.literal('fail'), z.string().regex(/^s:\d+$/), z.coerce.number().int()]),
    field: z.string().max(40).optional().nullable(),
    op: z.enum(['>', '>=', '<', '<=', '=', '!=', 'empty', 'not_empty', 'contains']).optional().nullable(),
    value: z.any().optional(),
  })).max(20).optional().default([]),
});
const processSchema = z.object({
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).optional().nullable(),
  group_name: z.string().trim().max(120).optional().nullable(),
  company_id: z.coerce.number().int().optional().nullable(),
  fields: z.array(fieldDef).max(40).default([]),
  manager_ids: ids, member_ids: ids,
  is_active: z.boolean().optional().default(true),
  stages: z.array(stageDef).min(1, 'Quy trình cần ít nhất 1 bước').max(30),
});

const isAdmin = (u) => u.role === 'admin' || (u.app_admin || []).includes('work');
const isManager = (u, p) => isAdmin(u) || p.created_by === u.id || (p.manager_ids || []).includes(u.id);
const canCreateJob = (u, p) => p.is_active && (isManager(u, p) || !(p.member_ids || []).length || p.member_ids.includes(u.id));

async function loadProcess(id) {
  const p = (await query('SELECT * FROM wf_processes WHERE id=$1', [id])).rows[0];
  if (!p) throw httpError(404, 'Không tìm thấy quy trình');
  p.stages = (await query('SELECT * FROM wf_stages WHERE process_id=$1 AND is_active ORDER BY sort_order, id', [id])).rows;
  return p;
}
function checkFields(defs, data, where) {
  const out = {};
  for (const f of defs || []) {
    let v = data?.[f.key];
    const empty = v === undefined || v === null || v === '' || (f.type === 'checkbox' && v === false) || (f.type === 'file' && (!Array.isArray(v) || !v.length));
    if (empty) { if (f.required) throw httpError(400, `${where}: chưa nhập "${f.label}"`); continue; }
    if (['number', 'money'].includes(f.type)) { v = typeof v === 'number' ? v : f.type === 'money' ? Number(String(v).replace(/[^\d-]/g, '')) : Number(String(v).replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(v)) throw httpError(400, `"${f.label}" phải là số`); }
    else if (f.type === 'date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw httpError(400, `"${f.label}" không phải ngày hợp lệ`); }
    else if (f.type === 'select') { if (!(f.options || []).includes(v)) throw httpError(400, `"${f.label}" không hợp lệ`); }
    else if (f.type === 'user') v = Number(v);
    else if (f.type === 'checkbox') v = !!v;
    else if (f.type === 'file') v = v.map(Number).filter(Number.isFinite);
    else v = String(v).slice(0, 20000);
    out[f.key] = v;
  }
  return out;
}
function pickAssignee(stage, job, wanted, actor) {
  const pool = stage.assignee_ids || [];
  if (wanted && (!pool.length || pool.includes(Number(wanted)))) return Number(wanted);
  if (stage.assign_mode === 'creator') return job.created_by;
  if (pool.length) return pool[0];
  return actor.id;
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', zip: 'application/zip', txt: 'text/plain' };
const filesSchema = z.record(z.string(), z.array(z.object({ name: z.string().max(255), content: z.string() })).max(20)).optional();
/** Lưu tệp đính kèm theo trường, trả về data đã gắn id tệp */
async function saveFiles(c, jobId, files, data, userId) {
  const out = { ...data };
  for (const [key, list] of Object.entries(files || {})) {
    if (!/^[a-z0-9_]{1,40}$/.test(key)) continue;
    const ids = Array.isArray(out[key]) ? [...out[key]] : [];
    for (const f of list) {
      const buf = Buffer.from(f.content, 'base64');
      if (!buf.length || buf.length > 25 * 1024 * 1024) throw httpError(400, `Tệp ${f.name} rỗng hoặc lớn hơn 25MB`);
      const ext = (f.name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1];
      ids.push((await c.query('INSERT INTO wf_files(job_id, field_key, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [jobId, key, f.name.slice(0, 255), MIME[ext] || 'application/octet-stream', buf.length, buf, userId])).rows[0].id);
    }
    out[key] = ids;
  }
  return out;
}
/** Điều kiện rẽ nhánh */
function matchRoute(r, data) {
  const v = data?.[r.field];
  const n = (x) => Number(String(x ?? '').replace(/[^\d.-]/g, ''));
  switch (r.op) {
    case 'empty': return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    case 'not_empty': return !(v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length));
    case '>': return n(v) > n(r.value);
    case '>=': return n(v) >= n(r.value);
    case '<': return n(v) < n(r.value);
    case '<=': return n(v) <= n(r.value);
    case '!=': return String(v ?? '') !== String(r.value ?? '');
    case 'contains': return String(v ?? '').toLowerCase().includes(String(r.value ?? '').toLowerCase());
    default: return String(v ?? '') === String(r.value ?? '');
  }
}
const dueAt = (stage) => (stage?.duration_hours ? new Date(Date.now() + stage.duration_hours * 3600_000) : null);

async function canSeeJob(u, job, p) {
  if (isManager(u, p) || [job.created_by, job.assignee_id].includes(u.id) || (job.follower_ids || []).includes(u.id)) return true;
  if (p.stages.some((s) => (s.assignee_ids || []).includes(u.id))) return true;
  return !!(await query('SELECT 1 FROM wf_events WHERE job_id=$1 AND user_id=$2 LIMIT 1', [job.id, u.id])).rows[0];
}
async function loadJob(u, jid) {
  const job = (await query(`SELECT j.*, a.full_name AS assignee_name, c.full_name AS creator_name FROM wf_jobs j
     LEFT JOIN users a ON a.id = j.assignee_id LEFT JOIN users c ON c.id = j.created_by WHERE j.id=$1`, [jid])).rows[0];
  if (!job) throw httpError(404, 'Không tìm thấy nhiệm vụ');
  const p = await loadProcess(job.process_id);
  if (!(await canSeeJob(u, job, p))) throw httpError(403, 'Bạn không có quyền xem nhiệm vụ này');
  return { job, p };
}

/* ---------------- Quy trình ---------------- */
router.get('/', ah(async (req, res) => {
  const u = req.user;
  const { rows } = await query(`SELECT p.id, p.name, p.description, p.group_name, p.is_active, p.manager_ids, p.member_ids, p.created_by, c.name AS company_name,
      (SELECT COUNT(*)::int FROM wf_stages s WHERE s.process_id = p.id AND s.is_active) AS stage_count,
      (SELECT COUNT(*)::int FROM wf_jobs j WHERE j.process_id = p.id AND j.status = 'running') AS running,
      (SELECT COUNT(*)::int FROM wf_jobs j WHERE j.process_id = p.id AND j.status = 'running' AND j.assignee_id = $1) AS mine,
      (SELECT COUNT(*)::int FROM wf_jobs j WHERE j.process_id = p.id AND j.status = 'running' AND j.stage_due_at < NOW()) AS overdue,
      (SELECT bool_or($1 = ANY(s.assignee_ids)) FROM wf_stages s WHERE s.process_id = p.id) AS in_stage
     FROM wf_processes p LEFT JOIN companies c ON c.id = p.company_id ORDER BY p.group_name NULLS LAST, p.name`, [u.id]);
  res.json({
    can_design: isAdmin(u) || ROLE_RANK[u.role] >= ROLE_RANK.manager,
    rows: rows.filter((p) => isManager(u, p) || (p.is_active && (!p.member_ids.length || p.member_ids.includes(u.id) || p.in_stage)))
      .map((p) => ({ ...p, can_manage: isManager(u, p), can_create: canCreateJob(u, p) })),
  });
}));
router.get('/overview', ah(async (req, res) => {
  const { rows: [r] } = await query(`SELECT COUNT(*) FILTER (WHERE assignee_id = $1)::int AS mine,
      COUNT(*) FILTER (WHERE assignee_id = $1 AND stage_due_at < NOW())::int AS mine_overdue,
      COUNT(*) FILTER (WHERE created_by = $1)::int AS created
     FROM wf_jobs WHERE status = 'running'`, [req.user.id]);
  res.json(r);
}));
router.get('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProcess(req.params.id);
  const u = req.user;
  if (!isManager(u, p) && !canCreateJob(u, p) && !p.stages.some((s) => s.assignee_ids.includes(u.id))) throw httpError(403, 'Bạn không thuộc quy trình này');
  const counts = (await query(`SELECT stage_id, COUNT(*)::int AS n FROM wf_jobs WHERE process_id=$1 AND status='running' GROUP BY stage_id`, [p.id])).rows;
  const st = (await query(`SELECT status, COUNT(*)::int AS n FROM wf_jobs WHERE process_id=$1 GROUP BY status`, [p.id])).rows;
  res.json({ ...p, stage_counts: Object.fromEntries(counts.map((r) => [r.stage_id, r.n])), status_counts: Object.fromEntries(st.map((r) => [r.status, r.n])),
    permissions: { manage: isManager(u, p), create: canCreateJob(u, p) } });
}));
async function saveStages(c, processId, stages) {
  const keep = [];
  for (const [i, s] of stages.entries()) {
    const vals = [s.name, i, s.assignee_ids, s.assign_mode, s.duration_hours || null, JSON.stringify(s.fields), s.require_note];
    if (s.id) {
      const r = await c.query(`UPDATE wf_stages SET name=$1, sort_order=$2, assignee_ids=$3, assign_mode=$4, duration_hours=$5, fields=$6, require_note=$7, is_active=TRUE
        WHERE id=$8 AND process_id=$9 RETURNING id`, [...vals, s.id, processId]);
      if (r.rows[0]) { keep.push(s.id); continue; }
    }
    keep.push((await c.query(`INSERT INTO wf_stages(name, sort_order, assignee_ids, assign_mode, duration_hours, fields, require_note, process_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...vals, processId])).rows[0].id);
  }
  // rẽ nhánh: 's:<thứ tự>' -> id bước
  for (const [i, s] of stages.entries()) {
    const routes = (s.routes || []).map((r) => {
      let to = r.to;
      if (typeof to === 'string' && to.startsWith('s:')) to = keep[Number(to.slice(2))];
      else if (typeof to === 'number' && !keep.includes(to)) to = undefined;
      return { label: r.label || null, to, field: r.field || null, op: r.field ? (r.op || '=') : null, value: r.value ?? null };
    }).filter((r) => r.to !== undefined && r.to !== null && (r.label || r.field));
    await c.query('UPDATE wf_stages SET routes=$1 WHERE id=$2', [JSON.stringify(routes), keep[i]]);
  }
  // bước bị bỏ: nhiệm vụ đang ở bước đó thì giữ (ẩn bước), không có thì xóa
  const gone = (await c.query('SELECT id FROM wf_stages WHERE process_id=$1 AND NOT (id = ANY($2::int[]))', [processId, keep])).rows.map((r) => r.id);
  for (const g of gone) {
    const used = (await c.query(`SELECT 1 FROM wf_jobs WHERE stage_id=$1 AND status='running' LIMIT 1`, [g])).rows[0];
    if (used) throw httpError(400, 'Không thể xóa bước đang có nhiệm vụ xử lý – chuyển các nhiệm vụ sang bước khác trước');
    await c.query('UPDATE wf_stages SET is_active=FALSE WHERE id=$1', [g]);
  }
}
router.post('/', ah(async (req, res) => {
  if (!isAdmin(req.user) && ROLE_RANK[req.user.role] < ROLE_RANK.manager) throw httpError(403, 'Chỉ trưởng phòng trở lên được tạo quy trình');
  const b = validate(processSchema, req.body);
  const id = await tx(async (c) => {
    const pid = (await c.query(`INSERT INTO wf_processes(name, description, group_name, company_id, fields, manager_ids, member_ids, is_active, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [b.name, b.description || null, b.group_name || null, b.company_id || null, JSON.stringify(b.fields),
      [...new Set([req.user.id, ...b.manager_ids])], b.member_ids, b.is_active, req.user.id])).rows[0].id;
    await saveStages(c, pid, b.stages);
    return pid;
  });
  res.status(201).json({ id });
}));
router.put('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProcess(req.params.id);
  if (!isManager(req.user, p)) throw httpError(403, 'Bạn không quản trị quy trình này');
  const b = validate(processSchema, req.body);
  await tx(async (c) => {
    await c.query(`UPDATE wf_processes SET name=$1, description=$2, group_name=$3, company_id=$4, fields=$5, manager_ids=$6, member_ids=$7, is_active=$8 WHERE id=$9`,
      [b.name, b.description || null, b.group_name || null, b.company_id || null, JSON.stringify(b.fields), b.manager_ids, b.member_ids, b.is_active, p.id]);
    await saveStages(c, p.id, b.stages);
  });
  res.json({ ok: true });
}));
router.delete('/:id(\\d+)', ah(async (req, res) => {
  const p = await loadProcess(req.params.id);
  if (!isAdmin(req.user) && p.created_by !== req.user.id) throw httpError(403, 'Chỉ người tạo / quản trị được xóa quy trình');
  const n = (await query('SELECT COUNT(*)::int AS n FROM wf_jobs WHERE process_id=$1', [p.id])).rows[0].n;
  if (n) { await query('UPDATE wf_processes SET is_active=FALSE WHERE id=$1', [p.id]); return res.json({ ok: true, message: `Quy trình đã có ${n} nhiệm vụ nên được chuyển sang ngừng dùng` }); }
  await query('DELETE FROM wf_processes WHERE id=$1', [p.id]);
  res.json({ ok: true });
}));

/* ---------------- Nhiệm vụ ---------------- */
router.get('/jobs', ah(async (req, res) => {
  const u = req.user; const f = req.query;
  const params = [u.id]; const where = ['$1::int > 0'];
  const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.box === 'mine') where.push('j.assignee_id = $1');
  else if (f.box === 'created') where.push('j.created_by = $1');
  else if (f.box === 'following') where.push('$1 = ANY(j.follower_ids)');
  else if (f.box === 'involved') where.push('EXISTS (SELECT 1 FROM wf_events e WHERE e.job_id = j.id AND e.user_id = $1)');
  if (f.process_id) add('j.process_id = ?', f.process_id);
  if (f.stage_id) add('j.stage_id = ?', f.stage_id);
  if (f.status === 'overdue') where.push(`j.status = 'running' AND j.stage_due_at < NOW()`);
  else if (f.status) add('j.status = ?', f.status);
  if (f.q) add('(j.title ILIKE ? OR j.code ILIKE ?)', `%${f.q}%`);
  const { rows } = await query(`SELECT j.id, j.code, j.title, j.status, j.stage_id, j.assignee_id, j.created_by, j.follower_ids, j.stage_due_at, j.due_date, j.created_at, j.updated_at, j.closed_at, j.process_id,
      p.name AS process_name, p.manager_ids, p.created_by AS process_creator, s.name AS stage_name, a.full_name AS assignee_name, c.full_name AS creator_name,
      (j.status = 'running' AND j.stage_due_at < NOW()) AS is_overdue
     FROM wf_jobs j JOIN wf_processes p ON p.id = j.process_id LEFT JOIN wf_stages s ON s.id = j.stage_id
     LEFT JOIN users a ON a.id = j.assignee_id LEFT JOIN users c ON c.id = j.created_by
     WHERE ${where.join(' AND ') || 'TRUE'} ORDER BY (j.status = 'running') DESC, j.stage_due_at NULLS LAST, j.id DESC LIMIT 1000`, params);
  // lọc quyền xem (trường hợp "tất cả" trong 1 quy trình)
  const out = [];
  const procCache = {};
  for (const r of rows) {
    if (r.assignee_id === u.id || r.created_by === u.id || (r.follower_ids || []).includes(u.id) || ['mine', 'created', 'following', 'involved'].includes(f.box)) { out.push(r); continue; }
    const p = procCache[r.process_id] ||= await loadProcess(r.process_id);
    if (await canSeeJob(u, r, p)) out.push(r);
  }
  res.json(out.map(({ manager_ids, process_creator, follower_ids, ...r }) => ({ ...r, status_label: STATUS[r.status] })));
}));
router.post('/:id(\\d+)/jobs', ah(async (req, res) => {
  const p = await loadProcess(req.params.id);
  if (!canCreateJob(req.user, p)) throw httpError(403, 'Bạn không được tạo nhiệm vụ trong quy trình này');
  if (!p.stages.length) throw httpError(400, 'Quy trình chưa có bước nào');
  const b = validate(z.object({
    title: z.string().trim().min(1).max(500), data: z.record(z.string(), z.any()).default({}),
    assignee_id: z.coerce.number().int().optional().nullable(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
    follower_ids: ids, files: filesSchema,
  }), req.body);
  // kiểm tra trước (trường tệp: coi như có nếu đang tải lên)
  const pre = { ...b.data }; for (const [k, l] of Object.entries(b.files || {})) if (l.length) pre[k] = l.map(() => 0);
  checkFields(p.fields, pre, 'Thông tin nhiệm vụ');
  const data = checkFields(p.fields.filter((f) => f.type !== 'file'), b.data, 'Thông tin nhiệm vụ');
  const first = p.stages[0];
  const job = { created_by: req.user.id };
  const assignee = pickAssignee(first, job, b.assignee_id, req.user);
  const id = await tx(async (c) => {
    const jid = (await c.query(`INSERT INTO wf_jobs(process_id, title, data, stage_id, assignee_id, follower_ids, stage_due_at, due_date, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [p.id, b.title, JSON.stringify(data), first.id, assignee, b.follower_ids, dueAt(first), b.due_date || null, req.user.id])).rows[0].id;
    const withFiles = await saveFiles(c, jid, b.files, data, req.user.id);
    await c.query(`UPDATE wf_jobs SET code=$1, data=$3 WHERE id=$2`, [`QT${p.id}-${jid}`, jid, JSON.stringify(withFiles)]);
    await c.query(`INSERT INTO wf_events(job_id, user_id, action, to_stage, note) VALUES ($1,$2,'create',$3,$4)`, [jid, req.user.id, first.id, `Tạo nhiệm vụ, chuyển tới bước "${first.name}"`]);
    return jid;
  });
  if (assignee !== req.user.id) await notify([assignee], `${req.user.full_name} giao nhiệm vụ quy trình "${p.name}": ${b.title}`, `/workplus?view=flow&p=${p.id}&j=${id}`);
  res.status(201).json({ id });
}));
router.get('/jobs/:jid(\\d+)', ah(async (req, res) => {
  const { job, p } = await loadJob(req.user, req.params.jid);
  const events = (await query(`SELECT e.*, u.full_name, fs.name AS from_name, ts.name AS to_name FROM wf_events e
      LEFT JOIN users u ON u.id = e.user_id LEFT JOIN wf_stages fs ON fs.id = e.from_stage LEFT JOIN wf_stages ts ON ts.id = e.to_stage
     WHERE e.job_id=$1 ORDER BY e.id`, [job.id])).rows;
  const files = (await query('SELECT id, field_key, file_name, size, created_at FROM wf_files WHERE job_id=$1 ORDER BY id', [job.id])).rows;
  const followers = job.follower_ids.length ? (await query('SELECT id, full_name FROM users WHERE id = ANY($1)', [job.follower_ids])).rows : [];
  const allStages = (await query('SELECT id, name FROM wf_stages WHERE process_id=$1', [p.id])).rows;
  const stage = p.stages.find((s) => s.id === job.stage_id) || allStages.find((s) => s.id === job.stage_id) || null;
  const idx = p.stages.findIndex((s) => s.id === job.stage_id);
  const u = req.user; const mgr = isManager(u, p); const mine = job.assignee_id === u.id;
  const running = job.status === 'running';
  res.json({ ...job, files, status_label: STATUS[job.status], process: { id: p.id, name: p.name, fields: p.fields, stages: p.stages }, stage, stage_index: idx,
    events, followers, is_overdue: running && job.stage_due_at && new Date(job.stage_due_at) < new Date(),
    permissions: { act: running && (mine || mgr), move: running && mgr, cancel: running && (mgr || job.created_by === u.id), reopen: !running && mgr,
      edit_data: running && (mgr || mine || job.created_by === u.id), manage: mgr } });
}));
router.post('/jobs/:jid(\\d+)/act', ah(async (req, res) => {
  const b = validate(z.object({
    action: z.enum(['next', 'back', 'move', 'fail', 'cancel', 'reopen', 'assign', 'comment', 'update', 'follow']),
    to_stage: z.coerce.number().int().optional().nullable(), assignee_id: z.coerce.number().int().optional().nullable(),
    note: z.string().max(10000).optional().nullable(), data: z.record(z.string(), z.any()).optional(), follower_ids: ids.optional(),
    route: z.coerce.number().int().optional().nullable(), files: filesSchema,
  }), req.body);
  const { job, p } = await loadJob(req.user, req.params.jid);
  const u = req.user; const mgr = isManager(u, p); const mine = job.assignee_id === u.id;
  const running = job.status === 'running';
  const idx = p.stages.findIndex((s) => s.id === job.stage_id);
  const stage = p.stages[idx];
  const note = (b.note || '').trim() || null;
  const notifyIds = new Set();
  await tx(async (c) => {
    const ev = (action, extra = {}) => c.query(`INSERT INTO wf_events(job_id, user_id, action, from_stage, to_stage, note, data) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [job.id, u.id, action, extra.from ?? job.stage_id, extra.to ?? null, extra.note ?? note, extra.data ? JSON.stringify(extra.data) : null]);
    if (b.files && Object.keys(b.files).length) {
      if (!running || !(mgr || mine || job.created_by === u.id)) throw httpError(403, 'Không tải tệp được cho nhiệm vụ này');
      job.data = await saveFiles(c, job.id, b.files, job.data, u.id);
      await c.query('UPDATE wf_jobs SET data=$1 WHERE id=$2', [JSON.stringify(job.data), job.id]);
    }
    const mergeData = (defs, where) => {
      const incoming = { ...(b.data || {}) };
      for (const d of defs) if (d.type === 'file') delete incoming[d.key]; // tệp chỉ thêm qua files
      return { ...job.data, ...checkFields(defs, { ...job.data, ...incoming }, where) };
    };
    const goTo = async (target, action, assigneeWanted) => {
      const assignee = pickAssignee(target, job, assigneeWanted, u);
      await c.query(`UPDATE wf_jobs SET stage_id=$1, assignee_id=$2, stage_due_at=$3, updated_at=NOW() WHERE id=$4`, [target.id, assignee, dueAt(target), job.id]);
      await ev(action, { to: target.id });
      if (assignee !== u.id) notifyIds.add(assignee);
    };
    switch (b.action) {
      case 'comment':
        if (!note) throw httpError(400, 'Nhập nội dung trao đổi');
        await ev('comment', { from: null });
        [job.assignee_id, job.created_by, ...job.follower_ids].forEach((x) => x && x !== u.id && notifyIds.add(x));
        break;
      case 'update': {
        if (!running || !(mgr || mine || job.created_by === u.id)) throw httpError(403, 'Không sửa được thông tin nhiệm vụ');
        const defs = [...p.fields, ...(stage?.fields || [])];
        const incoming = { ...(b.data || {}) }; for (const d of defs) if (d.type === 'file') delete incoming[d.key];
        const data = { ...job.data, ...checkFields(defs.filter((d) => d.type !== 'file'), { ...job.data, ...incoming }, 'Cập nhật') };
        await c.query('UPDATE wf_jobs SET data=$1, updated_at=NOW() WHERE id=$2', [JSON.stringify(data), job.id]);
        await ev('update', { from: null, data: b.data });
        break;
      }
      case 'next': {
        if (!running || !(mine || mgr)) throw httpError(403, 'Chỉ người phụ trách bước hiện tại mới chuyển bước');
        if (stage?.require_note && !note) throw httpError(400, `Bước "${stage.name}" yêu cầu nhập ghi chú khi hoàn thành`);
        const data = mergeData([...(stage?.fields || [])], `Bước "${stage?.name}"`);
        checkFields(stage?.fields || [], data, `Bước "${stage?.name}"`);
        await c.query('UPDATE wf_jobs SET data=$1 WHERE id=$2', [JSON.stringify(data), job.id]);
        // rẽ nhánh
        const routes = stage?.routes || [];
        const choices = routes.filter((r) => r.label && !r.field);
        let route = null;
        if (choices.length) {
          route = choices[b.route ?? -1];
          if (!route) throw httpError(400, `Chọn hướng xử lý: ${choices.map((r) => r.label).join(' / ')}`);
        } else route = routes.filter((r) => r.field).find((r) => matchRoute(r, data)) || null;
        if (route && route.to === 'fail') {
          await c.query(`UPDATE wf_jobs SET status='failed', assignee_id=NULL, stage_due_at=NULL, closed_at=NOW(), updated_at=NOW() WHERE id=$1`, [job.id]);
          await ev('fail', { to: null, note: [route.label, note].filter(Boolean).join(': ') || null });
          [job.created_by, ...job.follower_ids].forEach((x) => x && x !== u.id && notifyIds.add(x));
          break;
        }
        const target = route ? (route.to === 'done' ? null : p.stages.find((s2) => s2.id === route.to)) : p.stages[idx + 1];
        if (route && route.to !== 'done' && !target) throw httpError(400, 'Bước rẽ nhánh không còn tồn tại – liên hệ quản trị quy trình');
        if (!target) {
          await c.query(`UPDATE wf_jobs SET status='done', assignee_id=NULL, stage_due_at=NULL, closed_at=NOW(), updated_at=NOW() WHERE id=$1`, [job.id]);
          await ev('done', { to: null, note: [route?.label, note].filter(Boolean).join(': ') || null });
          [job.created_by, ...job.follower_ids].forEach((x) => x && x !== u.id && notifyIds.add(x));
        } else {
          await goTo(target, 'next', b.assignee_id);
          if (route?.label) await c.query(`UPDATE wf_events SET note = $1 WHERE id = (SELECT MAX(id) FROM wf_events WHERE job_id=$2)`, [[route.label, note].filter(Boolean).join(': '), job.id]);
        }
        break;
      }
      case 'back': {
        if (!running || !(mine || mgr)) throw httpError(403, 'Chỉ người phụ trách bước hiện tại mới trả lại bước trước');
        if (idx <= 0) throw httpError(400, 'Đang ở bước đầu tiên');
        if (!note) throw httpError(400, 'Nhập lý do trả lại');
        const target = p.stages[idx - 1];
        const prev = (await c.query(`SELECT user_id FROM wf_events WHERE job_id=$1 AND from_stage=$2 AND action IN ('next','move') ORDER BY id DESC LIMIT 1`, [job.id, target.id])).rows[0];
        await goTo(target, 'back', b.assignee_id || prev?.user_id);
        break;
      }
      case 'move': {
        if (!running || !mgr) throw httpError(403, 'Chỉ quản trị quy trình được chuyển tới bước bất kỳ');
        const target = p.stages.find((s) => s.id === b.to_stage);
        if (!target) throw httpError(400, 'Bước không hợp lệ');
        await goTo(target, 'move', b.assignee_id);
        break;
      }
      case 'assign': {
        if (!running || !(mine || mgr)) throw httpError(403, 'Không đổi được người phụ trách');
        if (!b.assignee_id) throw httpError(400, 'Chọn người phụ trách');
        if (stage?.assignee_ids?.length && !stage.assignee_ids.includes(b.assignee_id) && !mgr) throw httpError(400, 'Người này không thuộc danh sách phụ trách bước');
        await c.query('UPDATE wf_jobs SET assignee_id=$1, updated_at=NOW() WHERE id=$2', [b.assignee_id, job.id]);
        await ev('assign', { to: job.stage_id });
        if (b.assignee_id !== u.id) notifyIds.add(b.assignee_id);
        break;
      }
      case 'fail': case 'cancel': {
        if (!running) throw httpError(400, 'Nhiệm vụ đã kết thúc');
        if (b.action === 'fail' && !(mine || mgr)) throw httpError(403, 'Không có quyền');
        if (b.action === 'cancel' && !(mgr || job.created_by === u.id)) throw httpError(403, 'Chỉ người tạo / quản trị được hủy');
        if (!note) throw httpError(400, 'Nhập lý do');
        await c.query(`UPDATE wf_jobs SET status=$1, assignee_id=NULL, stage_due_at=NULL, closed_at=NOW(), updated_at=NOW() WHERE id=$2`, [b.action === 'fail' ? 'failed' : 'cancelled', job.id]);
        await ev(b.action, { to: null });
        [job.created_by, ...job.follower_ids].forEach((x) => x && x !== u.id && notifyIds.add(x));
        break;
      }
      case 'reopen': {
        if (running || !mgr) throw httpError(403, 'Chỉ quản trị quy trình được mở lại');
        const target = p.stages.find((s) => s.id === b.to_stage) || p.stages.find((s) => s.id === job.stage_id) || p.stages[p.stages.length - 1];
        await c.query(`UPDATE wf_jobs SET status='running', closed_at=NULL WHERE id=$1`, [job.id]);
        await goTo(target, 'reopen', b.assignee_id);
        break;
      }
      case 'follow': {
        if (!(mgr || mine || job.created_by === u.id)) throw httpError(403, 'Không có quyền');
        await c.query('UPDATE wf_jobs SET follower_ids=$1 WHERE id=$2', [b.follower_ids || [], job.id]);
        break;
      }
      default: break;
    }
  });
  if (notifyIds.size) {
    const msg = { next: 'chuyển cho bạn', back: 'trả lại cho bạn', move: 'chuyển cho bạn', reopen: 'mở lại và giao cho bạn', assign: 'giao cho bạn',
      done: 'đã hoàn thành', fail: 'đánh dấu thất bại', cancel: 'đã hủy', comment: 'trao đổi về' }[b.action === 'next' && job.stage_id === p.stages[p.stages.length - 1]?.id ? 'done' : b.action] || 'cập nhật';
    await notify([...notifyIds], `${u.full_name} ${msg} nhiệm vụ "${job.title}" (${p.name})`, `/workplus?view=flow&p=${p.id}&j=${job.id}`);
  }
  res.json({ ok: true });
}));

router.get('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT job_id, file_name, mime, data FROM wf_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  await loadJob(req.user, f.job_id);
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.end(f.data);
}));
router.delete('/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query('SELECT job_id, field_key, created_by FROM wf_files WHERE id=$1', [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy tệp');
  const { job, p } = await loadJob(req.user, f.job_id);
  if (job.status !== 'running' || (f.created_by !== req.user.id && !isManager(req.user, p))) throw httpError(403, 'Không xóa được tệp này');
  const data = { ...job.data, [f.field_key]: (job.data[f.field_key] || []).filter((x) => x !== Number(req.params.fid)) };
  await tx(async (c) => { await c.query('DELETE FROM wf_files WHERE id=$1', [req.params.fid]); await c.query('UPDATE wf_jobs SET data=$1 WHERE id=$2', [JSON.stringify(data), job.id]); });
  res.json({ ok: true });
}));

/* ---------------- Báo cáo quy trình ---------------- */
router.get('/:id(\\d+)/report', ah(async (req, res) => {
  const p = await loadProcess(req.params.id);
  if (!isManager(req.user, p)) throw httpError(403, 'Chỉ quản trị quy trình xem báo cáo');
  const [byStatus, byStage, byUser, avg] = await Promise.all([
    query(`SELECT status, COUNT(*)::int AS n FROM wf_jobs WHERE process_id=$1 GROUP BY status`, [p.id]),
    query(`SELECT s.id, s.name, COUNT(j.id)::int AS running, COUNT(j.id) FILTER (WHERE j.stage_due_at < NOW())::int AS overdue
       FROM wf_stages s LEFT JOIN wf_jobs j ON j.stage_id = s.id AND j.status='running' WHERE s.process_id=$1 AND s.is_active GROUP BY s.id ORDER BY s.sort_order`, [p.id]),
    query(`SELECT u.full_name, COUNT(*)::int AS handled,
        COUNT(*) FILTER (WHERE e.action IN ('next','done'))::int AS passed, COUNT(*) FILTER (WHERE e.action = 'back')::int AS returned
       FROM wf_events e JOIN wf_jobs j ON j.id = e.job_id JOIN users u ON u.id = e.user_id
      WHERE j.process_id=$1 AND e.action IN ('next','done','back','fail') GROUP BY u.full_name ORDER BY handled DESC LIMIT 20`, [p.id]),
    query(`SELECT ROUND(AVG(EXTRACT(EPOCH FROM (closed_at - created_at)) / 3600)::numeric, 1) AS avg_hours FROM wf_jobs WHERE process_id=$1 AND status='done'`, [p.id]),
  ]);
  res.json({ by_status: Object.fromEntries(byStatus.rows.map((r) => [r.status, r.n])), by_stage: byStage.rows, by_user: byUser.rows, avg_hours: avg.rows[0].avg_hours });
}));

module.exports = router;
