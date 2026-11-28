/**
 * API dùng chung cho các phân hệ HRM kiểu Base (xem lib/hrModules.js)
 *   /api/hrm/x/meta                     định nghĩa phân hệ + danh mục
 *   /api/hrm/x/:module                  danh sách / tạo bản ghi
 *   /api/hrm/x/:module/:id              xem / sửa / xóa
 *   /api/hrm/x/:module/:id/status       duyệt / đổi trạng thái
 *   /api/hrm/x/files/:fid               file đính kèm
 *   /api/hrm/x/leaderboard              bảng xếp hạng thành tựu
 *   /api/hrm/catalog/:kind              danh mục cài đặt
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, ROLE_RANK, canManage } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');
const { can, scopeSql, inScope } = require('../lib/perm');
const { today, addDays } = require('../lib/period');
const { MODULES, CATALOGS } = require('../lib/hrModules');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('hrm'));

const MIME_OF = (n) => ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })[(n.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase()] || 'application/octet-stream';
const PERM_OF = (m) => (['award', 'cert', 'milestone', 'appreciation', 'violation'].includes(m) ? 'reward' : 'hrm_profile');
const getMod = (key) => { const m = MODULES[key]; if (!m) throw httpError(404, 'Phân hệ không tồn tại'); return { key, ...m }; };
async function loadUser(id) {
  const u = (await query('SELECT id, full_name, role, company_id, department_id, position FROM users WHERE id=$1', [id])).rows[0];
  if (!u) throw httpError(400, 'Nhân sự không tồn tại');
  return u;
}
/** Quyền quản lý bản ghi của nhân sự u (HR có quyền sửa, hoặc cấp quản lý trực tiếp cao hơn) */
function canEditFor(user, mod, u) {
  if (inScope(user, can(user, PERM_OF(mod.key), 'edit') || can(user, PERM_OF(mod.key), 'create'), u)) return true;
  return !!u && u.id !== user.id && canManage(user, u.company_id, u.department_id) && ROLE_RANK[user.role] > ROLE_RANK[u.role] && ['manager', 'company_director', 'group_director'].includes(user.role);
}

router.get('/x/meta', ah(async (req, res) => {
  res.json({ modules: MODULES, catalogs: CATALOGS });
}));

/* ---------------- Danh mục ---------------- */
router.get('/catalog/:kind', ah(async (req, res) => {
  if (!CATALOGS[req.params.kind]) throw httpError(404, 'Danh mục không tồn tại');
  const { rows } = await query(`SELECT c.*, (SELECT COUNT(*) FROM hr_records r WHERE r.catalog_id = c.id) AS used FROM hr_catalogs c WHERE c.kind=$1 ORDER BY c.sort_order, c.name`, [req.params.kind]);
  res.json(rows);
}));
const catSchema = z.object({ code: z.string().trim().max(60).optional().nullable().or(z.literal('')).transform((v) => v || null), name: z.string().trim().min(1).max(255),
  parent_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null), data: z.record(z.string(), z.any()).optional().default({}),
  sort_order: z.coerce.number().int().optional().default(0), is_active: z.boolean().optional().default(true) });
const canSetup = (u) => u.role === 'admin' || ['group', 'company'].includes(can(u, 'hrm_profile', 'edit'));
router.post('/catalog/:kind', ah(async (req, res) => {
  if (!CATALOGS[req.params.kind]) throw httpError(404, 'Danh mục không tồn tại');
  if (!canSetup(req.user)) throw httpError(403, 'Chỉ quản trị / phòng nhân sự được sửa danh mục');
  const b = validate(catSchema, req.body);
  const r = await query('INSERT INTO hr_catalogs(kind, code, name, parent_id, data, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [req.params.kind, b.code, b.name, b.parent_id, JSON.stringify(b.data), b.sort_order, b.is_active]);
  res.status(201).json({ id: r.rows[0].id });
}));
router.put('/catalog/:kind/:id(\\d+)', ah(async (req, res) => {
  if (!canSetup(req.user)) throw httpError(403, 'Chỉ quản trị / phòng nhân sự được sửa danh mục');
  const b = validate(catSchema, req.body);
  await query('UPDATE hr_catalogs SET code=$1, name=$2, parent_id=$3, data=$4, sort_order=$5, is_active=$6 WHERE id=$7 AND kind=$8',
    [b.code, b.name, b.parent_id, JSON.stringify(b.data), b.sort_order, b.is_active, req.params.id, req.params.kind]);
  res.json({ ok: true });
}));
router.delete('/catalog/:kind/:id(\\d+)', ah(async (req, res) => {
  if (!canSetup(req.user)) throw httpError(403, 'Chỉ quản trị / phòng nhân sự được sửa danh mục');
  const used = (await query('SELECT COUNT(*) AS n FROM hr_records WHERE catalog_id=$1', [req.params.id])).rows[0].n;
  if (used) { await query('UPDATE hr_catalogs SET is_active=FALSE WHERE id=$1', [req.params.id]); return res.json({ ok: true, deactivated: true, message: `Đang dùng trong ${used} bản ghi nên chỉ ngừng sử dụng` }); }
  await query('DELETE FROM hr_catalogs WHERE id=$1 AND kind=$2', [req.params.id, req.params.kind]);
  res.json({ ok: true });
}));

/* ---------------- Bảng xếp hạng ---------------- */
router.get('/x/leaderboard', ah(async (req, res) => {
  const d = today();
  const range = req.query.period === 'last' ? [addDays(d.slice(0, 8) + '01', -1).slice(0, 8) + '01', addDays(d.slice(0, 8) + '01', -1)]
    : req.query.period === 'all' ? ['1900-01-01', '2999-12-31'] : [d.slice(0, 8) + '01', d];
  const params = [range[0], range[1]];
  const w = scopeSql(req.user, can(req.user, 'reward', 'view') === 'own' ? 'company' : can(req.user, 'reward', 'view') || 'company', params);
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.position, d.name AS department_name,
            COALESCE(SUM(COALESCE((c.data->>'points')::numeric, 1)), 0) AS points,
            COUNT(*) FILTER (WHERE r.module='appreciation') AS appreciations, COUNT(*) FILTER (WHERE r.module='award') AS awards
       FROM hr_records r JOIN users u ON u.id = r.user_id LEFT JOIN hr_catalogs c ON c.id = r.catalog_id LEFT JOIN departments d ON d.id = u.department_id
      WHERE r.module IN ('appreciation','award') AND (r.module = 'appreciation' OR r.status = 'approved') AND r.record_date BETWEEN $1 AND $2 AND ${w}
      GROUP BY u.id, d.name ORDER BY points DESC, u.full_name LIMIT 100`, params);
  res.json({ from: range[0], to: range[1], items: rows.map((r) => ({ ...r, points: Number(r.points) })) });
}));

/* ---------------- Bản ghi ---------------- */
function recordSchema(mod) {
  return z.object({
    user_id: z.coerce.number().int().optional().nullable(),
    catalog_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
    status: z.string().max(30).optional().nullable(),
    data: z.record(z.string(), z.any()).optional().default({}),
    files: z.array(z.object({ name: z.string().max(255), content: z.string() })).max(20).optional().default([]),
  }).passthrough();
}
/** Tách giá trị theo định nghĩa trường */
function splitValues(mod, body) {
  const cols = { title: null, record_date: null, date_from: null, date_to: null, amount: null };
  const data = {};
  const src = { ...(body.data || {}), ...body };
  for (const f of mod.fields) {
    let v = src[f.key];
    if (v === '' || v === undefined) v = null;
    if (v !== null) {
      if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw httpError(400, `"${f.label}" phải là ngày`);
      if (f.type === 'money' || f.type === 'number') { v = Number(String(v).replace(/[^\d.-]/g, '')); if (!Number.isFinite(v)) throw httpError(400, `"${f.label}" phải là số`); if (f.type === 'money') v = Math.round(v); }
      if (f.type === 'bool') v = v === true || v === 'true' || v === 1 || v === '1';
      if (f.type === 'select' && f.options && !f.options.includes(v)) throw httpError(400, `"${f.label}": lựa chọn không hợp lệ`);
      if (['user', 'dept', 'catalog'].includes(f.type)) v = Number(v) || null;
      if (typeof v === 'string') v = v.slice(0, 5000);
    }
    if (f.required && (v === null || v === '')) throw httpError(400, `Vui lòng nhập "${f.label}"`);
    if (f.col) cols[f.col] = v; else data[f.key] = v;
  }
  return { cols, data };
}

const R_COLS = `r.*, u.full_name, u.employee_code, u.position AS user_position, u.company_id, u.department_id, u.role AS user_role, d.name AS department_name,
  c.name AS catalog_name, c.code AS catalog_code, c.data AS catalog_data, cb.full_name AS created_by_name, ab.full_name AS approved_by_name,
  (SELECT COUNT(*) FROM hr_record_files f WHERE f.record_id = r.id) AS file_count`;
const R_FROM = `FROM hr_records r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN hr_catalogs c ON c.id = r.catalog_id LEFT JOIN users cb ON cb.id = r.created_by LEFT JOIN users ab ON ab.id = r.approved_by`;

/** Tên hiển thị cho các trường user / dept / catalog trong data */
async function enrich(mod, rows) {
  const uids = new Set(); const dids = new Set(); const cids = new Set();
  for (const r of rows) for (const f of mod.fields) {
    const v = f.col ? null : r.data?.[f.key];
    if (!v) continue;
    if (f.type === 'user') uids.add(v); else if (f.type === 'dept') dids.add(v); else if (f.type === 'catalog') cids.add(v);
  }
  const map = async (sql, ids) => (ids.size ? Object.fromEntries((await query(sql, [[...ids]])).rows.map((x) => [x.id, x.name])) : {});
  const U = await map('SELECT id, full_name AS name FROM users WHERE id = ANY($1)', uids);
  const D = await map('SELECT id, name FROM departments WHERE id = ANY($1)', dids);
  const C = await map('SELECT id, name FROM hr_catalogs WHERE id = ANY($1)', cids);
  return rows.map((r) => {
    const names = {};
    for (const f of mod.fields) {
      const v = r.data?.[f.key];
      if (!v) continue;
      if (f.type === 'user') names[f.key] = U[v]; else if (f.type === 'dept') names[f.key] = D[v]; else if (f.type === 'catalog') names[f.key] = C[v];
    }
    return { ...r, names };
  });
}

router.get('/x/:module', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  const params = [mod.key];
  const where = ['r.module = $1'];
  const f = req.query;
  const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (!mod.noUser) {
    const sc = can(req.user, PERM_OF(mod.key), 'view');
    if (mod.anyTarget && f.mine !== '1') { /* ghi nhận: ai cũng xem được trong công ty */ params.push(req.user.company_id); where.push(`(u.company_id = $${params.length} OR r.created_by = ${Number(req.user.id)})`); }
    else where.push(`(${scopeSql(req.user, sc || 'own', params, { company: 'u.company_id', dept: 'u.department_id', owner: 'u.id' })} OR r.created_by = ${Number(req.user.id)})`);
  }
  if (f.user_id) add('r.user_id = ?', f.user_id);
  if (f.mine === '1') add('r.user_id = ?', req.user.id);
  if (f.status) add('r.status = ?', f.status);
  if (f.catalog_id) add('r.catalog_id = ?', f.catalog_id);
  if (f.company_id) add('u.company_id = ?', f.company_id);
  if (f.department_id) add('u.department_id = ?', f.department_id);
  if (f.from) add('COALESCE(r.record_date, r.date_from, r.created_at::date) >= ?::date', f.from);
  if (f.to) add('COALESCE(r.record_date, r.date_from, r.created_at::date) <= ?::date', f.to);
  if (f.expiring) { add('r.date_to <= ?::date', addDays(today(), Number(f.expiring) || 30)); where.push('r.date_to IS NOT NULL'); }
  if (f.q) add(`(u.full_name ILIKE ? OR u.employee_code ILIKE ? OR r.title ILIKE ? OR c.name ILIKE ? OR r.data::text ILIKE ?)`, `%${f.q}%`);
  const ipp = Math.min(Number(f.ipp) || 100, 1000);
  const page = Math.max(Number(f.page) || 1, 1);
  const total = (await query(`SELECT COUNT(*) AS n ${R_FROM} WHERE ${where.join(' AND ')}`, params)).rows[0].n;
  const { rows } = await query(`SELECT ${R_COLS} ${R_FROM} WHERE ${where.join(' AND ')}
     ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, COALESCE(r.record_date, r.date_from, r.created_at::date) DESC, r.id DESC LIMIT ${ipp} OFFSET ${(page - 1) * ipp}`, params);
  const items = await enrich(mod, rows);
  res.json({ total, page, ipp, items: items.map((r) => ({ ...r, can_edit: mod.noUser ? canSetup(req.user) : (canEditFor(req.user, mod, { id: r.user_id, company_id: r.company_id, department_id: r.department_id, role: r.user_role }) || (r.created_by === req.user.id && (!mod.statuses || r.status === mod.defaultStatus) && mod.selfCreate)) })) });
}));

router.get('/x/:module/:id(\\d+)', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  const r = (await query(`SELECT ${R_COLS} ${R_FROM} WHERE r.id=$1 AND r.module=$2`, [req.params.id, mod.key])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy bản ghi');
  if (!mod.noUser && !mod.anyTarget && r.created_by !== req.user.id && !inScope(req.user, can(req.user, PERM_OF(mod.key), 'view'), { id: r.user_id, company_id: r.company_id, department_id: r.department_id })) throw httpError(403, 'Không có quyền xem');
  const files = (await query('SELECT id, file_name, mime, size, created_at FROM hr_record_files WHERE record_id=$1 ORDER BY id', [r.id])).rows;
  res.json({ ...(await enrich(mod, [r]))[0], files });
}));

async function guardWrite(req, mod, userId, existing) {
  if (mod.noUser) { if (!canSetup(req.user)) throw httpError(403, 'Chỉ quản trị / phòng nhân sự được đăng thông báo, văn bản'); return null; }
  if (!userId) throw httpError(400, 'Chọn nhân sự');
  const u = await loadUser(userId);
  if (canEditFor(req.user, mod, u)) return u;
  if (mod.selfCreate && (u.id === req.user.id || mod.anyTarget)) {
    if (existing && (existing.created_by !== req.user.id || (mod.statuses && existing.status !== mod.defaultStatus))) throw httpError(403, 'Bản ghi đã được xử lý, không sửa được');
    return u;
  }
  throw httpError(403, 'Bạn không có quyền cập nhật thông tin của nhân sự này');
}

async function afterSave(c, mod, rec, actor) {
  // gia đình: cập nhật số người phụ thuộc trong hồ sơ
  if (mod.key === 'family' && rec.user_id) {
    await c.query(`UPDATE employee_profiles SET dependents = (SELECT COUNT(*) FROM hr_records WHERE module='family' AND user_id=$1 AND (data->>'dependent')::boolean IS TRUE) WHERE user_id=$1`, [rec.user_id]);
  }
  if (mod.key === 'tax' && rec.status === 'active' && rec.data?.tax_code) {
    await c.query(`UPDATE employee_profiles SET personal_tax_code = $2 WHERE user_id=$1`, [rec.user_id, rec.data.tax_code]);
  }
  if (mod.key === 'insurance' && rec.status === 'active' && rec.data?.book_no) {
    await c.query(`UPDATE employee_profiles SET social_insurance_no = $2, insurance_place = COALESCE($3, insurance_place) WHERE user_id=$1`, [rec.user_id, rec.data.book_no, rec.data.place || null]);
  }
}
/** Khi duyệt: áp dụng thay đổi vào hồ sơ */
async function onApprove(c, mod, rec, actor) {
  if (mod.key === 'career') {
    const dep = rec.data?.new_department_id ? (await c.query('SELECT id, company_id FROM departments WHERE id=$1', [rec.data.new_department_id])).rows[0] : null;
    await c.query(`UPDATE users SET position = COALESCE($2, position), department_id = COALESCE($3, department_id), company_id = COALESCE($4, company_id) WHERE id=$1`,
      [rec.user_id, rec.data?.new_position || null, dep?.id || null, dep?.company_id || null]);
  }
  if (mod.key === 'termination') {
    const reason = rec.catalog_id ? (await c.query('SELECT name FROM hr_catalogs WHERE id=$1', [rec.catalog_id])).rows[0]?.name : null;
    await c.query(`UPDATE employee_profiles SET work_status='resigned', resign_date=$2, resign_reason=COALESCE($3, resign_reason) WHERE user_id=$1`, [rec.user_id, rec.date_to, reason]);
    if (rec.date_to <= today()) await c.query('UPDATE users SET is_active = FALSE WHERE id=$1 AND id <> $2', [rec.user_id, actor.id]);
  }
  if (mod.key === 'update_request') {
    const ALLOWED_P = ['current_address', 'permanent_address', 'personal_email', 'marital_status', 'bank_account', 'bank_name', 'bank_holder', 'bank_branch', 'emergency_name', 'emergency_phone',
      'emergency_relation', 'education_level', 'major', 'school', 'other_phone', 'nickname', 'id_number', 'id_issue_date', 'id_issue_place', 'personal_tax_code', 'ethnicity', 'nationality', 'birth_place'];
    const ch = rec.data?.changes || {};
    for (const [k, v] of Object.entries(ch)) {
      if (ALLOWED_P.includes(k)) await c.query(`UPDATE employee_profiles SET ${k} = $2 WHERE user_id=$1`, [rec.user_id, v === '' ? null : v]);
      else if (k === 'phone' || k === 'email') await c.query(`UPDATE users SET ${k} = $2 WHERE id=$1`, [rec.user_id, v || null]);
    }
  }
}

router.post('/x/:module', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  const b = validate(recordSchema(mod), req.body);
  const u = await guardWrite(req, mod, mod.noUser ? null : b.user_id, null);
  if (mod.catalogRequired && !b.catalog_id) throw httpError(400, `Chọn "${mod.catalogLabel}"`);
  const { cols, data } = splitValues(mod, b);
  if (mod.key === 'update_request') {
    data.changes = Object.fromEntries(Object.entries(b.data?.changes || b.changes || {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v ?? '').slice(0, 500)]));
    if (!Object.keys(data.changes).length) throw httpError(400, 'Chưa có thông tin thay đổi');
  }
  // người tự tạo không tự đặt trạng thái đã duyệt
  let status = mod.statuses ? (b.status && mod.statuses[b.status] ? b.status : mod.defaultStatus) : null;
  const isManager = !mod.noUser && canEditFor(req.user, mod, u);
  if (mod.statuses && !isManager && !mod.noUser) status = mod.defaultStatus;
  const id = await tx(async (c) => {
    const r = await c.query(`INSERT INTO hr_records(module, user_id, catalog_id, title, record_date, date_from, date_to, status, amount, data, created_by, approved_by, approved_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [mod.key, u?.id || null, b.catalog_id, cols.title, cols.record_date, cols.date_from, cols.date_to, status, cols.amount, JSON.stringify(data), req.user.id,
      status === 'approved' ? req.user.id : null, status === 'approved' ? new Date() : null]);
    const rec = r.rows[0];
    for (const f of b.files) {
      const buf = Buffer.from(f.content, 'base64');
      if (buf.length && buf.length <= 25 * 1024 * 1024) await c.query('INSERT INTO hr_record_files(record_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [rec.id, f.name.slice(0, 255), MIME_OF(f.name), buf.length, buf, req.user.id]);
    }
    await afterSave(c, mod, rec, req.user);
    if (status === 'approved' && ['career', 'termination', 'update_request'].includes(mod.key)) await onApprove(c, mod, rec, req.user);
    return rec.id;
  });
  if (u && u.id !== req.user.id && ['appreciation', 'award', 'violation', 'career', 'devplan', 'improvement', 'feedback'].includes(mod.key)) {
    await notify([u.id], `${req.user.full_name}: ${mod.short || mod.label} mới cho bạn`, `/hrm/employees/${u.id}`);
  }
  if (status === 'pending' && !isManager && u) {
    const hr = (await query(`SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles ro ON ro.id=ur.role_id
       WHERE u.is_active AND ro.permissions->'hrm_profile' ? 'edit' AND (ro.scope='group' OR (ro.scope='company' AND u.company_id=$1))`, [u.company_id])).rows.map((x) => x.id);
    await notify(hr, `${req.user.full_name} gửi ${mod.label.toLowerCase()} – chờ duyệt`, `/hrm/m/${mod.group}?tab=${mod.key}`);
  }
  res.status(201).json({ id });
}));

async function loadRec(mod, id) {
  const r = (await query('SELECT * FROM hr_records WHERE id=$1 AND module=$2', [id, mod.key])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy bản ghi');
  return r;
}
router.put('/x/:module/:id(\\d+)', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  const old = await loadRec(mod, req.params.id);
  const b = validate(recordSchema(mod), req.body);
  await guardWrite(req, mod, old.user_id, old);
  if (mod.catalogRequired && !b.catalog_id) throw httpError(400, `Chọn "${mod.catalogLabel}"`);
  const { cols, data } = splitValues(mod, b);
  if (mod.key === 'update_request') data.changes = b.data?.changes || old.data?.changes || {};
  await tx(async (c) => {
    const r = await c.query(`UPDATE hr_records SET catalog_id=$1, title=$2, record_date=$3, date_from=$4, date_to=$5, amount=$6, data=$7, updated_at=NOW() WHERE id=$8 RETURNING *`,
      [b.catalog_id, cols.title, cols.record_date, cols.date_from, cols.date_to, cols.amount, JSON.stringify(data), old.id]);
    for (const f of b.files) {
      const buf = Buffer.from(f.content, 'base64');
      if (buf.length && buf.length <= 25 * 1024 * 1024) await c.query('INSERT INTO hr_record_files(record_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [old.id, f.name.slice(0, 255), MIME_OF(f.name), buf.length, buf, req.user.id]);
    }
    await afterSave(c, mod, r.rows[0], req.user);
  });
  res.json({ ok: true });
}));

router.post('/x/:module/:id(\\d+)/status', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  if (!mod.statuses) throw httpError(400, 'Phân hệ này không có trạng thái');
  const { status, note } = validate(z.object({ status: z.string(), note: z.string().max(2000).optional().nullable() }), req.body);
  if (!mod.statuses[status]) throw httpError(400, 'Trạng thái không hợp lệ');
  const rec = await loadRec(mod, req.params.id);
  const u = rec.user_id ? await loadUser(rec.user_id) : null;
  const isMgr = mod.noUser ? canSetup(req.user) : canEditFor(req.user, mod, u);
  if (!isMgr) throw httpError(403, 'Bạn không có quyền xử lý bản ghi này');
  if (u && u.id === req.user.id && ['approved', 'rejected'].includes(status) && req.user.role !== 'admin') throw httpError(403, 'Không tự duyệt bản ghi của mình');
  await tx(async (c) => {
    const r = await c.query(`UPDATE hr_records SET status=$1::varchar, approved_by=CASE WHEN $1::varchar IN ('approved','rejected','paid') THEN $2::int ELSE approved_by END,
        approved_at=CASE WHEN $1::varchar IN ('approved','rejected','paid') THEN NOW() ELSE approved_at END,
        data = CASE WHEN $3::text IS NULL THEN data ELSE data || jsonb_build_object('status_note', $3::text) END, updated_at=NOW() WHERE id=$4 RETURNING *`,
    [status, req.user.id, note || null, rec.id]);
    if (status === 'approved' && rec.status !== 'approved') await onApprove(c, mod, r.rows[0], req.user);
    await afterSave(c, mod, r.rows[0], req.user);
  });
  if (u && u.id !== req.user.id) await notify([u.id], `${mod.short || mod.label}: ${mod.statuses[status][0]}${note ? ` – ${note}` : ''}`, `/hrm/employees/${u.id}`);
  res.json({ ok: true });
}));

router.delete('/x/:module/:id(\\d+)', ah(async (req, res) => {
  const mod = getMod(req.params.module);
  const rec = await loadRec(mod, req.params.id);
  await guardWrite(req, mod, rec.user_id, rec);
  await query('DELETE FROM hr_records WHERE id=$1', [rec.id]);
  if (mod.key === 'family') await query(`UPDATE employee_profiles SET dependents = (SELECT COUNT(*) FROM hr_records WHERE module='family' AND user_id=$1 AND (data->>'dependent')::boolean IS TRUE) WHERE user_id=$1`, [rec.user_id]);
  res.json({ ok: true });
}));

router.get('/x/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query(`SELECT f.*, r.module, r.user_id FROM hr_record_files f JOIN hr_records r ON r.id = f.record_id WHERE f.id=$1`, [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy file');
  const mod = getMod(f.module);
  if (!mod.noUser && f.user_id !== req.user.id) {
    const u = await loadUser(f.user_id);
    if (!inScope(req.user, can(req.user, PERM_OF(mod.key), 'view'), u)) throw httpError(403, 'Không có quyền xem file');
  }
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.end(f.data);
}));
router.delete('/x/files/:fid(\\d+)', ah(async (req, res) => {
  const f = (await query(`SELECT f.id, r.module, r.user_id, r.created_by, r.status FROM hr_record_files f JOIN hr_records r ON r.id = f.record_id WHERE f.id=$1`, [req.params.fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy file');
  await guardWrite(req, getMod(f.module), f.user_id, f);
  await query('DELETE FROM hr_record_files WHERE id=$1', [f.id]);
  res.json({ ok: true });
}));

module.exports = router;
