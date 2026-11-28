/**
 * Quản lý bán hàng: nhập "Bảng kê hóa đơn bán hàng" từ phần mềm kế toán,
 * tra cứu theo khách hàng (mã / tên) -> toàn bộ đơn hàng, dòng hàng, tổng tiền; tổng hợp theo khách; xuất Excel.
 */
const router = require('express').Router();
const { z } = require('zod');
const ExcelJS = require('exceljs');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { can } = require('../lib/perm');
const { parseSalesFile, COLS, norm } = require('../lib/salesImport');

router.use(requireAuth);
router.use(requireApp('sales'));

const need = (user, action) => { const sc = can(user, 'sales', action); if (!sc) throw httpError(403, 'Bạn không có quyền với mục Bán hàng'); return sc; };
/** công ty được xem: toàn tập đoàn hoặc công ty mình + phạm vi mở rộng */
async function companiesOf(user, action = 'view') {
  const sc = can(user, 'sales', action);
  if (!sc) return [];
  const all = (await query('SELECT id, code, name FROM companies ORDER BY name')).rows;
  if (sc === 'group') return all;
  const allow = new Set([user.company_id, ...(user.scope_company_ids || [])]);
  return all.filter((c) => allow.has(c.id));
}
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Bộ lọc chung -> { where, params } */
async function filterOf(req) {
  need(req.user, 'view');
  const f = req.query;
  const comps = (await companiesOf(req.user)).map((c) => c.id);
  const params = [comps];
  const w = ['l.company_id = ANY($1::int[])'];
  const add = (cond, v) => { params.push(v); w.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.company_id) add('l.company_id = ?', Number(f.company_id));
  if (f.from) add('l.doc_date >= ?::date', f.from);
  if (f.to) add('l.doc_date <= ?::date', f.to);
  if (f.customer_code) add('l.customer_code = ?', f.customer_code);
  if (f.customer) for (const t of norm(f.customer).split(' ').filter(Boolean)) add('l.cust_search LIKE ?', `%${t}%`);
  if (f.item) for (const t of norm(f.item).split(' ').filter(Boolean)) add('l.item_search LIKE ?', `%${t}%`);
  if (f.staff) add('l.staff_code = ?', f.staff);
  if (f.warehouse) add('l.warehouse = ?', f.warehouse);
  if (f.group) add('l.product_group = ?', f.group);
  if (f.order_no) add('l.order_no = ?', f.order_no);
  if (f.doc) add('(l.doc_no ILIKE ? OR l.order_no ILIKE ?)', `%${f.doc}%`);
  return { where: w.join(' AND '), params, cost: !!can(req.user, 'sales', 'cost') };
}
const SUMS = `COALESCE(SUM(l.revenue),0)::float8 AS revenue, COALESCE(SUM(l.discount),0)::float8 AS discount, COALESCE(SUM(l.tax),0)::float8 AS tax,
  COALESCE(SUM(l.receivable),0)::float8 AS receivable, COALESCE(SUM(l.amount_after),0)::float8 AS net, COALESCE(SUM(l.cost),0)::float8 AS cost, COALESCE(SUM(l.qty),0)::float8 AS qty`;
const ORDER_KEY = `COALESCE(l.order_no, l.doc_no || ' ' || l.doc_date)`;
const hideCost = (o, cost) => { if (cost) return { ...o, gross: o.net != null && o.cost != null ? o.net - o.cost : undefined }; const { cost: _c, cost_price: _p, ...r } = o; return r; };

/* ---------------- danh mục, lịch sử nhập ---------------- */
router.get('/meta', ah(async (req, res) => {
  need(req.user, 'view');
  const comps = await companiesOf(req.user);
  const ids = comps.map((c) => c.id);
  const imports = (await query(`SELECT i.id, i.company_id, c.name AS company_name, i.file_name, i.date_from::text, i.date_to::text, i.line_count, i.replaced, i.receivable::float8, i.created_at, u.full_name AS by
    FROM sales_imports i JOIN companies c ON c.id = i.company_id LEFT JOIN users u ON u.id = i.created_by WHERE i.company_id = ANY($1::int[]) ORDER BY i.id DESC LIMIT 50`, [ids])).rows;
  const has = (await query('SELECT company_id, MIN(doc_date)::text AS first, MAX(doc_date)::text AS last, COUNT(*)::int AS n FROM sales_lines WHERE company_id = ANY($1::int[]) GROUP BY company_id', [ids])).rows;
  const perms = Object.fromEntries(['view', 'import', 'export', 'cost', 'delete'].map((a) => [a, !!can(req.user, 'sales', a)]));
  res.json({ companies: comps.map((c) => ({ ...c, data: has.find((h) => h.company_id === c.id) || null })), imports, perms,
    import_companies: perms.import ? await companiesOf(req.user, 'import') : [] });
}));
/** Gợi ý khách hàng, NVBH, kho, nhóm sản phẩm theo công ty + khoảng ngày */
router.get('/options', ah(async (req, res) => {
  const { where, params } = await filterOf({ ...req, query: { company_id: req.query.company_id, from: req.query.from, to: req.query.to } });
  const pick = async (sel, grp) => (await query(`SELECT ${sel} FROM sales_lines l WHERE ${where} GROUP BY ${grp} ORDER BY 2 NULLS LAST LIMIT 3000`, params)).rows;
  res.json({
    customers: await pick('l.customer_code AS code, MAX(l.customer_name) AS name', 'l.customer_code'),
    staff: (await pick('l.staff_code AS code, MAX(l.staff_name) AS name', 'l.staff_code')).filter((x) => x.code),
    warehouses: (await pick('l.warehouse AS code, COUNT(*) AS n', 'l.warehouse')).filter((x) => x.code).map((x) => x.code),
    groups: (await pick('l.product_group AS code, COUNT(*) AS n', 'l.product_group')).filter((x) => x.code).map((x) => x.code),
  });
}));

/* ---------------- nhập bảng kê ---------------- */
router.post('/import', ah(async (req, res) => {
  const b = validate(z.object({ company_id: z.coerce.number().int(), name: z.string().max(300), content: z.string().min(100) }), req.body);
  if (!(await companiesOf(req.user, 'import')).some((c) => c.id === b.company_id)) throw httpError(403, 'Bạn không có quyền nhập bảng kê cho công ty này');
  const buf = Buffer.from(b.content, 'base64');
  if (buf.length > 60 * 1024 * 1024) throw httpError(400, 'File quá lớn (tối đa 60MB)');
  const p = parseSalesFile(buf);
  const keys = COLS.map((c) => c[1]).concat(['cust_search', 'item_search']);
  const out = await tx(async (c) => {
    // thay toàn bộ dữ liệu cũ của công ty trong khoảng ngày của file (kế toán sửa rồi xuất lại không bị cộng trùng)
    const del = await c.query('DELETE FROM sales_lines WHERE company_id = $1 AND doc_date BETWEEN $2 AND $3', [b.company_id, p.from, p.to]);
    await c.query(`DELETE FROM sales_imports i WHERE company_id = $1 AND NOT EXISTS (SELECT 1 FROM sales_lines l WHERE l.import_id = i.id)`, [b.company_id]);
    const total = p.lines.reduce((s, l) => s + (l.receivable || 0), 0);
    const imp = (await c.query(`INSERT INTO sales_imports(company_id, file_name, date_from, date_to, line_count, replaced, receivable, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [b.company_id, b.name, p.from, p.to, p.lines.length, del.rowCount, total, req.user.id])).rows[0].id;
    const cols = ['company_id', 'import_id', ...keys];
    for (let i = 0; i < p.lines.length; i += 400) {
      const chunk = p.lines.slice(i, i + 400); const vals = []; const rows = [];
      for (const l of chunk) {
        const r = [b.company_id, imp, ...keys.map((k) => (l[k] === undefined ? null : l[k]))];
        rows.push(`(${r.map((v) => { vals.push(v); return `$${vals.length}`; }).join(',')})`);
      }
      await c.query(`INSERT INTO sales_lines(${cols.join(',')}) VALUES ${rows.join(',')}`, vals);
    }
    return { import_id: imp, lines: p.lines.length, replaced: del.rowCount, from: p.from, to: p.to, receivable: total,
      customers: new Set(p.lines.map((l) => l.customer_code)).size, orders: new Set(p.lines.map((l) => l.order_no || `${l.doc_no} ${l.doc_date}`)).size };
  });
  res.json(out);
}));
router.delete('/imports/:id(\\d+)', ah(async (req, res) => {
  need(req.user, 'delete');
  const i = (await query('SELECT company_id FROM sales_imports WHERE id = $1', [req.params.id])).rows[0];
  if (!i || !(await companiesOf(req.user, 'delete')).some((c) => c.id === i.company_id)) throw httpError(404, 'Không tìm thấy đợt nhập');
  await query('DELETE FROM sales_imports WHERE id = $1', [req.params.id]); // xóa kèm các dòng (cascade)
  res.json({ ok: true });
}));

/* ---------------- tra cứu ---------------- */
async function totals(where, params, cost) {
  const t = (await query(`SELECT ${SUMS}, COUNT(*)::int AS lines, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, COUNT(DISTINCT l.customer_code)::int AS customers,
    MIN(l.doc_date)::text AS first, MAX(l.doc_date)::text AS last FROM sales_lines l WHERE ${where}`, params)).rows[0];
  return hideCost(t, cost);
}
/** Tổng hợp theo khách */
router.get('/customers', ah(async (req, res) => {
  const { where, params, cost } = await filterOf(req);
  const rows = (await query(`SELECT l.customer_code AS code, MAX(l.customer_name) AS name, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, COUNT(*)::int AS lines,
      MIN(l.doc_date)::text AS first, MAX(l.doc_date)::text AS last, ${SUMS}
    FROM sales_lines l WHERE ${where} GROUP BY l.customer_code ORDER BY receivable DESC`, params)).rows;
  res.json({ totals: await totals(where, params, cost), items: rows.map((r) => hideCost(r, cost)) });
}));
/** Theo đơn hàng */
router.get('/orders', ah(async (req, res) => {
  const { where, params, cost } = await filterOf(req);
  const rows = (await query(`SELECT ${ORDER_KEY} AS key, MAX(l.order_no) AS order_no, MAX(l.order_date)::text AS order_date, MIN(l.doc_date)::text AS doc_date,
      string_agg(DISTINCT l.doc_no, ', ') AS doc_no, MAX(l.customer_code) AS customer_code, MAX(l.customer_name) AS customer_name, MAX(l.buyer) AS buyer,
      MAX(l.description) AS description, MAX(l.staff_name) AS staff_name, string_agg(DISTINCT l.warehouse, ', ') AS warehouse, MAX(l.delivery_place) AS delivery_place,
      MAX(l.plate) AS plate, MAX(l.driver) AS driver, MAX(l.job_name) AS job_name, COUNT(*)::int AS lines, ${SUMS}
    FROM sales_lines l WHERE ${where} GROUP BY ${ORDER_KEY} ORDER BY MIN(l.doc_date) DESC, 1 DESC LIMIT 5000`, params)).rows;
  res.json({ totals: await totals(where, params, cost), items: rows.map((r) => hideCost(r, cost)) });
}));
/** Từng dòng hàng (hoặc dòng của 1 đơn: order_key) */
const LINE_COLS = `l.id, l.doc_date::text, l.doc_type, l.doc_no, l.customer_code, l.customer_name, l.buyer, l.description, l.item_code, l.item_name, l.unit,
  l.qty::float8, l.price::float8, l.revenue::float8, l.tax::float8, l.discount::float8, l.receivable::float8, l.cost_price::float8, l.cost::float8,
  l.discount_rate::float8, l.price_after::float8, l.amount_after::float8 AS net, l.staff_code, l.staff_name, l.warehouse, l.order_no, l.order_date::text,
  l.job_name, l.delivery_place, l.plate, l.driver, l.product_group, l.note`;
router.get('/lines', ah(async (req, res) => {
  const { where, params, cost } = await filterOf(req);
  let w = where;
  if (req.query.order_key) { params.push(req.query.order_key); w += ` AND ${ORDER_KEY} = $${params.length}`; }
  const limit = req.query.order_key ? 2000 : 10000;
  const rows = (await query(`SELECT ${LINE_COLS} FROM sales_lines l WHERE ${w} ORDER BY l.doc_date DESC, l.order_no DESC, l.id LIMIT ${limit + 1}`, params)).rows;
  res.json({ totals: req.query.order_key ? null : await totals(w, params, cost), truncated: rows.length > limit, items: rows.slice(0, limit).map((r) => hideCost(r, cost)) });
}));

/* ---------------- AI: hỏi đáp, nhận xét khách, cảnh báo bất thường, tóm tắt cho lãnh đạo ---------------- */
async function salesContext(req, filters) {
  const { where, params, cost } = await filterOf({ ...req, query: filters });
  const v = (n) => Math.round(Number(n || 0)).toLocaleString('vi-VN');
  const d = (x) => (x ? String(x).slice(0, 10).split('-').reverse().join('/') : '');
  const C = (r) => (cost ? ` | vốn ${v(r.cost)} | lãi gộp ${v(r.net - r.cost)}` : '');
  const t = await totals(where, params, cost);
  const out = [];
  const co = filters.company_id ? (await query('SELECT name FROM companies WHERE id = $1', [filters.company_id])).rows[0]?.name : 'các công ty được xem';
  out.push(`Công ty: ${co}. Kỳ dữ liệu: ${d(t.first)} – ${d(t.last)}${filters.from || filters.to ? ` (bộ lọc ngày ${d(filters.from) || '…'} – ${d(filters.to) || '…'})` : ''}.`);
  const fl = [filters.customer_code && `khách mã ${filters.customer_code}`, filters.customer && `khách chứa "${filters.customer}"`, filters.item && `mặt hàng "${filters.item}"`,
    filters.staff && `NVBH ${filters.staff}`, filters.warehouse && `kho ${filters.warehouse}`, filters.group && `nhóm SP ${filters.group}`].filter(Boolean);
  if (fl.length) out.push(`Đang lọc: ${fl.join(', ')}.`);
  out.push(`TỔNG: ${t.customers} khách, ${t.orders} đơn hàng, ${t.lines} dòng hàng | doanh thu ${v(t.revenue)} | chiết khấu ${v(t.discount)} | doanh thu thuần ${v(t.net)} | thuế ${v(t.tax)} | phải thu ${v(t.receivable)}${cost ? ` | tiền vốn ${v(t.cost)} | lãi gộp ${v(t.net - t.cost)}` : ''}.`);
  out.push(cost ? '' : '(Người hỏi không có quyền xem giá vốn – không có số liệu giá vốn / lãi gộp.)');
  const q = async (sql) => (await query(sql, params)).rows;
  const custs = await q(`SELECT l.customer_code AS code, MAX(l.customer_name) AS name, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, MIN(l.doc_date)::text AS first, MAX(l.doc_date)::text AS last, ${SUMS}
    FROM sales_lines l WHERE ${where} GROUP BY l.customer_code ORDER BY receivable DESC LIMIT 300`);
  out.push('', 'THEO KHÁCH (mã | tên | số đơn | mua đầu – cuối | doanh thu | chiết khấu | thuần | phải thu [| vốn | lãi gộp]):');
  custs.forEach((r) => out.push(`${r.code} | ${r.name} | ${r.orders} đơn | ${d(r.first)} – ${d(r.last)} | ${v(r.revenue)} | ${v(r.discount)} | ${v(r.net)} | ${v(r.receivable)}${C(r)}`));
  // xu hướng: chia kỳ làm 2 nửa
  if (t.first && t.last && t.first !== t.last) {
    const mid = new Date((new Date(t.first).getTime() + new Date(t.last).getTime()) / 2).toISOString().slice(0, 10);
    const half = await q(`SELECT l.customer_code AS code, MAX(l.customer_name) AS name, COALESCE(SUM(l.receivable) FILTER (WHERE l.doc_date <= '${mid}'),0)::float8 AS a, COALESCE(SUM(l.receivable) FILTER (WHERE l.doc_date > '${mid}'),0)::float8 AS b
      FROM sales_lines l WHERE ${where} GROUP BY l.customer_code ORDER BY (COALESCE(SUM(l.receivable),0)) DESC LIMIT 100`);
    out.push('', `XU HƯỚNG THEO KHÁCH – phải thu nửa đầu (${d(t.first)} – ${d(mid)}) so với nửa sau (sau ${d(mid)}):`);
    half.forEach((r) => out.push(`${r.code} ${r.name}: ${v(r.a)} → ${v(r.b)}`));
  }
  const week = await q(`SELECT to_char(date_trunc('week', l.doc_date), 'YYYY-MM-DD') AS w, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, ${SUMS} FROM sales_lines l WHERE ${where} GROUP BY 1 ORDER BY 1`);
  out.push('', 'THEO TUẦN (tuần bắt đầu | số đơn | doanh thu | chiết khấu | phải thu [| vốn | lãi gộp]):');
  week.forEach((r) => out.push(`${d(r.w)} | ${r.orders} | ${v(r.revenue)} | ${v(r.discount)} | ${v(r.receivable)}${C(r)}`));
  const items = await q(`SELECT l.item_code AS code, MAX(l.item_name) AS name, MAX(l.unit) AS unit, COUNT(DISTINCT l.customer_code)::int AS custs, ${SUMS}
    FROM sales_lines l WHERE ${where} GROUP BY l.item_code ORDER BY net DESC LIMIT 120`);
  out.push('', 'MẶT HÀNG (top theo doanh thu thuần: mã | tên | số lượng | số khách | doanh thu | chiết khấu | thuần [| vốn | lãi gộp]):');
  items.forEach((r) => out.push(`${r.code} | ${r.name} | ${v(r.qty)} ${r.unit || ''} | ${r.custs} khách | ${v(r.revenue)} | ${v(r.discount)} | ${v(r.net)}${C(r)}`));
  const grp = await q(`SELECT COALESCE(l.product_group,'(không nhóm)') AS g, ${SUMS} FROM sales_lines l WHERE ${where} GROUP BY 1 ORDER BY net DESC`);
  out.push('', 'NHÓM SẢN PHẨM:'); grp.forEach((r) => out.push(`${r.g}: thuần ${v(r.net)} | CK ${v(r.discount)}${C(r)}`));
  const staff = await q(`SELECT COALESCE(l.staff_name, l.staff_code, '?') AS s, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, ${SUMS} FROM sales_lines l WHERE ${where} GROUP BY 1 ORDER BY net DESC`);
  out.push('', 'NHÂN VIÊN BÁN HÀNG:'); staff.forEach((r) => out.push(`${r.s}: ${r.orders} đơn | thuần ${v(r.net)} | phải thu ${v(r.receivable)}${C(r)}`));
  // dấu hiệu bất thường (tính sẵn để AI không phải dò)
  const hiCk = await q(`SELECT l.doc_date::text, l.order_no, l.customer_name, l.item_name, l.discount_rate::float8 AS rate, l.revenue::float8, l.discount::float8
    FROM sales_lines l WHERE ${where} AND l.revenue > 0 AND l.discount_rate >= 60 AND l.discount_rate < 100 ORDER BY l.discount_rate DESC, l.discount DESC LIMIT 40`);
  const free = await q(`SELECT l.order_no, MAX(l.customer_name) AS c, COUNT(*)::int AS n, SUM(l.revenue)::float8 AS revenue FROM sales_lines l WHERE ${where} AND l.discount_rate >= 100 GROUP BY l.order_no ORDER BY revenue DESC LIMIT 30`);
  const zero = await q(`SELECT ${ORDER_KEY} AS k, MAX(l.customer_name) AS c, MAX(l.description) AS dsc, COUNT(*)::int AS n FROM sales_lines l WHERE ${where} GROUP BY 1 HAVING SUM(l.receivable) = 0 LIMIT 30`);
  out.push('', 'DẤU HIỆU CẦN XEM:');
  out.push(`- Dòng chiết khấu ≥ 60% (không tính tặng 100%): ${hiCk.length ? '' : 'không có'}`);
  hiCk.forEach((r) => out.push(`  ${d(r.doc_date)} ${r.order_no} | ${r.customer_name} | ${r.item_name} | CK ${r.rate}% | doanh thu ${v(r.revenue)} → CK ${v(r.discount)}`));
  out.push(`- Hàng tặng / chiết khấu 100% theo đơn (đơn | khách | số dòng | giá trị theo giá bán): ${free.length ? '' : 'không có'}`);
  free.forEach((r) => out.push(`  ${r.order_no} | ${r.c} | ${r.n} dòng | ${v(r.revenue)}`));
  out.push(`- Đơn có phải thu = 0: ${zero.length ? '' : 'không có'}`);
  zero.forEach((r) => out.push(`  ${r.k} | ${r.c} | ${r.n} dòng | ${(r.dsc || '').slice(0, 80)}`));
  if (cost) {
    const below = await q(`SELECT l.doc_date::text, l.order_no, l.customer_name, l.item_name, l.qty::float8, l.amount_after::float8 AS net, l.cost::float8 FROM sales_lines l
      WHERE ${where} AND l.cost > 0 AND l.amount_after > 0 AND l.amount_after < l.cost ORDER BY (l.cost - l.amount_after) DESC LIMIT 40`);
    out.push(`- Bán dưới giá vốn (tiền sau CK < tiền vốn, không tính hàng tặng): ${below.length ? '' : 'không có'}`);
    below.forEach((r) => out.push(`  ${d(r.doc_date)} ${r.order_no} | ${r.customer_name} | ${r.item_name} | SL ${v(r.qty)} | thuần ${v(r.net)} < vốn ${v(r.cost)}`));
  }
  // 1 khách: thêm chi tiết đơn hàng
  if (filters.customer_code || custs.length === 1) {
    const ords = await q(`SELECT MIN(l.doc_date)::text AS dd, MAX(l.order_no) AS o, MAX(l.description) AS dsc, COUNT(*)::int AS n, ${SUMS} FROM sales_lines l WHERE ${where} GROUP BY ${ORDER_KEY} ORDER BY 1 LIMIT 200`);
    out.push('', 'CÁC ĐƠN HÀNG CỦA KHÁCH (ngày | đơn | diễn giải | số dòng | doanh thu | CK | phải thu [| vốn | lãi gộp]):');
    ords.forEach((r) => out.push(`${d(r.dd)} | ${r.o} | ${(r.dsc || '').slice(0, 70)} | ${r.n} | ${v(r.revenue)} | ${v(r.discount)} | ${v(r.receivable)}${C(r)}`));
    // lần mua trước kỳ lọc (để biết khách có mua đều không)
  }
  return out.filter((x) => x !== '').join('\n');
}
router.post('/ai-ask', ah(async (req, res) => {
  const b = validate(z.object({ question: z.string().trim().min(2).max(2000), filters: z.record(z.any()).optional().default({}),
    history: z.array(z.object({ role: z.string(), text: z.string().max(8000) })).max(12).optional().default([]) }), req.body);
  const f = Object.fromEntries(Object.entries(b.filters).filter(([k, v]) => ['company_id', 'from', 'to', 'customer_code', 'customer', 'item', 'staff', 'warehouse', 'group', 'doc'].includes(k) && v !== '' && v != null).map(([k, v]) => [k, String(v)]));
  const context = await salesContext(req, f);
  res.json(await require('../lib/aiAsk').ask({ question: b.question, history: b.history, title: 'Bán hàng – bảng kê hóa đơn bán hàng', context, userId: req.user.id, purpose: 'sales-ask' }));
}));

/* ---------------- xuất Excel ---------------- */
router.get('/export', ah(async (req, res) => {
  need(req.user, 'export');
  const { where, params, cost } = await filterOf(req);
  const mode = ['customers', 'orders'].includes(req.query.mode) ? req.query.mode : 'lines';
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Bảng kê');
  const head = (cols) => { const r = ws.addRow(cols.map((c) => c[0])); r.font = { bold: true }; r.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }; r.height = 30;
    r.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } }; c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } }; });
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c[2] || 14; if (c[3]) ws.getColumn(i + 1).numFmt = c[3]; }); };
  const M = '#,##0;-#,##0;""'; const Q = '#,##0.##;-#,##0.##;""';
  const fq = req.query; const cname = fq.company_id ? (await query('SELECT name FROM companies WHERE id = $1', [fq.company_id])).rows[0]?.name : '';
  ws.addRow([mode === 'customers' ? 'TỔNG HỢP BÁN HÀNG THEO KHÁCH HÀNG' : mode === 'orders' ? 'BẢNG KÊ BÁN HÀNG THEO ĐƠN HÀNG' : 'BẢNG KÊ HÓA ĐƠN BÁN HÀNG']).font = { bold: true, size: 13 };
  ws.addRow([[cname, fq.from || fq.to ? `Từ ngày ${fq.from ? fq.from.split('-').reverse().join('/') : '…'} đến ngày ${fq.to ? fq.to.split('-').reverse().join('/') : '…'}` : '',
    fq.customer_code || fq.customer ? `Khách: ${fq.customer_code || fq.customer}` : '', fq.item ? `Mặt hàng: ${fq.item}` : ''].filter(Boolean).join(' · ')]).font = { italic: true };
  ws.addRow([]);
  let cols; let rows; let sumKeys;
  const money = (k, l, w = 15) => [l, k, w, M];
  if (mode === 'customers') {
    cols = [['Mã khách', 'code', 16], ['Tên khách', 'name', 50], ['Số đơn', 'orders', 9, Q], ['Số dòng', 'lines', 9, Q], money('revenue', 'Doanh thu'), money('discount', 'Chiết khấu'),
      money('net', 'Tiền sau chiết khấu'), money('tax', 'Thuế'), money('receivable', 'Phải thu'), ...(cost ? [money('cost', 'Tiền vốn'), money('gross', 'Lãi gộp')] : [])];
    rows = (await query(`SELECT l.customer_code AS code, MAX(l.customer_name) AS name, COUNT(DISTINCT ${ORDER_KEY})::int AS orders, COUNT(*)::int AS lines, ${SUMS}
      FROM sales_lines l WHERE ${where} GROUP BY l.customer_code ORDER BY receivable DESC`, params)).rows.map((r) => hideCost(r, cost));
  } else if (mode === 'orders') {
    cols = [['Ngày ct', 'doc_date', 11, 'dd/mm/yyyy'], ['Số ct', 'doc_no', 14], ['Đơn hàng', 'order_no', 12], ['Mã khách', 'customer_code', 16], ['Tên khách', 'customer_name', 40],
      ['Diễn giải', 'description', 40], ['NVBH', 'staff_name', 18], ['Số dòng', 'lines', 8, Q], money('revenue', 'Doanh thu'), money('discount', 'Chiết khấu'), money('net', 'Tiền sau chiết khấu'),
      money('tax', 'Thuế'), money('receivable', 'Phải thu'), ...(cost ? [money('cost', 'Tiền vốn'), money('gross', 'Lãi gộp')] : [])];
    rows = (await query(`SELECT MIN(l.doc_date) AS doc_date, string_agg(DISTINCT l.doc_no, ', ') AS doc_no, MAX(l.order_no) AS order_no, MAX(l.customer_code) AS customer_code,
      MAX(l.customer_name) AS customer_name, MAX(l.description) AS description, MAX(l.staff_name) AS staff_name, COUNT(*)::int AS lines, ${SUMS}
      FROM sales_lines l WHERE ${where} GROUP BY ${ORDER_KEY} ORDER BY MIN(l.doc_date), 3`, params)).rows.map((r) => hideCost(r, cost));
  } else {
    const lab = Object.fromEntries(COLS.map((c) => [c[1], c[0]]));
    const keys = COLS.map((c) => c[1]).filter((k) => cost || !['cost', 'cost_price'].includes(k));
    const NUM = new Set(COLS.filter((c) => c[2] === 'num').map((c) => c[1]));
    cols = keys.map((k) => [lab[k], k, { customer_name: 40, item_name: 36, description: 36, doc_date: 11, order_date: 11 }[k] || (NUM.has(k) ? 14 : 13),
      k.endsWith('_date') ? 'dd/mm/yyyy' : ['qty', 'qty_returned', 'discount_rate', 'cost_price', 'price', 'price_after'].includes(k) ? Q : NUM.has(k) ? M : undefined]);
    rows = (await query(`SELECT ${keys.map((k) => `l.${k}`).join(', ')} FROM sales_lines l WHERE ${where} ORDER BY l.doc_date, l.order_no, l.id LIMIT 200000`, params)).rows;
  }
  head(cols);
  const NUMK = new Set(['qty', 'qty_returned', 'price', 'revenue', 'tax', 'discount', 'receivable', 'cost_price', 'cost', 'discount_rate', 'price_after', 'amount_after', 'net', 'gross', 'orders', 'lines']);
  for (const r of rows) ws.addRow(cols.map(([, k]) => { const v = r[k]; if (v == null) return null; if (k.endsWith('_date') || k === 'doc_date') return new Date(`${String(v instanceof Date ? v.toISOString() : v).slice(0, 10)}T00:00:00Z`); return NUMK.has(k) ? Number(v) : v; }));
  sumKeys = ['qty', 'revenue', 'tax', 'discount', 'receivable', 'cost', 'amount_after', 'net', 'gross', 'orders', 'lines', 'qty_returned'];
  const first = 5; const last = 4 + rows.length;
  const tr = ws.addRow(cols.map(([, k], i) => (i === 0 ? 'TỔNG CỘNG' : sumKeys.includes(k) && rows.length ? { formula: `SUBTOTAL(9,${ws.getColumn(i + 1).letter}${first}:${ws.getColumn(i + 1).letter}${last})` } : null)));
  tr.font = { bold: true }; tr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } }; });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } };
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Ban_hang_${mode}_${fq.from || ''}_${fq.to || ''}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));

module.exports = router;
module.exports.salesContext = salesContext;
