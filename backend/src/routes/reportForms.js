/**
 * Mẫu báo cáo tùy chỉnh (tham khảo 1Office: "Tùy chỉnh form báo cáo" + "Tab báo cáo tổng hợp")
 *  - Mỗi phòng ban / công ty / toàn tập đoàn có form riêng với các trường:
 *    text (ký tự), textarea (đoạn văn), number (số thực), integer (số nguyên), date, time, select, multiselect, radio
 *  - Trường bắt buộc, trường đưa lên báo cáo tổng hợp
 *  - Báo cáo tổng hợp theo kỳ + xuất Excel
 */
const router = require('express').Router();
const ExcelJS = require('exceljs');
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, requireRole, scopeWhere } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { periodLabel, today } = require('../lib/period');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('report'));

const TYPES = ['text', 'textarea', 'number', 'integer', 'date', 'time', 'select', 'multiselect', 'radio'];
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'truong';

const fieldSchema = z.object({
  key: z.string().max(40).optional(),
  label: z.string().trim().min(1).max(200),
  type: z.enum(TYPES),
  options: z.array(z.string().trim().min(1).max(200)).max(50).optional().default([]),
  required: z.boolean().optional().default(false),
  summary: z.boolean().optional().default(true),
  hint: z.string().max(300).optional().nullable(),
});
const formSchema = z.object({
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).optional().nullable(),
  company_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
  department_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
  types: z.array(z.enum(['daily', 'weekly', 'monthly'])).min(1),
  fields: z.array(fieldSchema).min(1).max(60),
  is_active: z.boolean().optional().default(true),
});

function normalizeFields(fields) {
  const used = new Set();
  return fields.map((f) => {
    let key = slug(f.key || f.label);
    let k = key; let i = 2;
    while (used.has(k)) k = `${key}_${i++}`;
    used.add(k);
    if (['select', 'multiselect', 'radio'].includes(f.type) && !f.options.length) {
      throw httpError(400, `Trường "${f.label}" cần ít nhất 1 lựa chọn`);
    }
    return { ...f, key: k };
  });
}

/** Kiểm tra quyền quản lý mẫu cho phạm vi (company, department) */
async function canManageForm(user, companyId, departmentId) {
  if (user.role === 'admin' || user.role === 'group_director') return true;
  if (user.role === 'company_director') return !!companyId && companyId === user.company_id;
  if (user.role === 'manager') return !!departmentId && departmentId === user.department_id;
  return false;
}
async function resolveScope(user, b) {
  if (b.department_id) {
    const d = (await query('SELECT company_id FROM departments WHERE id=$1', [b.department_id])).rows[0];
    if (!d) throw httpError(400, 'Phòng ban không tồn tại');
    b.company_id = d.company_id;
  }
  if (user.role === 'manager' && !b.department_id) { b.department_id = user.department_id; b.company_id = user.company_id; }
  if (user.role === 'company_director' && !b.company_id) b.company_id = user.company_id;
  if (!(await canManageForm(user, b.company_id, b.department_id))) throw httpError(403, 'Bạn chỉ tạo mẫu cho phạm vi mình quản lý');
}

const COLS = `f.*, c.name AS company_name, d.name AS department_name, u.full_name AS created_by_name,
  (SELECT COUNT(*) FROM reports r WHERE r.form_id = f.id) AS report_count`;
const FROM = `FROM report_forms f LEFT JOIN companies c ON c.id = f.company_id LEFT JOIN departments d ON d.id = f.department_id LEFT JOIN users u ON u.id = f.created_by`;

/** Mẫu áp dụng cho người dùng hiện tại: phòng ban -> công ty -> toàn tập đoàn */
async function formFor(user, type) {
  const { rows } = await query(
    `SELECT f.* FROM report_forms f
      WHERE f.is_active AND $1 = ANY(f.types)
        AND ((f.department_id = $2) OR (f.department_id IS NULL AND f.company_id = $3) OR (f.department_id IS NULL AND f.company_id IS NULL))
      ORDER BY (f.department_id IS NOT NULL) DESC, (f.company_id IS NOT NULL) DESC, f.id DESC LIMIT 1`,
    [type, user.department_id, user.company_id]
  );
  return rows[0] || null;
}

router.get('/for-me', ah(async (req, res) => {
  res.json(await formFor(req.user, req.query.type || 'daily'));
}));

router.get('/', ah(async (req, res) => {
  const u = req.user;
  const params = [];
  let where = 'TRUE';
  if (u.role === 'company_director') { params.push(u.company_id); where = `(f.company_id IS NULL OR f.company_id = $1)`; }
  else if (u.role === 'manager' || u.role === 'employee') {
    params.push(u.company_id, u.department_id);
    where = `(f.company_id IS NULL OR (f.company_id = $1 AND (f.department_id IS NULL OR f.department_id = $2)))`;
  }
  const { rows } = await query(`SELECT ${COLS} ${FROM} WHERE ${where} ORDER BY f.is_active DESC, c.name NULLS FIRST, d.name NULLS FIRST, f.name`, params);
  const out = [];
  for (const f of rows) out.push({ ...f, can_edit: await canManageForm(u, f.company_id, f.department_id) });
  res.json(out);
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const { rows } = await query(`SELECT ${COLS} ${FROM} WHERE f.id=$1`, [req.params.id]);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy mẫu báo cáo');
  res.json({ ...rows[0], can_edit: await canManageForm(req.user, rows[0].company_id, rows[0].department_id) });
}));

router.post('/', requireRole('manager'), ah(async (req, res) => {
  const b = validate(formSchema, req.body);
  await resolveScope(req.user, b);
  const fields = normalizeFields(b.fields);
  const { rows } = await query(
    `INSERT INTO report_forms(name, description, company_id, department_id, types, fields, is_active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [b.name, b.description || null, b.company_id, b.department_id, b.types, JSON.stringify(fields), b.is_active, req.user.id]
  );
  res.status(201).json({ id: rows[0].id });
}));

router.put('/:id(\\d+)', requireRole('manager'), ah(async (req, res) => {
  const f = (await query('SELECT * FROM report_forms WHERE id=$1', [req.params.id])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy mẫu báo cáo');
  if (!(await canManageForm(req.user, f.company_id, f.department_id))) throw httpError(403, 'Không có quyền sửa mẫu này');
  const b = validate(formSchema, req.body);
  await resolveScope(req.user, b);
  const fields = normalizeFields(b.fields);
  await query(`UPDATE report_forms SET name=$1, description=$2, company_id=$3, department_id=$4, types=$5, fields=$6, is_active=$7 WHERE id=$8`,
    [b.name, b.description || null, b.company_id, b.department_id, b.types, JSON.stringify(fields), b.is_active, f.id]);
  res.json({ ok: true });
}));

router.delete('/:id(\\d+)', requireRole('manager'), ah(async (req, res) => {
  const f = (await query('SELECT * FROM report_forms WHERE id=$1', [req.params.id])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy mẫu báo cáo');
  if (!(await canManageForm(req.user, f.company_id, f.department_id))) throw httpError(403, 'Không có quyền xóa mẫu này');
  const used = (await query('SELECT COUNT(*) AS n FROM reports WHERE form_id=$1', [f.id])).rows[0].n;
  if (used > 0) {
    await query('UPDATE report_forms SET is_active = FALSE WHERE id=$1', [f.id]);
    return res.json({ ok: true, deactivated: true, message: `Mẫu đã dùng trong ${used} báo cáo nên chỉ ngừng sử dụng (không xóa)` });
  }
  await query('DELETE FROM report_forms WHERE id=$1', [f.id]);
  res.json({ ok: true });
}));

/* ---------- Báo cáo tổng hợp theo mẫu ---------- */
const fmtVal = (f, v) => {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v)) return v.join(', ');
  if (f.type === 'date') return String(v).split('-').reverse().join('/');
  return v;
};

async function summaryData(req) {
  const form = (await query('SELECT * FROM report_forms WHERE id=$1', [req.params.id])).rows[0];
  if (!form) throw httpError(404, 'Không tìm thấy mẫu báo cáo');
  if (req.user.role === 'employee') throw httpError(403, 'Không có quyền');
  const params = [form.id];
  const where = ['r.form_id = $1', `r.status <> 'draft'`, scopeWhere(req.user, 'r', params)];
  const add = (cond, val) => { params.push(val); where.push(cond.replace('?', `$${params.length}`)); };
  if (req.query.type) add('r.type = ?', req.query.type);
  if (req.query.from) add('r.period_start >= ?::date', req.query.from);
  if (req.query.to) add('r.period_start <= ?::date', req.query.to);
  if (req.query.department_id) add('r.department_id = ?', req.query.department_id);
  const { rows } = await query(
    `SELECT r.id, r.type, r.period_start, r.status, r.submitted_at, r.is_late, r.rating, r.custom,
            u.full_name, u.employee_code, d.name AS department_name
       FROM reports r JOIN users u ON u.id = r.user_id LEFT JOIN departments d ON d.id = r.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.period_start DESC, d.name, u.full_name LIMIT 3000`,
    params
  );
  const fields = (form.fields || []).filter((f) => f.summary !== false);
  // Thống kê: tổng/TB cho trường số, đếm cho trường lựa chọn
  const stats = fields.map((f) => {
    const vals = rows.map((r) => (r.custom || {})[f.key]).filter((v) => v !== undefined && v !== null && v !== '');
    if (['number', 'integer'].includes(f.type)) {
      const nums = vals.map(Number).filter(Number.isFinite);
      const sum = nums.reduce((a, b) => a + b, 0);
      return { key: f.key, label: f.label, type: f.type, count: nums.length, sum: +sum.toFixed(2), avg: nums.length ? +(sum / nums.length).toFixed(2) : null };
    }
    if (['select', 'radio', 'multiselect'].includes(f.type)) {
      const counts = {};
      vals.flat().forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
      return { key: f.key, label: f.label, type: f.type, count: vals.length, counts };
    }
    return { key: f.key, label: f.label, type: f.type, count: vals.length };
  });
  return { form, fields, rows: rows.map((r) => ({ ...r, period_label: periodLabel(r.type, r.period_start) })), stats };
}

router.get('/:id(\\d+)/summary', ah(async (req, res) => res.json(await summaryData(req))));

router.get('/:id(\\d+)/export', ah(async (req, res) => {
  const { form, fields, rows, stats } = await summaryData(req);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tổng hợp');
  ws.columns = [
    { header: 'STT', width: 6 }, { header: 'Nhân viên', width: 24 }, { header: 'Phòng ban', width: 22 }, { header: 'Kỳ báo cáo', width: 28 },
    ...fields.map((f) => ({ header: f.label, width: f.type === 'textarea' ? 45 : 18 })), { header: 'Đánh giá', width: 10 },
  ];
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
  rows.forEach((r, i) => ws.addRow([i + 1, r.full_name, r.department_name, r.period_label, ...fields.map((f) => fmtVal(f, (r.custom || {})[f.key])), r.rating || '']));
  const sumRow = ['', 'TỔNG / TRUNG BÌNH', '', '', ...stats.map((s) => (s.sum !== undefined ? `Tổng ${s.sum} · TB ${s.avg ?? ''}` : s.counts ? Object.entries(s.counts).map(([k, v]) => `${k}: ${v}`).join('; ') : '')), ''];
  ws.addRow(sumRow).font = { bold: true };
  ws.eachRow((row, n) => n > 1 && row.eachCell((c) => { c.alignment = { wrapText: true, vertical: 'top' }; }));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="tong-hop-${slug(form.name)}-${today()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}));

module.exports = router;
module.exports.formFor = formFor;
