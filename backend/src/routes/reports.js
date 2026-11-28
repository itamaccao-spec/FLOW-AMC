/**
 * Báo cáo cá nhân: ngày / tuần / tháng
 * Luồng: Nháp -> Nộp -> (Trưởng phòng / cấp trên) Duyệt hoặc Trả lại -> sửa & nộp lại
 */
const router = require('express').Router();
const ExcelJS = require('exceljs');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, scopeWhere, canManage, canView, ROLE_RANK } = require('../lib/auth');
const { ah, validate, httpError, notify, managersOf, directorsOf, getSettings } = require('../lib/util');
const { getPeriod, periodLabel, today, isLateNow, deadlineOf, fmt } = require('../lib/period');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('report'));

const TYPE_LABEL = { daily: 'Báo cáo ngày', weekly: 'Báo cáo tuần', monthly: 'Báo cáo tháng' };
const STATUS_LABEL = { draft: 'Nháp', submitted: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Trả lại' };

const itemSchema = z.object({
  task_id: z.coerce.number().int().optional().nullable(),
  content: z.string().trim().min(1, 'không được để trống').max(5000),
  result: z.string().trim().max(5000).optional().nullable(),
  progress: z.coerce.number().int().min(0).max(100).optional().nullable(),
  hours: z.coerce.number().min(0).max(999).optional().nullable(),
});

const reportSchema = z.object({
  type: z.enum(['daily', 'weekly', 'monthly']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  summary: z.string().max(20000).optional().nullable(),
  issues: z.string().max(20000).optional().nullable(),
  proposals: z.string().max(20000).optional().nullable(),
  next_plan: z.string().max(20000).optional().nullable(),
  self_score: z.coerce.number().int().min(1).max(5).optional().nullable(),
  items: z.array(itemSchema).max(100).default([]),
  form_id: z.coerce.number().int().optional().nullable(),
  custom: z.record(z.string(), z.any()).optional().nullable(),
  submit: z.boolean().optional().default(false),
});

/* ---------- Mẫu báo cáo tùy chỉnh ---------- */
async function loadForm(formId) {
  if (!formId) return null;
  const f = (await query('SELECT * FROM report_forms WHERE id=$1', [formId])).rows[0];
  if (!f) throw httpError(400, 'Mẫu báo cáo không tồn tại');
  return f;
}
/** Chuẩn hóa & kiểm tra dữ liệu trường tùy chỉnh; strict=true khi nộp (bắt buộc phải điền) */
function checkCustom(form, custom, strict) {
  if (!form) return null;
  const src = custom || {};
  const out = {};
  for (const f of form.fields || []) {
    let v = src[f.key];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) {
      if (strict && f.required) throw httpError(400, `Trường "${f.label}" là bắt buộc`);
      continue;
    }
    if (f.type === 'number' || f.type === 'integer') {
      const n = Number(String(v).replace(/,/g, '.'));
      if (!Number.isFinite(n) || (f.type === 'integer' && !Number.isInteger(n))) throw httpError(400, `Trường "${f.label}" phải là ${f.type === 'integer' ? 'số nguyên' : 'số'}`);
      v = n;
    } else if (f.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw httpError(400, `Trường "${f.label}" phải là ngày`);
    } else if (f.type === 'time') {
      if (!/^\d{2}:\d{2}/.test(v)) throw httpError(400, `Trường "${f.label}" phải là giờ (HH:mm)`);
    } else if (f.type === 'select' || f.type === 'radio') {
      if (!(f.options || []).includes(v)) throw httpError(400, `Trường "${f.label}": lựa chọn không hợp lệ`);
    } else if (f.type === 'multiselect') {
      v = (Array.isArray(v) ? v : [v]).filter((x) => (f.options || []).includes(x));
    } else v = String(v).slice(0, 20000);
    out[f.key] = v;
  }
  return out;
}

/* ---------- Hàm hỗ trợ ---------- */
async function loadReport(id) {
  const { rows } = await query(
    `SELECT r.*, u.full_name, u.employee_code, u.position, u.role AS author_role,
            d.name AS department_name, c.name AS company_name,
            rv.full_name AS reviewer_name
       FROM reports r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN departments d ON d.id = r.department_id
       LEFT JOIN companies c ON c.id = r.company_id
       LEFT JOIN users rv ON rv.id = r.reviewer_id
      WHERE r.id = $1`,
    [id]
  );
  if (!rows[0]) throw httpError(404, 'Không tìm thấy báo cáo');
  return rows[0];
}

function canReview(user, r) {
  return (
    user.id !== r.user_id &&
    canManage(user, r.company_id, r.department_id) &&
    ROLE_RANK[user.role] > ROLE_RANK[r.author_role]
  );
}

async function saveItems(client, reportId, userId, items) {
  await client.query('DELETE FROM report_items WHERE report_id = $1', [reportId]);
  let i = 0;
  for (const it of items) {
    let taskId = it.task_id || null;
    if (taskId) {
      const t = await client.query('SELECT assignee_id FROM tasks WHERE id = $1', [taskId]);
      if (!t.rows[0] || t.rows[0].assignee_id !== userId) taskId = null; // chỉ liên kết đầu việc của chính mình
    }
    await client.query(
      `INSERT INTO report_items(report_id, task_id, content, result, progress, hours, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [reportId, taskId, it.content, it.result || null, it.progress ?? null, it.hours ?? null, i++]
    );
  }
}

/** Khi nộp báo cáo: cập nhật tiến độ đầu việc liên kết (nếu tiến độ tăng) */
async function syncTaskProgress(client, reportId, userId) {
  const { rows } = await client.query(
    `SELECT ri.task_id, ri.progress, ri.result, t.progress AS cur, t.status
       FROM report_items ri JOIN tasks t ON t.id = ri.task_id
      WHERE ri.report_id = $1 AND ri.progress IS NOT NULL`,
    [reportId]
  );
  for (const r of rows) {
    if (['done', 'cancelled'].includes(r.status) || r.progress <= r.cur) continue;
    const status = r.progress >= 100 ? 'review' : 'in_progress';
    await client.query(
      'UPDATE tasks SET progress=$1, status=$2, updated_at=NOW() WHERE id=$3',
      [Math.min(r.progress, 100), status, r.task_id]
    );
    await client.query(
      `INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,$3,$4,$5)`,
      [r.task_id, userId, r.progress, status, `Cập nhật từ báo cáo #${reportId}${r.result ? ': ' + r.result : ''}`]
    );
  }
}

async function notifySubmitted(r, user) {
  // Nhân viên nộp -> trưởng phòng; Trưởng phòng nộp -> giám đốc công ty
  const targets = user.role === 'employee' ? await managersOf(r.department_id) : await directorsOf(r.company_id);
  await notify(
    targets.filter((id) => id !== user.id),
    `${user.full_name} đã nộp ${TYPE_LABEL[r.type].toLowerCase()} – ${periodLabel(r.type, r.period_start)}`,
    `/reports/${r.id}`
  );
}

/* ---------- Danh sách ---------- */
function buildListFilter(req) {
  const params = [];
  const where = [];
  if (req.query.mine === '1') {
    params.push(req.user.id);
    where.push(`r.user_id = $${params.length}`);
  } else {
    where.push(scopeWhere(req.user, 'r', params));
    // Người xem khác không thấy bản nháp của người khác
    params.push(req.user.id);
    where.push(`(r.status <> 'draft' OR r.user_id = $${params.length})`);
  }
  const f = req.query;
  const add = (cond, val) => { params.push(val); where.push(cond.replace('?', `$${params.length}`)); };
  if (f.type) add('r.type = ?', f.type);
  if (f.status) add('r.status = ?', f.status);
  if (f.company_id) add('r.company_id = ?', f.company_id);
  if (f.department_id) add('r.department_id = ?', f.department_id);
  if (f.user_id) add('r.user_id = ?', f.user_id);
  if (f.from) add('r.period_start >= ?', f.from);
  if (f.to) add('r.period_start <= ?', f.to);
  if (f.q) {
    params.push(`%${f.q}%`);
    const p = `$${params.length}`;
    where.push(`(u.full_name ILIKE ${p} OR r.summary ILIKE ${p} OR EXISTS
      (SELECT 1 FROM report_items ri WHERE ri.report_id = r.id AND ri.content ILIKE ${p}))`);
  }
  if (f.pending_review === '1') {
    where.push(`r.status = 'submitted' AND r.user_id <> ${req.user.id}`);
    // chỉ những báo cáo của cấp dưới
    params.push(ROLE_RANK[req.user.role]);
    where.push(`(CASE u.role WHEN 'employee' THEN 1 WHEN 'manager' THEN 2 WHEN 'company_director' THEN 3
                 WHEN 'group_director' THEN 4 ELSE 5 END) < $${params.length}`);
  }
  return { params, where };
}

router.get('/', ah(async (req, res) => {
  const { params, where } = buildListFilter(req);
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 500);
  const offset = Math.max(parseInt(req.query.offset || '0', 10), 0);
  const base = `FROM reports r
                JOIN users u ON u.id = r.user_id
                LEFT JOIN departments d ON d.id = r.department_id
                LEFT JOIN companies c ON c.id = r.company_id
               WHERE ${where.join(' AND ')}`;
  const total = (await query(`SELECT COUNT(*) AS n ${base}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT r.id, r.user_id, r.type, r.period_start, r.period_end, r.status, r.submitted_at, r.is_late,
            r.rating, r.self_score, r.reviewed_at, left(r.summary, 200) AS summary_short,
            u.full_name, u.employee_code, d.name AS department_name, c.name AS company_name,
            (SELECT COUNT(*) FROM report_items ri WHERE ri.report_id = r.id) AS item_count,
            (SELECT COALESCE(SUM(hours),0) FROM report_items ri WHERE ri.report_id = r.id) AS total_hours
       ${base}
      ORDER BY r.period_start DESC, r.updated_at DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  res.json({ total, items: rows.map((r) => ({ ...r, period_label: periodLabel(r.type, r.period_start) })) });
}));

/* ---------- Tiện ích kỳ báo cáo: lấy kỳ + báo cáo hiện có ---------- */
router.get('/period', ah(async (req, res) => {
  const type = req.query.type || 'daily';
  const p = getPeriod(type, req.query.date || today());
  const { rows } = await query(
    'SELECT id, status FROM reports WHERE user_id=$1 AND type=$2 AND period_start=$3',
    [req.user.id, type, p.start]
  );
  const dl = deadlineOf(type, p.start, await getSettings());
  res.json({ ...p, deadline: `${dl.time} ${fmt(dl.date)}`, existing: rows[0] || null });
}));

/* ---------- Gợi ý nội dung: đầu việc đang làm + kế hoạch kỳ trước ---------- */
router.get('/suggest', ah(async (req, res) => {
  const type = req.query.type || 'daily';
  const p = getPeriod(type, req.query.date || today());
  const tasks = (await query(
    `SELECT id, title, progress, status, due_date FROM tasks
      WHERE assignee_id = $1 AND status IN ('todo','in_progress','review')
      ORDER BY due_date NULLS LAST, id`,
    [req.user.id]
  )).rows;
  const prev = (await query(
    `SELECT next_plan, period_start FROM reports
      WHERE user_id=$1 AND type=$2 AND period_start < $3 AND next_plan IS NOT NULL
      ORDER BY period_start DESC LIMIT 1`,
    [req.user.id, type, p.start]
  )).rows[0];
  res.json({ tasks, previous_plan: prev ? { ...prev, label: periodLabel(type, prev.period_start) } : null });
}));

/* ---------- Tình hình nộp báo cáo (cho quản lý) ---------- */
router.get('/submission-status', ah(async (req, res) => {
  if (req.user.role === 'employee') throw httpError(403, 'Bạn không có quyền xem mục này');
  const type = req.query.type || 'daily';
  const p = getPeriod(type, req.query.date || today());
  const params = [type, p.start];
  const where = ['u.is_active', `u.role IN ('employee','manager')`, scopeWhere(req.user, 'u', params, 'id')];
  if (req.query.company_id) { params.push(req.query.company_id); where.push(`u.company_id = $${params.length}`); }
  if (req.query.department_id) { params.push(req.query.department_id); where.push(`u.department_id = $${params.length}`); }
  const { rows } = await query(
    `SELECT u.id AS user_id, u.full_name, u.employee_code, u.position, u.role,
            u.department_id, d.name AS department_name, c.name AS company_name,
            r.id AS report_id, r.status, r.submitted_at, r.is_late, r.rating
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN reports r ON r.user_id = u.id AND r.type = $1 AND r.period_start = $2
      WHERE ${where.join(' AND ')}
      ORDER BY c.sort_order, c.name, d.sort_order, d.name, u.role DESC, u.full_name`,
    params
  );
  const submitted = rows.filter((r) => r.status && r.status !== 'draft').length;
  res.json({
    period: p,
    summary: {
      total: rows.length,
      submitted,
      approved: rows.filter((r) => r.status === 'approved').length,
      late: rows.filter((r) => r.is_late).length,
      missing: rows.length - submitted,
    },
    items: rows,
  });
}));

/* ---------- Xuất Excel ---------- */
router.get('/export', ah(async (req, res) => {
  const { params, where } = buildListFilter(req);
  const { rows } = await query(
    `SELECT r.*, u.full_name, u.employee_code, d.name AS department_name, c.name AS company_name,
            rv.full_name AS reviewer_name
       FROM reports r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN departments d ON d.id = r.department_id
       LEFT JOIN companies c ON c.id = r.company_id
       LEFT JOIN users rv ON rv.id = r.reviewer_id
      WHERE ${where.join(' AND ')}
      ORDER BY c.name, d.name, u.full_name, r.period_start
      LIMIT 5000`,
    params
  );
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? (await query('SELECT * FROM report_items WHERE report_id = ANY($1) ORDER BY report_id, sort_order', [ids])).rows
    : [];

  const wb = new ExcelJS.Workbook();
  wb.creator = 'AMACCAO - Báo cáo công việc';
  const header = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } } };

  const ws = wb.addWorksheet('Tổng hợp');
  ws.columns = [
    { header: 'STT', width: 6 }, { header: 'Công ty', width: 24 }, { header: 'Phòng ban', width: 22 },
    { header: 'Mã NV', width: 14 }, { header: 'Họ tên', width: 24 }, { header: 'Loại', width: 14 },
    { header: 'Kỳ báo cáo', width: 30 }, { header: 'Trạng thái', width: 12 }, { header: 'Nộp lúc', width: 18 },
    { header: 'Muộn', width: 8 }, { header: 'Tóm tắt', width: 50 }, { header: 'Khó khăn', width: 40 },
    { header: 'Đề xuất', width: 40 }, { header: 'Kế hoạch kỳ tới', width: 40 }, { header: 'Tự đánh giá', width: 10 },
    { header: 'Người duyệt', width: 22 }, { header: 'Đánh giá', width: 10 }, { header: 'Nhận xét', width: 40 },
  ];
  ws.getRow(1).eachCell((c) => Object.assign(c, header));
  rows.forEach((r, i) => ws.addRow([
    i + 1, r.company_name, r.department_name, r.employee_code, r.full_name, TYPE_LABEL[r.type],
    periodLabel(r.type, r.period_start), STATUS_LABEL[r.status],
    r.submitted_at ? new Date(r.submitted_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '',
    r.is_late ? 'Có' : '', r.summary, r.issues, r.proposals, r.next_plan, r.self_score, r.reviewer_name,
    r.rating, r.review_comment,
  ]));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: 'A1', to: 'R1' };

  const ws2 = wb.addWorksheet('Chi tiết công việc');
  ws2.columns = [
    { header: 'Họ tên', width: 24 }, { header: 'Phòng ban', width: 22 }, { header: 'Kỳ báo cáo', width: 30 },
    { header: 'Nội dung công việc', width: 60 }, { header: 'Kết quả', width: 50 },
    { header: 'Tiến độ (%)', width: 12 }, { header: 'Số giờ', width: 10 },
  ];
  ws2.getRow(1).eachCell((c) => Object.assign(c, header));
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  items.forEach((it) => {
    const r = byId[it.report_id];
    ws2.addRow([r.full_name, r.department_name, periodLabel(r.type, r.period_start), it.content, it.result, it.progress, it.hours]);
  });
  ws2.views = [{ state: 'frozen', ySplit: 1 }];
  [ws, ws2].forEach((s) => s.eachRow((row, n) => n > 1 && row.eachCell((c) => { c.alignment = { wrapText: true, vertical: 'top' }; })));

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="bao-cao-cong-viec-${today()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}));

/* ---------- Chi tiết ---------- */
router.get('/:id(\\d+)', ah(async (req, res) => {
  const r = await loadReport(req.params.id);
  if (!canView(req.user, r.user_id, r.company_id, r.department_id)) throw httpError(403, 'Bạn không có quyền xem báo cáo này');
  if (r.status === 'draft' && r.user_id !== req.user.id) throw httpError(403, 'Báo cáo chưa được nộp');
  const items = (await query(
    `SELECT ri.*, t.title AS task_title FROM report_items ri
       LEFT JOIN tasks t ON t.id = ri.task_id
      WHERE ri.report_id = $1 ORDER BY ri.sort_order`,
    [r.id]
  )).rows;
  const comments = (await query(
    `SELECT rc.*, u.full_name FROM report_comments rc JOIN users u ON u.id = rc.user_id
      WHERE rc.report_id = $1 ORDER BY rc.created_at`,
    [r.id]
  )).rows;
  const form = r.form_id ? (await query('SELECT id, name, fields FROM report_forms WHERE id=$1', [r.form_id])).rows[0] : null;
  res.json({
    ...r,
    form,
    period_label: periodLabel(r.type, r.period_start),
    items,
    comments,
    permissions: {
      edit: r.user_id === req.user.id && ['draft', 'rejected'].includes(r.status),
      withdraw: r.user_id === req.user.id && r.status === 'submitted',
      review: r.status === 'submitted' && canReview(req.user, r),
      delete: r.user_id === req.user.id && r.status === 'draft',
    },
  });
}));

/* ---------- Tạo mới ---------- */
router.post('/', ah(async (req, res) => {
  const b = validate(reportSchema, req.body);
  const p = getPeriod(b.type, b.date || today());
  if (p.start > today()) throw httpError(400, 'Không thể lập báo cáo cho kỳ chưa bắt đầu');
  const form = await loadForm(b.form_id);
  const custom = checkCustom(form, b.custom, b.submit);
  if (b.submit && !b.items.length && !b.summary && !(custom && Object.keys(custom).length)) throw httpError(400, 'Báo cáo cần ít nhất 1 công việc hoặc phần tóm tắt');

  const existing = await query('SELECT id FROM reports WHERE user_id=$1 AND type=$2 AND period_start=$3', [req.user.id, b.type, p.start]);
  if (existing.rows[0]) {
    throw Object.assign(httpError(409, `Bạn đã có ${TYPE_LABEL[b.type].toLowerCase()} cho kỳ này`), { extra: { id: existing.rows[0].id } });
  }
  const settings = await getSettings();
  const id = await tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO reports(user_id, company_id, department_id, type, period_start, period_end,
                           summary, issues, proposals, next_plan, self_score, status, submitted_at, is_late, form_id, custom)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [req.user.id, req.user.company_id, req.user.department_id, b.type, p.start, p.end,
       b.summary || null, b.issues || null, b.proposals || null, b.next_plan || null, b.self_score ?? null,
       b.submit ? 'submitted' : 'draft', b.submit ? new Date() : null,
       b.submit ? isLateNow(b.type, p.start, settings) : false,
       form ? form.id : null, custom ? JSON.stringify(custom) : null]
    );
    await saveItems(client, rows[0].id, req.user.id, b.items);
    if (b.submit) await syncTaskProgress(client, rows[0].id, req.user.id);
    return rows[0].id;
  });
  if (b.submit) await notifySubmitted({ id, type: b.type, period_start: p.start, department_id: req.user.department_id, company_id: req.user.company_id }, req.user);
  res.status(201).json({ id });
}));

/* ---------- Cập nhật (chỉ khi nháp / bị trả lại) ---------- */
router.put('/:id(\\d+)', ah(async (req, res) => {
  const r = await loadReport(req.params.id);
  if (r.user_id !== req.user.id) throw httpError(403, 'Chỉ người lập mới được sửa báo cáo');
  if (!['draft', 'rejected'].includes(r.status)) throw httpError(400, 'Báo cáo đã nộp, không thể sửa (hãy rút lại trước)');
  const b = validate(reportSchema.omit({ type: true, date: true }), req.body);
  const form = await loadForm(b.form_id || r.form_id);
  const custom = checkCustom(form, b.custom, b.submit);
  if (b.submit && !b.items.length && !b.summary && !(custom && Object.keys(custom).length)) throw httpError(400, 'Báo cáo cần ít nhất 1 công việc hoặc phần tóm tắt');
  const settings = await getSettings();
  await tx(async (client) => {
    await client.query(
      `UPDATE reports SET summary=$1, issues=$2, proposals=$3, next_plan=$4, self_score=$5, updated_at=NOW(),
              status = CASE WHEN $6 THEN 'submitted' ELSE status END,
              submitted_at = CASE WHEN $6 THEN NOW() ELSE submitted_at END,
              is_late = CASE WHEN $6 AND status = 'draft' THEN $7 ELSE is_late END,
              form_id=$9, custom=$10
        WHERE id=$8`,
      [b.summary || null, b.issues || null, b.proposals || null, b.next_plan || null, b.self_score ?? null,
       b.submit, isLateNow(r.type, r.period_start, settings), r.id,
       form ? form.id : null, custom ? JSON.stringify(custom) : null]
    );
    await saveItems(client, r.id, req.user.id, b.items);
    if (b.submit) await syncTaskProgress(client, r.id, req.user.id);
  });
  if (b.submit) await notifySubmitted(r, req.user);
  res.json({ id: r.id });
}));

/* ---------- Rút lại báo cáo đã nộp (chưa duyệt) ---------- */
router.post('/:id(\\d+)/withdraw', ah(async (req, res) => {
  const r = await loadReport(req.params.id);
  if (r.user_id !== req.user.id || r.status !== 'submitted') throw httpError(400, 'Không thể rút lại báo cáo này');
  await query(`UPDATE reports SET status='draft', updated_at=NOW() WHERE id=$1`, [r.id]);
  res.json({ ok: true });
}));

/* ---------- Duyệt / Trả lại ---------- */
router.post('/:id(\\d+)/review', ah(async (req, res) => {
  const b = validate(z.object({
    action: z.enum(['approve', 'reject']),
    comment: z.string().max(5000).optional().nullable(),
    rating: z.coerce.number().int().min(1).max(5).optional().nullable(),
  }), req.body);
  const r = await loadReport(req.params.id);
  if (r.status !== 'submitted') throw httpError(400, 'Báo cáo không ở trạng thái chờ duyệt');
  if (!canReview(req.user, r)) throw httpError(403, 'Bạn không có quyền duyệt báo cáo này');
  if (b.action === 'reject' && !b.comment) throw httpError(400, 'Vui lòng ghi rõ lý do trả lại');
  await query(
    `UPDATE reports SET status=$1, reviewer_id=$2, reviewed_at=NOW(), review_comment=$3, rating=$4, updated_at=NOW()
      WHERE id=$5`,
    [b.action === 'approve' ? 'approved' : 'rejected', req.user.id, b.comment || null, b.rating ?? null, r.id]
  );
  await notify(
    [r.user_id],
    `${TYPE_LABEL[r.type]} ${periodLabel(r.type, r.period_start)} đã được ${b.action === 'approve' ? 'duyệt' : 'trả lại'} bởi ${req.user.full_name}`,
    `/reports/${r.id}`
  );
  res.json({ ok: true });
}));

/* ---------- Duyệt hàng loạt ---------- */
router.post('/bulk-approve', ah(async (req, res) => {
  const { ids } = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(200) }), req.body);
  let done = 0;
  for (const id of ids) {
    const r = await loadReport(id).catch(() => null);
    if (!r || r.status !== 'submitted' || !canReview(req.user, r)) continue;
    await query(
      `UPDATE reports SET status='approved', reviewer_id=$1, reviewed_at=NOW(), updated_at=NOW() WHERE id=$2`,
      [req.user.id, id]
    );
    await notify([r.user_id], `${TYPE_LABEL[r.type]} ${periodLabel(r.type, r.period_start)} đã được duyệt`, `/reports/${id}`);
    done++;
  }
  res.json({ approved: done });
}));

/* ---------- Bình luận ---------- */
router.post('/:id(\\d+)/comments', ah(async (req, res) => {
  const { content } = validate(z.object({ content: z.string().trim().min(1).max(5000) }), req.body);
  const r = await loadReport(req.params.id);
  if (!canView(req.user, r.user_id, r.company_id, r.department_id) || r.status === 'draft') {
    throw httpError(403, 'Không thể bình luận báo cáo này');
  }
  const { rows } = await query(
    'INSERT INTO report_comments(report_id, user_id, content) VALUES ($1,$2,$3) RETURNING *',
    [r.id, req.user.id, content]
  );
  const participants = (await query('SELECT DISTINCT user_id FROM report_comments WHERE report_id=$1', [r.id])).rows.map((x) => x.user_id);
  await notify(
    [r.user_id, r.reviewer_id, ...participants].filter((id) => id !== req.user.id),
    `${req.user.full_name} bình luận về báo cáo của ${r.full_name} (${periodLabel(r.type, r.period_start)})`,
    `/reports/${r.id}`
  );
  res.status(201).json(rows[0]);
}));

/* ---------- Xóa bản nháp ---------- */
router.delete('/:id(\\d+)', ah(async (req, res) => {
  const r = await loadReport(req.params.id);
  if (r.user_id !== req.user.id || r.status !== 'draft') throw httpError(400, 'Chỉ xóa được bản nháp của chính mình');
  await query('DELETE FROM reports WHERE id=$1', [r.id]);
  res.json({ ok: true });
}));

module.exports = router;
