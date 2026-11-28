/**
 * Báo cáo tài chính (Work+): mẫu báo cáo tùy biến, các đơn vị nộp bằng Excel / PDF → dashboard kiểu Power BI.
 *  - Mẫu (fin_templates): cấu trúc dòng / cột, tần suất, hạn nộp. Có thể tạo mẫu mới từ 1 file Excel trống.
 *  - Bản nộp (fin_submissions): 1 mẫu × 1 công ty × 1 kỳ. Nộp lại cùng kỳ thì ghi đè.
 *  - Dữ liệu: theo công ty hoặc hợp nhất (cộng các công ty), so sánh công ty, xu hướng nhiều kỳ.
 *  - Theo dõi nộp: công ty × kỳ → đúng hạn / trễ / chưa nộp.
 */
const router = require('express').Router();
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { can } = require('../lib/perm');
const { parseWorkbook, parsePdfText, columnRole, norm, detectDate } = require('../lib/finParse');
const { pdfText } = require('../lib/textExtract');

router.use(requireAuth);
router.use(require('../lib/auth').requireApp('work'));

const FREQ = { '10d': '10 ngày', month: 'Tháng', quarter: 'Quý', year: 'Năm' };
const KIND = { matrix: 'Bảng chỉ tiêu', aging: 'Công nợ theo tuổi nợ', list: 'Danh sách chi tiết', statement: 'Báo cáo tài chính chuẩn' };
const STATEMENT_RE = [['B02', /ket qua (hoat dong |san xuat )?kinh doanh/], ['B01', /bang can doi ke toan|tinh hinh tai chinh/], ['B03', /luu chuyen tien te/]];

/* ---------- kỳ báo cáo ---------- */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1..12
function periodInfo(freq, key) {
  let m;
  if (freq === '10d' && (m = /^(\d{4})-(0[1-9]|1[0-2])-K([123])$/.exec(key))) {
    const [y, mo, k] = [+m[1], +m[2], +m[3]];
    return { key, start: `${y}-${pad(mo)}-${pad(k * 10 - 9)}`, end: `${y}-${pad(mo)}-${pad(k === 3 ? lastDay(y, mo) : k * 10)}`, label: `Kỳ ${k} T${mo}/${y}` };
  }
  if (freq === 'month' && (m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key))) return { key, start: `${m[1]}-${m[2]}-01`, end: `${m[1]}-${m[2]}-${pad(lastDay(+m[1], +m[2]))}`, label: `T${+m[2]}/${m[1]}` };
  if (freq === 'quarter' && (m = /^(\d{4})-Q([1-4])$/.exec(key))) { const mo = +m[2] * 3; return { key, start: `${m[1]}-${pad(mo - 2)}-01`, end: `${m[1]}-${pad(mo)}-${pad(lastDay(+m[1], mo))}`, label: `Q${m[2]}/${m[1]}` }; }
  if (freq === 'year' && /^\d{4}$/.test(key)) return { key, start: `${key}-01-01`, end: `${key}-12-31`, label: `Năm ${key}` };
  return null;
}
/** n kỳ gần nhất (kết thúc ≤ hôm nay + 1 kỳ), mới nhất trước */
function recentPeriods(freq, n = 12, from = new Date()) {
  const out = [];
  let y = from.getUTCFullYear(); let mo = from.getUTCMonth() + 1;
  if (freq === 'year') for (let i = 0; i < n; i++) out.push(String(y - i));
  else if (freq === 'quarter') { let q = Math.ceil(mo / 3); for (let i = 0; i < n; i++) { out.push(`${y}-Q${q}`); if (--q === 0) { q = 4; y--; } } }
  else if (freq === 'month') for (let i = 0; i < n; i++) { out.push(`${y}-${pad(mo)}`); if (--mo === 0) { mo = 12; y--; } }
  else {
    const d = from.getUTCDate(); let k = d <= 10 ? 1 : d <= 20 ? 2 : 3;
    for (let i = 0; i < n; i++) { out.push(`${y}-${pad(mo)}-K${k}`); if (--k === 0) { k = 3; if (--mo === 0) { mo = 12; y--; } } }
  }
  return out.map((k) => periodInfo(freq, k));
}
/** ngày theo giờ Việt Nam (UTC+7) */
const vnDay = (t) => iso(new Date(new Date(t).getTime() + 7 * 3600e3));
const dueDate = (tpl, end) => { const d = new Date(`${end}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + (tpl.due_days || 0)); return iso(d); };

/* ---------- phạm vi công ty ---------- */
async function companiesFor(user, action) {
  const sc = can(user, 'fin_report', action);
  if (!sc) return [];
  const all = (await query('SELECT id, name, code, block FROM companies ORDER BY name')).rows;
  if (sc === 'group') return all;
  const allow = new Set([user.company_id, ...(user.scope_company_ids || [])]);
  return all.filter((c) => allow.has(c.id));
}
/** bỏ tiền tố loại hình để so tên công ty */
const coreName = (s) => norm(s).replace(/\b(cong ty|tong cong ty|co phan|trach nhiem huu han|tnhh|cp|mtv|mot thanh vien|chi nhanh|tap doan)\b/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function findCompany(list, name) {
  const k = coreName(name); if (!k) return null;
  const exact = list.find((c) => coreName(c.name) === k);
  if (exact || /^(chi nhanh|nha may|van phong)/.test(norm(name))) return exact || null; // chi nhánh / nhà máy: không gộp vào công ty mẹ
  return list.find((c) => { const x = coreName(c.name); return x.length > 4 && (k.includes(x) || x.includes(k)); }) || null;
}
const canAddCompany = (u) => can(u, 'fin_report', 'create') === 'group' || !!can(u, 'fin_report', 'manage');
const canGroup = (u) => can(u, 'fin_report', 'view') === 'group';
const canManage = (u) => !!can(u, 'fin_report', 'manage');

/* ---------- khớp sheet với mẫu ---------- */
function statementOf(sheet) {
  const c = String(sheet.code || '').toUpperCase().match(/^B0[123]/);
  if (c) return c[0];
  const t = norm(`${sheet.title || ''} ${sheet.name || ''}`);
  return STATEMENT_RE.find(([, re]) => re.test(t))?.[0] || null;
}
/** so khớp tên chỉ tiêu (bỏ số thứ tự, so 3 từ đầu) */
const head3 = (s) => norm(String(s || '').replace(/^\s*([\dIVX]+(\.\d+)*[A-Z]?[.)]|[-+•])\s*/i, '').replace(/\(.*?\)/g, '')).split(' ').slice(0, 3).join(' ');
const simLabel = (a, b) => { const x = head3(a); const y = head3(b); return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x)); };
function matchScore(sheet, tpl) {
  if (tpl.kind === 'statement') {
    const st = statementOf(sheet); if (!st || !tpl.code.startsWith(st)) return 0;
    // cùng tiêu đề "Kết quả kinh doanh" nhưng mẫu quản trị nội bộ có mã số khác → phải khớp cả mã lẫn tên chỉ tiêu
    const tr = Object.fromEntries((tpl.rows || []).map((r) => [r.key, r.label]));
    const hits = sheet.rows.filter((r) => tr[r.key] && simLabel(r.label, tr[r.key])).length;
    return hits >= 5 || hits / Math.max(1, Object.keys(tr).length) >= 0.4 ? 600 + Math.round((300 * hits) / Object.keys(tr).length) : 0;
  }
  let s = 0;
  // mã mẫu ghi trên file hay bị chép nhầm giữa các sheet → chỉ cộng điểm, cấu trúc dòng/cột mới quyết định
  if (sheet.code && norm(sheet.code).replace(/\s/g, '') === norm(tpl.code).replace(/\s/g, '')) s += 40;
  const lab = new Map((tpl.rows || []).map((r) => [r.key, r.label]));
  const keys = new Set(lab.keys());
  // dòng khớp = cùng mã dòng VÀ tên chỉ tiêu tương tự (tránh nhầm khi 2 mẫu đều đánh số 1, 2, 3…)
  const hit = sheet.rows.filter((r) => keys.has(r.key) && simLabel(r.label, lab.get(r.key))).length;
  const overlap = keys.size ? hit / keys.size : 0;
  if (tpl.sheet_name && norm(tpl.sheet_name) === norm(sheet.name) && overlap >= 0.3) s += 300; // tên sheet chỉ cộng khi cấu trúc cũng khớp
  if (norm(tpl.name) && norm(sheet.title || '').includes(norm(tpl.name))) s += 200;
  if (keys.size) s += Math.round(400 * overlap);
  const tc = tpl.columns || [];
  if (tc.length) s += Math.round((100 * tc.filter((c) => sheet.columns.some((x) => x.key === c.key || norm(x.label) === norm(c.label))).length) / tc.length);
  return s;
}
/** Đổi khóa cột của sheet sang khóa cột của mẫu (theo mã cột → nhãn → thứ tự cột số) */
function mapToTemplate(sheet, tpl) {
  const tcols = tpl.columns || [];
  const map = {};
  if (tpl.kind === 'statement' && !sheet.columns.some((c) => c.key === 'cur')) {
    const nums = sheet.columns.filter((c) => c.type === 'number' && !['note', 'pct'].includes(columnRole(c.label)));
    if (nums[0]) map[nums[0].key] = 'cur';
    if (nums[1]) map[nums[1].key] = 'prev';
  } else {
    for (const c of sheet.columns) {
      const t = tcols.find((x) => x.key === c.key) || tcols.find((x) => norm(x.label) === norm(c.label));
      map[c.key] = t ? t.key : c.key;
    }
  }
  const values = {};
  for (const [rk, rv] of Object.entries(sheet.values || {})) {
    values[rk] = {};
    for (const [ck, v] of Object.entries(rv)) if (map[ck]) values[rk][map[ck]] = v;
  }
  const columns = tpl.kind === 'statement' ? tcols : sheet.columns.map((c) => ({ ...c, key: map[c.key] }));
  return { columns, rows: sheet.rows, values };
}

async function readFile(b64, name) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 30 * 1024 * 1024) throw httpError(400, 'File quá lớn (tối đa 30MB)');
  const isPdf = /\.pdf$/i.test(name) || buf.slice(0, 4).toString() === '%PDF';
  let sheets;
  if (isPdf) {
    const text = await pdfText(buf);
    sheets = parsePdfText(text || '');
    if (!sheets.length) throw httpError(400, 'Không đọc được bảng số liệu trong PDF (chỉ hỗ trợ PDF có chữ của BCTC B01/B02/B03; PDF ảnh scan hãy xuất Excel từ phần mềm kế toán)');
  } else {
    try { sheets = parseWorkbook(buf); } catch { throw httpError(400, 'File Excel không hợp lệ'); }
    if (!sheets.length) throw httpError(400, 'Không tìm thấy bảng báo cáo nào trong file (cần có dòng tiêu đề "TT / Chỉ tiêu" hoặc dòng đánh số cột A, B, 01, 02…)');
  }
  return { buf, sheets, source: isPdf ? 'pdf' : 'excel' };
}

/* ================= Meta & mẫu ================= */
router.get('/meta', ah(async (req, res) => {
  const u = req.user;
  res.json({
    freqs: FREQ, kinds: KIND,
    companies: await companiesFor(u, 'view'),
    submit_companies: await companiesFor(u, 'create'),
    can_group: canGroup(u), can_manage: canManage(u), can_add_company: canAddCompany(u), can_delete: !!can(u, 'fin_report', 'delete'),
  });
}));

router.get('/templates', ah(async (req, res) => {
  if (!can(req.user, 'fin_report', 'view') && !can(req.user, 'fin_report', 'create')) throw httpError(403, 'Bạn chưa được cấp quyền báo cáo tài chính');
  const all = req.query.all === '1' && canManage(req.user);
  const r = await query(`SELECT t.id, t.code, t.name, t.freq, t.due_days, t.due_note, t.group_name, t.kind, t.unit, t.builtin, t.is_active, t.sort_order, t.company_ids, t.created_at, t.accumulate, t.default_basis,
      jsonb_array_length(t.rows) AS row_count, jsonb_array_length(t.columns) AS col_count,
      (SELECT COUNT(*)::int FROM fin_submissions s WHERE s.template_id = t.id) AS sub_count,
      (SELECT MAX(period_key) FROM fin_submissions s WHERE s.template_id = t.id) AS last_period
    FROM fin_templates t ${all ? '' : 'WHERE t.is_active'} ORDER BY t.group_name NULLS LAST, t.sort_order, t.id`);
  res.json(r.rows);
}));

router.get('/templates/:id', ah(async (req, res) => {
  const t = (await query('SELECT * FROM fin_templates WHERE id = $1', [req.params.id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  res.json({ ...t, periods: recentPeriods(t.freq, 12) });
}));

const tplSchema = z.object({
  code: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(255),
  freq: z.enum(['10d', 'month', 'quarter', 'year']), due_days: z.coerce.number().int().min(0).max(120).default(3),
  due_note: z.string().trim().max(120).optional().nullable(), group_name: z.string().trim().max(120).optional().nullable(),
  kind: z.enum(['matrix', 'aging', 'list', 'statement']).default('matrix'), unit: z.string().trim().max(40).optional().nullable(),
  is_active: z.boolean().optional().default(true),
  company_ids: z.array(z.coerce.number().int().positive()).max(500).optional().default([]),
  accumulate: z.enum(['none', 'flow']).optional().default('none'), default_basis: z.enum(['ytd', 'period']).optional().default('period'),
  columns: z.array(z.object({ key: z.string().max(40), label: z.string().max(255), type: z.enum(['text', 'number', 'percent']).default('number') })).max(80).optional(),
  rows: z.array(z.object({ key: z.string().max(120), label: z.string().max(500), tt: z.string().max(20).optional().default(''), code: z.string().max(20).optional().nullable(), level: z.number().int().min(0).max(6).default(0), total: z.boolean().optional() })).max(2000).optional(),
});

/** Tạo / cập nhật mẫu từ 1 file Excel (mẫu trống hoặc đã điền) */
router.post('/templates/parse', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Chỉ người quản lý mẫu báo cáo mới tạo mẫu');
  const { file, file_name } = req.body || {};
  if (!file) throw httpError(400, 'Chưa chọn file');
  const { sheets } = await readFile(file, file_name || '');
  res.json(sheets.map((s, i) => ({ index: i, name: s.name, code: s.code, title: s.title, unit: s.unit, kind: /tuoi no|qua han/.test(norm(s.columns.map((c) => c.label).join(' '))) ? 'aging' : statementOf(s) ? 'statement' : 'matrix', columns: s.columns, rows: s.rows })));
}));

router.post('/templates', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Không có quyền quản lý mẫu');
  const b = validate(tplSchema, req.body);
  if (!b.columns?.length || !b.rows?.length) throw httpError(400, 'Mẫu cần có cột và dòng (tạo từ file Excel)');
  const r = await query(`INSERT INTO fin_templates(code, name, freq, due_days, due_note, group_name, kind, unit, columns, rows, is_active, created_by, company_ids, accumulate, default_basis, sort_order)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,(SELECT COALESCE(MAX(sort_order),0)+1 FROM fin_templates)) RETURNING id`,
  [b.code, b.name, b.freq, b.due_days, b.due_note || null, b.group_name || null, b.kind, b.unit || null, JSON.stringify(b.columns), JSON.stringify(b.rows), b.is_active, req.user.id, b.company_ids, b.accumulate, b.default_basis]);
  res.status(201).json({ id: r.rows[0].id });
}));

router.put('/templates/:id', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Không có quyền quản lý mẫu');
  const b = validate(tplSchema, req.body);
  const r = await query(`UPDATE fin_templates SET code=$2, name=$3, freq=$4, due_days=$5, due_note=$6, group_name=$7, kind=$8, unit=$9, is_active=$10, company_ids=$13, accumulate=$14, default_basis=$15,
      columns = COALESCE($11::jsonb, columns), rows = COALESCE($12::jsonb, rows) WHERE id = $1 RETURNING id`,
  [req.params.id, b.code, b.name, b.freq, b.due_days, b.due_note || null, b.group_name || null, b.kind, b.unit || null, b.is_active,
    b.columns?.length ? JSON.stringify(b.columns) : null, b.rows?.length ? JSON.stringify(b.rows) : null, b.company_ids, b.accumulate, b.default_basis]);
  if (!r.rowCount) throw httpError(404, 'Không tìm thấy mẫu');
  res.json({ ok: true });
}));

router.delete('/templates/:id', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Không có quyền quản lý mẫu');
  const n = (await query('SELECT COUNT(*)::int n FROM fin_submissions WHERE template_id = $1', [req.params.id])).rows[0].n;
  if (n) { await query('UPDATE fin_templates SET is_active = FALSE WHERE id = $1', [req.params.id]); return res.json({ ok: true, archived: true }); }
  await query('DELETE FROM fin_templates WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/** Tải file Excel mẫu trống để các đơn vị điền */
router.get('/templates/:id/xlsx', ah(async (req, res) => {
  const t = (await query('SELECT * FROM fin_templates WHERE id = $1', [req.params.id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet((t.sheet_name || t.code).replace(/[\\/*?:[\]]/g, '-').slice(0, 31));
  const cols = t.columns;
  ws.addRow([t.code]); ws.addRow([t.name.toUpperCase()]); ws.addRow([`ĐVT: ${t.unit || 'đồng'}`]); ws.addRow([]);
  const hasCode = t.rows.some((r) => r.code);
  const head = ['TT', 'Chỉ tiêu', ...(hasCode ? ['Mã'] : []), ...cols.map((c) => c.label)];
  const idx = ['A', 'B', ...(hasCode ? ['C'] : []), ...cols.map((c) => (/^\d+$/.test(c.key) ? c.key : c.key.replace(/^c/, '')))];
  const h = ws.addRow(head); ws.addRow(idx);
  h.font = { bold: true }; h.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
  for (const r of t.rows) {
    const row = ws.addRow([r.tt || '', `${'   '.repeat(r.level || 0)}${r.label}`, ...(hasCode ? [r.code || ''] : []), ...cols.map(() => null)]);
    if ((r.level || 0) === 0 || r.total) row.font = { bold: true };
  }
  ws.getColumn(2).width = 48; cols.forEach((_, i) => { ws.getColumn(i + (hasCode ? 4 : 3)).width = 16; });
  ws.getRow(1).font = { italic: true }; ws.getRow(2).font = { bold: true, size: 13 };
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${t.code.replace(/[/\\]/g, '-')}.xlsx`)}`);
  await wb.xlsx.write(res); res.end();
}));

/* ================= Công ty nộp báo cáo (thêm nhanh) ================= */
/** Tìm công ty theo tên (bỏ loại hình), chưa có thì tạo mới với mã viết tắt tự sinh */
async function ensureCompany(name, code0, block) {
  const all = (await query('SELECT id, name, code, block FROM companies')).rows;
  const same = all.find((c) => coreName(c.name) === coreName(name));
  if (same) return { ...same, existed: true };
  let code = (code0 || '').toUpperCase().replace(/[^A-Z0-9_.-]/g, '');
  if (!code) {
    const words = coreName(name).split(' ').filter(Boolean);
    code = (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] || 'CTY').slice(0, 6)).toUpperCase().slice(0, 10);
  }
  let c = code; let i = 2;
  while (all.some((x) => x.code.toUpperCase() === c)) c = `${code}${i++}`.slice(0, 20);
  const r = await query('INSERT INTO companies(code, name, block, sort_order) VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM companies)) RETURNING id, name, code, block', [c, name.trim(), block || null]);
  return { ...r.rows[0], created: true };
}
router.post('/companies', ah(async (req, res) => {
  if (!canAddCompany(req.user)) throw httpError(403, 'Chỉ Ban TC / người được nộp báo cáo toàn tập đoàn mới thêm công ty');
  const b = validate(z.object({ name: z.string().trim().min(3).max(255), code: z.string().trim().max(20).optional().nullable(), block: z.string().trim().max(80).optional().nullable() }), req.body);
  const c = await ensureCompany(b.name, b.code, b.block);
  res.status(c.existed ? 200 : 201).json(c);
}));
/** Gán khối cho các công ty (người quản lý mẫu) */
router.put('/company-blocks', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Chỉ người quản lý mẫu báo cáo mới sắp xếp khối công ty');
  const b = validate(z.object({ items: z.array(z.object({ id: z.coerce.number().int().positive(), block: z.string().trim().max(80).optional().nullable() })).max(1000) }), req.body);
  for (const it of b.items) await query('UPDATE companies SET block = $2 WHERE id = $1', [it.id, it.block || null]);
  res.json({ ok: true });
}));
/** công ty nộp: id có sẵn, hoặc tên in trên file → tự tạo (người có quyền thêm công ty) */
async function resolveCompany(user, b) {
  if (b.company_id) return b.company_id;
  if (!b.company_name) throw httpError(400, 'Chưa chọn đơn vị nộp');
  if (!canAddCompany(user)) throw httpError(403, 'Bạn không được tạo công ty mới – chọn đơn vị có sẵn');
  return (await ensureCompany(b.company_name)).id;
}

/* ================= Nộp báo cáo ================= */
/** Xem trước: đọc file, gợi ý mẫu phù hợp cho từng sheet */
router.post('/upload/preview', ah(async (req, res) => {
  if (!(await companiesFor(req.user, 'create')).length) throw httpError(403, 'Bạn chưa được cấp quyền nộp báo cáo tài chính');
  const { file, file_name, template_id } = req.body || {};
  if (!file) throw httpError(400, 'Chưa chọn file');
  const { sheets, source } = await readFile(file, file_name || '');
  const fileDate = detectDate(String(file_name || '').replace(/\.\w+$/, ''));
  const tpls = (await query('SELECT * FROM fin_templates WHERE is_active')).rows;
  const out = sheets.map((s, i) => {
    const scored = tpls.map((t) => ({ t, sc: matchScore(s, t) })).sort((a, b) => b.sc - a.sc);
    const forced = template_id ? tpls.find((t) => t.id === Number(template_id)) : null;
    const best = forced ? { t: forced, sc: matchScore(s, forced) } : scored[0];
    const ok = best && best.sc >= 120;
    const m = ok ? mapToTemplate(s, best.t) : null;
    const filled = Object.values(m ? m.values : s.values || {}).reduce((n, v) => n + Object.values(v).filter((x) => typeof x === 'number' && x !== 0).length, 0);
    return { index: i, name: s.name, code: s.code, title: s.title, unit: s.unit, as_of: s.as_of || fileDate, as_from: s.as_from, rows: s.rows.length, filled,
      template_id: ok ? best.t.id : null, score: best?.sc || 0, cols: s.columns.length,
      kind_guess: statementOf(s) ? 'statement' : s.columns.some((c) => columnRole(c.label) === 'bucket') ? 'aging' : 'matrix',
      flow_guess: /ket qua|chi phi|doanh thu|luu chuyen|loi nhuan/.test(norm(s.title || '')),
      sample: m ? s.rows.slice(0, 6).map((r) => ({ label: r.label, values: m.values[r.key] || {} })) : [] };
  });
  // 1 mẫu chỉ gợi ý cho sheet khớp nhất (tránh sheet tổng hợp ghi đè sheet chi tiết)
  const bestOf = {};
  for (const x of out) if (x.template_id && (!bestOf[x.template_id] || bestOf[x.template_id].score < x.score)) bestOf[x.template_id] = x;
  for (const x of out) if (x.template_id && bestOf[x.template_id] !== x) { x.alt_template_id = x.template_id; x.template_id = null; }
  if (template_id) out.sort((a, b) => b.score - a.score);
  const org = sheets.map((x) => x.org).find(Boolean) || null;
  const comp = org ? findCompany(await companiesFor(req.user, 'create'), org) : null;
  res.json({ source, sheets: out, org, company_id: comp?.id || null });
}));

const commitSchema = z.object({
  file: z.string().min(10), file_name: z.string().max(255).optional().default('bao-cao'),
  company_id: z.coerce.number().int().positive().optional().nullable(), company_name: z.string().trim().min(3).max(255).optional().nullable(), period_key: z.string().max(12).optional(),
  note: z.string().max(2000).optional().nullable(),
  items: z.array(z.object({ index: z.coerce.number().int().min(0), template_id: z.coerce.number().int().positive(), period_key: z.string().max(12).optional(), basis: z.enum(['ytd', 'period']).optional() })).min(1).max(30),
});
router.post('/upload/commit', ah(async (req, res) => {
  const b = validate(commitSchema, req.body);
  b.company_id = await resolveCompany(req.user, b);
  if (!(await companiesFor(req.user, 'create')).some((c) => c.id === b.company_id)) throw httpError(403, 'Bạn không được nộp báo cáo cho công ty này');
  if (new Set(b.items.map((i) => i.template_id)).size !== b.items.length) throw httpError(400, 'Mỗi mẫu báo cáo chỉ chọn 1 sheet trong 1 lần nộp');
  const { buf, sheets, source } = await readFile(b.file, b.file_name);
  const saved = [];
  await tx(async (c) => {
    for (const it of b.items) {
      const s = sheets[it.index]; if (!s) throw httpError(400, `Không có sheet số ${it.index + 1}`);
      const t = (await c.query('SELECT * FROM fin_templates WHERE id = $1', [it.template_id])).rows[0];
      if (!t) throw httpError(400, 'Mẫu báo cáo không tồn tại');
      const pk = it.period_key || b.period_key;
      const p = periodInfo(t.freq, pk || '');
      if (!p) throw httpError(400, `Kỳ "${pk || ''}" không đúng định dạng kỳ ${FREQ[t.freq]} của mẫu ${t.code}`);
      const m = mapToTemplate(s, t);
      const basis = it.basis || guessBasis(t, p, s.as_from);
      const r = await c.query(`INSERT INTO fin_submissions(template_id, company_id, period_key, period_end, columns, rows, values, unit, source, file_name, file_data, note, submitted_by, basis, period_start)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT (template_id, company_id, period_key) DO UPDATE SET period_end=EXCLUDED.period_end, columns=EXCLUDED.columns, rows=EXCLUDED.rows,
          values=EXCLUDED.values, unit=EXCLUDED.unit, source=EXCLUDED.source, file_name=EXCLUDED.file_name, file_data=EXCLUDED.file_data,
          note=EXCLUDED.note, submitted_by=EXCLUDED.submitted_by, basis=EXCLUDED.basis, period_start=EXCLUDED.period_start, submitted_at=NOW()
        RETURNING id, (xmax <> 0) AS replaced`,
      [t.id, b.company_id, p.key, p.end, JSON.stringify(m.columns), JSON.stringify(m.rows), JSON.stringify(m.values), s.unit || t.unit, source, b.file_name, buf, b.note || null, req.user.id, basis, /^\d{4}-/.test(s.as_from || '') ? s.as_from : null]);
      saved.push({ id: r.rows[0].id, template: t.code, replaced: r.rows[0].replaced, period: p.label, basis });
    }
  });
  res.status(201).json({ saved, company_id: b.company_id });
}));

/** Báo cáo mới chưa có mẫu: tạo mẫu từ chính file đó + lưu luôn số liệu (người quản lý mẫu) */
const newTplSchema = z.object({
  file: z.string().min(10), file_name: z.string().max(255).optional().default('bao-cao'),
  company_id: z.coerce.number().int().positive().optional().nullable(), company_name: z.string().trim().min(3).max(255).optional().nullable(), note: z.string().max(2000).optional().nullable(),
  sheets: z.array(z.object({
    index: z.coerce.number().int().min(0), template_id: z.coerce.number().int().positive().optional().nullable(),
    code: z.string().trim().max(60).optional(), name: z.string().trim().max(255).optional(),
    freq: z.enum(['10d', 'month', 'quarter', 'year']).optional(), kind: z.enum(['matrix', 'aging', 'list', 'statement']).optional(),
    accumulate: z.enum(['none', 'flow']).optional(), group_name: z.string().trim().max(120).optional().nullable(),
    period_key: z.string().max(12), basis: z.enum(['ytd', 'period']).optional(),
  })).min(1).max(30),
});
router.post('/upload/new-template', ah(async (req, res) => {
  if (!canManage(req.user)) throw httpError(403, 'Chỉ người quản lý mẫu báo cáo mới tạo mẫu mới');
  const b = validate(newTplSchema, req.body);
  b.company_id = await resolveCompany(req.user, b);
  if (!(await companiesFor(req.user, 'create')).some((c) => c.id === b.company_id)) throw httpError(403, 'Bạn không được nộp báo cáo cho công ty này');
  const { buf, sheets, source } = await readFile(b.file, b.file_name);
  const out = [];
  await tx(async (c) => {
    for (const it of b.sheets) {
      const s = sheets[it.index]; if (!s) throw httpError(400, `Không có sheet số ${it.index + 1}`);
      let t;
      if (it.template_id) t = (await c.query('SELECT * FROM fin_templates WHERE id = $1', [it.template_id])).rows[0];
      else {
        if (!it.code || !it.name || !it.freq) throw httpError(400, `Sheet "${s.name}": cần mã mẫu, tên và tần suất`);
        if ((await c.query('SELECT 1 FROM fin_templates WHERE lower(code) = lower($1)', [it.code])).rowCount) throw httpError(409, `Mã mẫu ${it.code} đã tồn tại`);
        t = (await c.query(`INSERT INTO fin_templates(code, name, freq, due_days, group_name, kind, unit, columns, rows, sheet_name, created_by, accumulate, default_basis, sort_order)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,(SELECT COALESCE(MAX(sort_order),0)+1 FROM fin_templates)) RETURNING *`,
        [it.code, it.name, it.freq, it.freq === '10d' ? 2 : it.freq === 'month' ? 5 : 25, it.group_name || 'Mẫu bổ sung', it.kind || 'matrix', s.unit,
          JSON.stringify(s.columns), JSON.stringify(s.rows), s.name, req.user.id, it.accumulate || 'none', it.basis || 'period'])).rows[0];
      }
      if (!t) throw httpError(400, 'Mẫu báo cáo không tồn tại');
      const p = periodInfo(t.freq, it.period_key);
      if (!p) throw httpError(400, `Kỳ "${it.period_key}" không đúng định dạng kỳ ${FREQ[t.freq]}`);
      const m = mapToTemplate(s, t);
      const basis = it.basis || guessBasis(t, p, s.as_from);
      await c.query(`INSERT INTO fin_submissions(template_id, company_id, period_key, period_end, columns, rows, values, unit, source, file_name, file_data, note, submitted_by, basis, period_start)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT (template_id, company_id, period_key) DO UPDATE SET columns=EXCLUDED.columns, rows=EXCLUDED.rows, values=EXCLUDED.values, unit=EXCLUDED.unit,
          file_name=EXCLUDED.file_name, file_data=EXCLUDED.file_data, basis=EXCLUDED.basis, submitted_by=EXCLUDED.submitted_by, submitted_at=NOW()`,
      [t.id, b.company_id, p.key, p.end, JSON.stringify(m.columns), JSON.stringify(m.rows), JSON.stringify(m.values), s.unit || t.unit, source, b.file_name, buf, b.note || null, req.user.id, basis, /^\d{4}-/.test(s.as_from || '') ? s.as_from : null]);
      out.push({ template_id: t.id, code: t.code, created: !it.template_id, period: p.key, period_label: p.label });
    }
  });
  res.status(201).json({ saved: out, company_id: b.company_id });
}));

router.get('/submissions', ah(async (req, res) => {
  const comps = await companiesFor(req.user, 'view');
  const own = await companiesFor(req.user, 'create');
  const ids = [...new Set([...comps, ...own].map((c) => c.id))];
  const p = [ids]; let w = 's.company_id = ANY($1::int[])';
  if (req.query.template_id) { p.push(req.query.template_id); w += ` AND s.template_id = $${p.length}`; }
  if (req.query.company_id) { p.push(req.query.company_id); w += ` AND s.company_id = $${p.length}`; }
  const r = await query(`SELECT s.id, s.template_id, t.code AS template_code, t.name AS template_name, t.freq, t.due_days, s.company_id, co.name AS company_name,
      s.period_key, s.period_end::text AS period_end, s.basis, s.unit, s.source, s.file_name, s.note, s.submitted_at, u.full_name AS submitted_by_name
    FROM fin_submissions s JOIN fin_templates t ON t.id = s.template_id JOIN companies co ON co.id = s.company_id
    LEFT JOIN users u ON u.id = s.submitted_by WHERE ${w} ORDER BY s.submitted_at DESC LIMIT 300`, p);
  res.json(r.rows.map((x) => {
    const due = dueDate(x, x.period_end);
    return { ...x, period_label: periodInfo(x.freq, x.period_key)?.label || x.period_key, due, late: vnDay(x.submitted_at) > due };
  }));
}));

router.get('/submissions/:id/file', ah(async (req, res) => {
  const s = (await query('SELECT company_id, file_name, file_data, source FROM fin_submissions WHERE id = $1', [req.params.id])).rows[0];
  if (!s || !s.file_data) throw httpError(404, 'Không có file');
  const ok = [...(await companiesFor(req.user, 'view')), ...(await companiesFor(req.user, 'create'))].some((c) => c.id === s.company_id);
  if (!ok) throw httpError(403, 'Không có quyền');
  res.setHeader('Content-Type', s.source === 'pdf' ? 'application/pdf' : 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(s.file_name || 'bao-cao')}`);
  res.end(s.file_data);
}));

router.delete('/submissions/:id', ah(async (req, res) => {
  const s = (await query('SELECT company_id, submitted_by FROM fin_submissions WHERE id = $1', [req.params.id])).rows[0];
  if (!s) throw httpError(404, 'Không tìm thấy');
  const sc = can(req.user, 'fin_report', 'delete');
  const ok = s.submitted_by === req.user.id || sc === 'group' || (sc && [req.user.company_id, ...(req.user.scope_company_ids || [])].includes(s.company_id));
  if (!ok) throw httpError(403, 'Không có quyền xóa bản nộp này');
  await query('DELETE FROM fin_submissions WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ================= Dữ liệu dashboard ================= */
function addValues(dst, src) {
  for (const [rk, rv] of Object.entries(src || {})) {
    dst[rk] ||= {};
    for (const [ck, v] of Object.entries(rv)) if (typeof v === 'number') dst[rk][ck] = (dst[rk][ck] || 0) + v;
  }
  return dst;
}
function mergeRows(base, extra) {
  const seen = new Set(base.map((r) => r.key)); const out = [...base];
  for (const r of extra) if (!seen.has(r.key)) { seen.add(r.key); out.push(r); }
  return out;
}

/* ---------- lũy kế (YTD) ↔ trong kỳ ---------- */
/** File ghi "Từ 01/01 … đến cuối kỳ" mà kỳ không bắt đầu từ 01/01 → số lũy kế */
function guessBasis(t, p, asFrom) {
  if (t.accumulate !== 'flow') return 'period';
  if (asFrom === 'ytd') return 'ytd';
  if (/^\d{4}-\d{2}-\d{2}$/.test(asFrom || '')) return asFrom.slice(5) === '01-01' && p.start.slice(5) !== '01-01' ? 'ytd' : 'period';
  return t.default_basis || 'period';
}
const dayBefore = (d) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return iso(x); };
/** a ± b cho các cột số (bỏ cột %, giữ cột chữ của a) */
function combine(a, b, numKeys, sign) {
  const out = {};
  for (const rk of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const ra = a?.[rk] || {}; const rb = b?.[rk] || {}; const o = {};
    for (const ck of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
      if (numKeys.has(ck)) { const x = typeof ra[ck] === 'number' ? ra[ck] : 0; const y = typeof rb[ck] === 'number' ? rb[ck] : 0; if (typeof ra[ck] === 'number' || typeof rb[ck] === 'number') o[ck] = x + sign * y; }
      else if (typeof ra[ck] === 'string') o[ck] = ra[ck];
    }
    out[rk] = o;
  }
  return out;
}
/** Tính cả số lũy kế và số trong kỳ cho từng bản nộp (theo từng công ty, nối tiếp các kỳ trong năm) */
function deriveBases(t, subs, columns) {
  const numKeys = new Set(columns.filter((c) => c.type === 'number').map((c) => c.key));
  const byCo = {};
  for (const s of subs) (byCo[s.company_id] ||= []).push(s);
  for (const list of Object.values(byCo)) {
    list.sort((a, b) => (a.period_end < b.period_end ? -1 : 1));
    let prev = null; // { end, ytd }
    for (const s of list) {
      const p = periodInfo(t.freq, s.period_key) || { start: `${s.period_end.slice(0, 4)}-01-01`, end: s.period_end };
      const firstOfYear = p.start.slice(5) === '01-01';
      const chained = prev && prev.end === dayBefore(p.start) && prev.ytd && prev.end.slice(0, 4) === p.end.slice(0, 4);
      if (s.basis === 'ytd') { s.ytd = s.values; s.per = firstOfYear ? s.values : chained ? combine(s.values, prev.ytd, numKeys, -1) : null; }
      else { s.per = s.values; s.ytd = firstOfYear ? s.values : chained ? combine(prev.ytd, s.values, numKeys, 1) : null; }
      prev = { end: p.end, ytd: s.ytd };
    }
  }
}

/** ?template_id&period=&company=all|<id>&view=ytd|period */
/** Hỏi AI / nhận xét về số liệu báo cáo tài chính đang xem (trình duyệt gửi đúng bảng số liệu người dùng đang thấy) */
router.post('/ai-ask', ah(async (req, res) => {
  const b = validate(z.object({ question: z.string().trim().min(2).max(1000), context: z.string().min(5).max(200000), title: z.string().max(200).optional(),
    history: z.array(z.object({ role: z.string(), text: z.string().max(5000) })).max(12).optional().default([]) }), req.body);
  if (!(await companiesFor(req.user, 'view')).length) throw httpError(403, 'Bạn không có quyền xem báo cáo tài chính');
  res.json(await require('../lib/aiAsk').ask({ question: b.question, history: b.history, title: b.title || 'Báo cáo tài chính', context: b.context, userId: req.user.id, purpose: 'finance-ask' }));
}));

router.get('/data', ah(async (req, res) => {
  const t = (await query('SELECT * FROM fin_templates WHERE id = $1', [req.query.template_id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  let comps = await companiesFor(req.user, 'view');
  if (!comps.length) throw httpError(403, 'Bạn chưa được cấp quyền xem báo cáo tài chính');
  // chỉ lấy nhóm công ty (khối / danh sách đơn vị của dashboard)
  const only = String(req.query.only || '').split(',').map(Number).filter(Boolean);
  if (only.length) comps = comps.filter((c) => only.includes(c.id));
  const cids = comps.map((c) => c.id);
  const subs0 = (await query(`SELECT id, company_id, period_key, period_end::text AS period_end, columns, rows, values, unit, submitted_at, basis
    FROM fin_submissions WHERE template_id = $1 AND company_id = ANY($2::int[]) ORDER BY period_end DESC`, [t.id, cids])).rows;
  // mẫu chỉ tiêu phát sinh: quy đổi về cùng 1 cách xem (lũy kế / trong kỳ)
  const flow = t.accumulate === 'flow';
  const view = flow ? (['ytd', 'period'].includes(req.query.view) ? req.query.view : t.default_basis || 'period') : null;
  const incomplete = [];
  if (flow) deriveBases(t, subs0, t.columns.concat(...subs0.map((s) => s.columns)));
  const subs = !flow ? subs0 : subs0.map((s) => {
    const v = view === 'ytd' ? s.ytd : s.per;
    if (!v) incomplete.push({ company_id: s.company_id, period_key: s.period_key });
    return { ...s, values: v || {}, converted: s.basis !== view, missing: !v };
  });
  const periods = [...new Map(subs.map((s) => [s.period_key, periodInfo(t.freq, s.period_key) || { key: s.period_key, label: s.period_key }])).values()];
  let period = req.query.period && periods.some((p) => p.key === req.query.period) ? req.query.period : periods[0]?.key || null;
  const isD = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
  const asOf = isD(req.query.as_of) ? req.query.as_of : isD(req.query.to) ? req.query.to : null;
  if (!req.query.period && asOf) period = periods.find((p) => p.end && p.end <= asOf)?.key || null;
  const from = isD(req.query.from) ? req.query.from : null;
  const companyParam = req.query.company || (canGroup(req.user) || comps.length > 1 ? 'all' : String(comps[0].id));
  const pick = companyParam === 'all' ? null : Number(companyParam);
  if (pick && !cids.includes(pick)) throw httpError(403, 'Không có quyền xem công ty này');

  let columns = t.columns; let rows = t.rows;
  const cur = subs.filter((s) => s.period_key === period);
  const byCompany = {};
  for (const s of cur) {
    if (s.missing) continue;
    byCompany[s.company_id] = s.values;
    rows = mergeRows(rows, s.rows);
    for (const c of s.columns) if (!columns.some((x) => x.key === c.key)) columns = [...columns, c];
  }
  const sel = (list) => (pick ? list.filter((s) => s.company_id === pick) : list);
  const values = sel(cur).reduce((acc, s) => addValues(acc, s.values), {});
  // cột % khi hợp nhất: không cộng, để giao diện tự tính
  if ((!pick && cur.length > 1) || cur.some((s) => s.converted)) for (const c of columns.filter((x) => x.type === 'percent')) for (const rv of Object.values(values)) delete rv[c.key];
  const sumOf = (key) => sel(subs.filter((s) => s.period_key === key && !s.missing)).reduce((acc, s) => addValues(acc, s.values), {});
  // so sánh 2 kỳ: kỳ liền trước (prev), cùng kỳ năm trước (yoy) hoặc 1 kỳ cụ thể
  let cmp = null;
  if (period && req.query.cmp) {
    const i = periods.findIndex((p) => p.key === period);
    const key = req.query.cmp === 'prev' ? periods[i + 1]?.key : req.query.cmp === 'yoy' ? period.replace(/^\d{4}/, (y) => String(+y - 1)) : req.query.cmp;
    const info = key && (periods.find((p) => p.key === key) || periodInfo(t.freq, key));
    const bc = Object.fromEntries(subs.filter((s) => s.period_key === key && !s.missing).map((s) => [s.company_id, s.values]));
    cmp = info ? { period: key, label: info.label || key, values: sumOf(key), by_company: bc, has: Object.keys(bc).length > 0 } : null;
  }
  const trend = periods.filter((p) => (!from || !p.end || p.end >= from) && (!asOf || !p.end || p.end <= asOf)).slice(0, 36).reverse().map((p) => ({ period: p.key, label: p.label,
    values: sel(subs.filter((s) => s.period_key === p.key)).reduce((acc, s) => addValues(acc, s.values), {}) }))
    .filter((x) => Object.keys(x.values).length);
  res.json({
    template: { id: t.id, code: t.code, name: t.name, freq: t.freq, kind: t.kind, unit: t.unit, group_name: t.group_name },
    columns: columns.map((c) => ({ ...c, role: columnRole(c.label) })), rows,
    periods, period, company: companyParam,
    companies: comps.map((c) => ({ ...c, submitted: !!byCompany[c.id] })),
    unit: cur.find((s) => !pick || s.company_id === pick)?.unit || t.unit,
    values, by_company: byCompany, trend,
    accumulate: t.accumulate, view, default_basis: t.default_basis,
    basis: Object.fromEntries(cur.map((s) => [s.company_id, s.basis])),
    incomplete: incomplete.filter((x) => x.period_key === period),
    cmp, sub_ids: Object.fromEntries(cur.map((s) => [s.company_id, s.id])),
  });
}));

/** Theo dõi nộp báo cáo: công ty × kỳ cho 1 mẫu, hoặc tổng quan kỳ hiện hành của mọi mẫu */
router.get('/tracking', ah(async (req, res) => {
  const comps = [...new Map([...(await companiesFor(req.user, 'view')), ...(await companiesFor(req.user, 'create'))].map((c) => [c.id, c])).values()];
  if (!comps.length) throw httpError(403, 'Bạn chưa được cấp quyền báo cáo tài chính');
  const today = vnDay(Date.now());
  // kỳ kết thúc trước khi đưa mẫu vào dùng (lùi 2 tháng) → không tính "chưa nộp"
  const start = (t) => vnDay(new Date(t.created_at).getTime() - 62 * 864e5);
  const status = (t, p, s) => {
    const due = dueDate(t, p.end);
    if (s) return { st: vnDay(s.submitted_at) <= due ? 'ontime' : 'late', at: s.submitted_at, id: s.id, due };
    if (p.end < start(t)) return { st: 'na', due };
    return { st: today > due ? 'missing' : 'pending', due };
  };
  const mustOf = (t) => (t.company_ids?.length ? comps.filter((c) => t.company_ids.includes(c.id)) : comps);
  const cids = comps.map((c) => c.id);
  if (req.query.template_id) {
    const t = (await query('SELECT * FROM fin_templates WHERE id = $1', [req.query.template_id])).rows[0];
    if (!t) throw httpError(404, 'Không tìm thấy mẫu');
    const periods = recentPeriods(t.freq, Math.min(Number(req.query.n) || 6, 24));
    const subs = (await query('SELECT id, company_id, period_key, submitted_at FROM fin_submissions WHERE template_id = $1 AND company_id = ANY($2::int[]) AND period_key = ANY($3)',
      [t.id, cids, periods.map((p) => p.key)])).rows;
    return res.json({ template: { id: t.id, code: t.code, name: t.name }, periods, companies: mustOf(t),
      cells: Object.fromEntries(mustOf(t).map((c) => [c.id, Object.fromEntries(periods.map((p) => [p.key, status(t, p, subs.find((s) => s.company_id === c.id && s.period_key === p.key))]))])) });
  }
  // tổng quan: mỗi mẫu → kỳ gần nhất đã đến hạn
  const tpls = (await query('SELECT * FROM fin_templates WHERE is_active ORDER BY group_name NULLS LAST, sort_order, id')).rows;
  const out = [];
  for (const t of tpls) {
    const p = recentPeriods(t.freq, 3).find((x) => dueDate(t, x.end) <= today) || recentPeriods(t.freq, 1)[0];
    const subs = (await query('SELECT id, company_id, submitted_at FROM fin_submissions WHERE template_id = $1 AND period_key = $2 AND company_id = ANY($3::int[])', [t.id, p.key, cids])).rows;
    out.push({ template: { id: t.id, code: t.code, name: t.name, group_name: t.group_name, freq: t.freq }, period: p,
      cells: Object.fromEntries(mustOf(t).map((c) => [c.id, status(t, p, subs.find((s) => s.company_id === c.id))])) });
  }
  res.json({ companies: comps, rows: out });
}));

/* ================= Dashboard tùy biến ================= */
const widgetSchema = z.object({
  id: z.string().max(40), type: z.enum(['kpi', 'compare', 'trend', 'bars', 'pie', 'rank', 'insights', 'table', 'gauge', 'waterfall', 'treemap', 'funnel', 'radar', 'stack']),
  chart: z.string().max(20).optional().nullable(), cols: z.array(z.string().max(40)).max(20).optional(),
  axis: z.enum(['company', 'period']).optional(), orient: z.enum(['column', 'bar']).optional(),
  title: z.string().max(200).optional().default(''), tpl: z.string().max(60).optional().nullable(),
  rows: z.array(z.string().max(120)).max(20).optional().default([]), col: z.string().max(40).optional().nullable(),
  cmp: z.string().max(40).optional().nullable(), invert: z.boolean().optional(), ratio: z.boolean().optional(),
  size: z.coerce.number().int().min(1).max(4).default(1),
});
const dashSchema = z.object({ name: z.string().trim().min(1).max(160), shared: z.boolean().optional().default(false), theme: z.enum(['amaccao', 'powerbi', 'ocean', 'warm', 'dark']).optional().default('amaccao'), company_ids: z.array(z.coerce.number().int().positive()).max(1000).optional().default([]), widgets: z.array(widgetSchema).max(40).default([]) });
const viewer = (u) => !!can(u, 'fin_report', 'view') || !!can(u, 'fin_report', 'create');
async function getDash(id, u, write) {
  const d = (await query('SELECT * FROM fin_dashboards WHERE id = $1', [id])).rows[0];
  if (!d || (!d.shared && d.owner_id !== u.id)) throw httpError(404, 'Không tìm thấy dashboard');
  if (write && (d.shared ? !canManage(u) : d.owner_id !== u.id)) throw httpError(403, 'Chỉ người quản lý mẫu báo cáo mới sửa dashboard chung');
  return d;
}
router.get('/dashboards', ah(async (req, res) => {
  if (!viewer(req.user)) throw httpError(403, 'Bạn chưa được cấp quyền báo cáo tài chính');
  const r = await query(`SELECT d.*, u.full_name AS owner_name FROM fin_dashboards d LEFT JOIN users u ON u.id = d.owner_id
    WHERE d.shared OR d.owner_id = $1 ORDER BY d.shared DESC, d.sort_order, d.id`, [req.user.id]);
  res.json(r.rows.map((d) => ({ ...d, can_edit: d.shared ? canManage(req.user) : d.owner_id === req.user.id })));
}));
router.post('/dashboards', ah(async (req, res) => {
  if (!viewer(req.user)) throw httpError(403, 'Bạn chưa được cấp quyền báo cáo tài chính');
  const b = validate(dashSchema, req.body);
  if (b.shared && !canManage(req.user)) throw httpError(403, 'Chỉ người quản lý mẫu báo cáo mới tạo dashboard chung');
  const r = await query('INSERT INTO fin_dashboards(name, owner_id, shared, widgets, theme, company_ids) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [b.name, req.user.id, b.shared, JSON.stringify(b.widgets), b.theme, b.company_ids]);
  res.status(201).json({ id: r.rows[0].id });
}));
router.put('/dashboards/:id', ah(async (req, res) => {
  const d = await getDash(req.params.id, req.user, true);
  const b = validate(dashSchema, req.body);
  if (b.shared !== d.shared && !canManage(req.user)) throw httpError(403, 'Không có quyền chia sẻ dashboard chung');
  await query('UPDATE fin_dashboards SET name=$2, shared=$3, widgets=$4, theme=$5, company_ids=$6, updated_at=NOW() WHERE id=$1', [d.id, b.name, b.shared, JSON.stringify(b.widgets), b.theme, b.company_ids]);
  res.json({ ok: true });
}));
router.delete('/dashboards/:id', ah(async (req, res) => {
  const d = await getDash(req.params.id, req.user, true);
  await query('DELETE FROM fin_dashboards WHERE id = $1', [d.id]);
  res.json({ ok: true });
}));
/** Sao chép (vd dashboard chung → dashboard riêng để tự chỉnh) */
router.post('/dashboards/:id/copy', ah(async (req, res) => {
  const d = await getDash(req.params.id, req.user, false);
  const r = await query('INSERT INTO fin_dashboards(name, owner_id, shared, widgets, theme, company_ids) VALUES ($1,$2,FALSE,$3,$4,$5) RETURNING id', [`${d.name} (của tôi)`.slice(0, 160), req.user.id, JSON.stringify(d.widgets), d.theme || 'amaccao', d.company_ids || []]);
  res.status(201).json({ id: r.rows[0].id });
}));

router._test = { deriveBases, guessBasis, periodInfo, recentPeriods, mapToTemplate, matchScore };
module.exports = router;
