/**
 * Quản lý tài sản / thiết bị văn phòng: danh mục, cho mượn – trả, bảo trì sửa chữa, kiểm kê, tem QR, Excel.
 * Hai kiểu tài sản: unit = quản lý từng chiếc (laptop, máy chiếu); qty = theo số lượng (tô vít, bút chiếu…).
 * Phạm vi dữ liệu theo quyền "asset" (perm.js); nhân viên luôn thấy tài sản mình đang giữ / đang mượn.
 */
const router = require('express').Router();
const { z } = require('zod');
const ExcelJS = require('exceljs');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError, notify } = require('../lib/util');
const { can, scopeSql, inScope } = require('../lib/perm');
const { today } = require('../lib/period');

router.use(requireAuth);
router.use(requireApp('asset'));

const STATUS = { ready: 'Sẵn sàng', in_use: 'Đang sử dụng', lent: 'Đang cho mượn', repair: 'Đang sửa chữa', broken: 'Hỏng', lost: 'Mất', disposed: 'Đã thanh lý' };
const KIND = { unit: 'Từng chiếc', qty: 'Theo số lượng' };
const MKIND = { repair: 'Sửa chữa', maintain: 'Bảo trì', upgrade: 'Nâng cấp' };

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = z.union([dateStr, z.literal(''), z.null()]).optional().transform((v) => v || null);
const optStr = (n) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const optInt = z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional().transform((v) => (v ? Number(v) : null));

/* ---------------- phạm vi ---------------- */
/** Điều kiện SQL các tài sản người dùng được xem (bảng alias a) */
function viewWhere(user, params) {
  const sc = can(user, 'asset', 'view');
  params.push(user.id);
  const mine = `(a.holder_id = $${params.length} OR EXISTS (SELECT 1 FROM asset_loans l WHERE l.asset_id = a.id AND l.returned_at IS NULL AND l.borrower_id = $${params.length}))`;
  if (!sc) return mine;
  const s = scopeSql(user, sc, params, { company: 'a.company_id', dept: 'a.department_id', owner: 'a.holder_id' });
  return `(${s} OR ${mine})`;
}
const target = (a) => ({ id: a.holder_id, company_id: a.company_id, department_id: a.department_id });
/** Kiểm tra quyền thao tác trên 1 tài sản */
function mustCan(user, action, a) {
  const sc = can(user, 'asset', action);
  if (!sc || (a && !inScope(user, sc, target(a)))) throw httpError(403, 'Bạn không có quyền thao tác với tài sản này');
}

const SELECT = `
  SELECT a.id, a.code, a.name, a.category_id, a.kind, a.qty_total, a.unit, a.company_id, a.department_id, a.location, a.holder_id,
         a.serial, a.model, a.supplier, a.purchase_date, a.price, a.warranty_until, a.status, a.note, a.created_at, a.updated_at,
         (a.photo IS NOT NULL) AS has_photo,
         c.name AS category_name, co.name AS company_name, d.name AS department_name, h.full_name AS holder_name,
         COALESCE(lo.qty, 0)::int AS qty_lent, lo.n::int AS open_loans, lo.overdue::int AS overdue_loans, lo.borrowers
    FROM assets a
    LEFT JOIN asset_categories c ON c.id = a.category_id
    LEFT JOIN companies co ON co.id = a.company_id
    LEFT JOIN departments d ON d.id = a.department_id
    LEFT JOIN users h ON h.id = a.holder_id
    LEFT JOIN LATERAL (
      SELECT SUM(l.qty) AS qty, COUNT(*) AS n, COUNT(*) FILTER (WHERE l.due_date < CURRENT_DATE) AS overdue,
             string_agg(COALESCE(u.full_name, l.borrower_name), ', ') AS borrowers
        FROM asset_loans l LEFT JOIN users u ON u.id = l.borrower_id
       WHERE l.asset_id = a.id AND l.returned_at IS NULL) lo ON TRUE`;
const withAvail = (r) => ({ ...r, qty_available: r.kind === 'qty' ? Math.max(0, r.qty_total - r.qty_lent) : (r.status === 'ready' ? 1 : 0), status_label: STATUS[r.status] });

async function loadAsset(user, id) {
  const params = [id];
  const { rows } = await query(`${SELECT} WHERE a.id = $1 AND ${viewWhere(user, params)}`, params);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy tài sản');
  return withAvail(rows[0]);
}

/** Mã tự sinh theo tiền tố loại: LT-0001 */
async function nextCode(c, prefix) {
  const p = (prefix || 'TS').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'TS';
  const { rows } = await c.query(`SELECT MAX(NULLIF(regexp_replace(substr(code, $2), '\\D', '', 'g'), '')::int) AS n FROM assets WHERE code LIKE $1`, [`${p}-%`, p.length + 2]);
  return `${p}-${String((rows[0].n || 0) + 1).padStart(4, '0')}`;
}

/* ---------------- danh mục / thông tin chung ---------------- */
router.get('/meta', ah(async (req, res) => {
  const cats = (await query(`SELECT c.*, (SELECT COUNT(*)::int FROM assets a WHERE a.category_id = c.id) AS n FROM asset_categories c ORDER BY c.sort_order, c.name`)).rows;
  const p = {};
  for (const a of ['view', 'create', 'edit', 'delete', 'lend', 'audit']) p[a] = can(req.user, 'asset', a);
  res.json({ categories: cats, status: STATUS, kinds: KIND, mkinds: MKIND, perms: p });
}));

const catSchema = z.object({
  name: z.string().trim().min(1).max(120), prefix: z.string().trim().max(10).optional().default('TS'),
  kind: z.enum(['unit', 'qty']).default('unit'), sort_order: z.coerce.number().int().optional().default(0),
});
router.post('/categories', ah(async (req, res) => {
  mustCan(req.user, 'create');
  const b = validate(catSchema, req.body);
  const r = await query('INSERT INTO asset_categories(name, prefix, kind, sort_order) VALUES ($1,$2,$3,$4) ON CONFLICT (name) DO NOTHING RETURNING id', [b.name, (b.prefix || 'TS').toUpperCase(), b.kind, b.sort_order]);
  if (!r.rows[0]) throw httpError(400, 'Loại tài sản này đã có');
  res.status(201).json({ id: r.rows[0].id });
}));
router.put('/categories/:id(\\d+)', ah(async (req, res) => {
  mustCan(req.user, 'edit');
  const b = validate(catSchema, req.body);
  await query('UPDATE asset_categories SET name=$1, prefix=$2, kind=$3, sort_order=$4 WHERE id=$5', [b.name, (b.prefix || 'TS').toUpperCase(), b.kind, b.sort_order, req.params.id]);
  res.json({ ok: true });
}));
router.delete('/categories/:id(\\d+)', ah(async (req, res) => {
  mustCan(req.user, 'delete');
  const n = (await query('SELECT COUNT(*)::int n FROM assets WHERE category_id = $1', [req.params.id])).rows[0].n;
  if (n) throw httpError(400, `Còn ${n} tài sản thuộc loại này – chuyển sang loại khác trước khi xóa`);
  await query('DELETE FROM asset_categories WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------------- danh sách tài sản ---------------- */
function listWhere(req) {
  const params = [];
  const where = [viewWhere(req.user, params)];
  const f = req.query;
  const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
  if (f.category_id) add('a.category_id = ?', f.category_id);
  if (f.status === 'available') where.push(`((a.kind = 'unit' AND a.status = 'ready') OR (a.kind = 'qty' AND a.qty_total > COALESCE((SELECT SUM(qty) FROM asset_loans l WHERE l.asset_id = a.id AND l.returned_at IS NULL), 0)))`);
  else if (f.status === 'active') where.push(`a.status NOT IN ('disposed','lost')`);
  else if (f.status) add('a.status = ?', f.status);
  if (f.company_id) add('a.company_id = ?', f.company_id);
  if (f.department_id) add('a.department_id = ?', f.department_id);
  if (f.holder_id) add('a.holder_id = ?', f.holder_id);
  if (f.mine === '1') { params.push(req.user.id); where.push(`(a.holder_id = $${params.length} OR EXISTS (SELECT 1 FROM asset_loans l WHERE l.asset_id = a.id AND l.returned_at IS NULL AND l.borrower_id = $${params.length}))`); }
  if (f.q) add(`(a.code ILIKE ? OR a.name ILIKE ? OR a.serial ILIKE ? OR a.model ILIKE ? OR a.location ILIKE ? OR h.full_name ILIKE ?)`, `%${String(f.q).trim()}%`);
  if (f.ids) add('a.id = ANY(?::int[])', String(f.ids).split(',').map(Number).filter(Boolean));
  return { params, where: where.join(' AND ') };
}

router.get('/', ah(async (req, res) => {
  const { params, where } = listWhere(req);
  const { rows } = await query(`${SELECT} WHERE ${where} ORDER BY c.sort_order NULLS LAST, a.code LIMIT 3000`, params);
  const items = rows.map(withAvail);
  const sum = {
    total: items.length,
    value: items.reduce((s, x) => s + (Number(x.price) || 0) * (x.kind === 'qty' ? 1 : 1), 0),
    lent: items.filter((x) => x.open_loans).length,
    overdue: items.filter((x) => x.overdue_loans).length,
    repair: items.filter((x) => ['repair', 'broken'].includes(x.status)).length,
  };
  res.json({ items, sum });
}));

/** Tổng quan: theo loại, trạng thái, công ty; mượn quá hạn; bảo hành sắp hết */
router.get('/overview', ah(async (req, res) => {
  const params = [];
  const w = viewWhere(req.user, params);
  const q = (sql) => query(sql, params).then((r) => r.rows);
  const [byCat, byStatus, byCompany, tot, overdue, warranty] = await Promise.all([
    q(`SELECT COALESCE(c.name, 'Chưa phân loại') AS label, a.category_id AS key, COUNT(*)::int AS n, COALESCE(SUM(a.qty_total), 0)::int AS qty FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id WHERE ${w} AND a.status <> 'disposed' GROUP BY 1, 2 ORDER BY n DESC`),
    q(`SELECT a.status AS key, COUNT(*)::int AS n FROM assets a WHERE ${w} GROUP BY 1`),
    q(`SELECT COALESCE(co.name, 'Chưa gán') AS label, a.company_id AS key, COUNT(*)::int AS n, COALESCE(SUM(a.price), 0)::bigint AS value FROM assets a LEFT JOIN companies co ON co.id = a.company_id WHERE ${w} AND a.status <> 'disposed' GROUP BY 1, 2 ORDER BY n DESC`),
    q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(a.price), 0)::bigint AS value FROM assets a WHERE ${w} AND a.status <> 'disposed'`),
    q(`SELECT l.id, l.asset_id, a.code, a.name, l.qty, l.due_date, COALESCE(u.full_name, l.borrower_name) AS borrower FROM asset_loans l JOIN assets a ON a.id = l.asset_id LEFT JOIN users u ON u.id = l.borrower_id WHERE ${w} AND l.returned_at IS NULL AND l.due_date < CURRENT_DATE ORDER BY l.due_date LIMIT 50`),
    q(`SELECT a.id, a.code, a.name, a.warranty_until FROM assets a WHERE ${w} AND a.status <> 'disposed' AND a.warranty_until BETWEEN CURRENT_DATE AND CURRENT_DATE + 60 ORDER BY a.warranty_until LIMIT 50`),
  ]);
  const lent = (await q(`SELECT COUNT(*)::int AS n FROM asset_loans l JOIN assets a ON a.id = l.asset_id WHERE ${w} AND l.returned_at IS NULL`))[0].n;
  res.json({ total: tot[0], lent, by_category: byCat, by_status: byStatus.map((x) => ({ ...x, label: STATUS[x.key] || x.key })), by_company: byCompany, overdue, warranty });
}));

router.get('/:id(\\d+)', ah(async (req, res) => {
  const a = await loadAsset(req.user, req.params.id);
  const [loans, maint] = await Promise.all([
    query(`SELECT l.*, u.full_name AS borrower_full, lb.full_name AS lent_by_name, rb.full_name AS returned_by_name
             FROM asset_loans l LEFT JOIN users u ON u.id = l.borrower_id LEFT JOIN users lb ON lb.id = l.lent_by LEFT JOIN users rb ON rb.id = l.returned_by
            WHERE l.asset_id = $1 ORDER BY l.returned_at IS NULL DESC, l.lent_at DESC, l.id DESC`, [a.id]),
    query(`SELECT m.*, u.full_name AS created_by_name FROM asset_maintenance m LEFT JOIN users u ON u.id = m.created_by WHERE m.asset_id = $1 ORDER BY m.work_date DESC, m.id DESC`, [a.id]),
  ]);
  const p = {};
  for (const x of ['edit', 'delete', 'lend']) { const sc = can(req.user, 'asset', x); p[x] = !!sc && inScope(req.user, sc, target(a)); }
  res.json({ ...a, loans: loans.rows, maintenance: maint.rows, can: p });
}));

router.get('/:id(\\d+)/photo', ah(async (req, res) => {
  await loadAsset(req.user, req.params.id);
  const r = (await query('SELECT photo, photo_mime FROM assets WHERE id = $1', [req.params.id])).rows[0];
  if (!r?.photo) throw httpError(404, 'Chưa có ảnh');
  res.setHeader('Content-Type', r.photo_mime || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=600');
  res.end(r.photo);
}));

const assetSchema = z.object({
  code: optStr(40),
  name: z.string().trim().min(1, 'Nhập tên tài sản').max(255),
  category_id: optInt,
  kind: z.enum(['unit', 'qty']).default('unit'),
  qty_total: z.coerce.number().int().min(0).max(1000000).optional().default(1),
  unit: z.string().trim().max(20).optional().default('cái'),
  company_id: optInt, department_id: optInt, holder_id: optInt,
  location: optStr(255), serial: optStr(120), model: optStr(160), supplier: optStr(200),
  purchase_date: optDate, warranty_until: optDate,
  price: z.union([z.coerce.number().min(0), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : Number(v))),
  status: z.enum(Object.keys(STATUS)).optional().default('ready'),
  note: optStr(4000),
  photo: z.object({ name: z.string().max(200), content: z.string() }).optional().nullable(),
  remove_photo: z.boolean().optional(),
});
const photoOf = (p) => {
  if (!p) return null;
  const buf = Buffer.from(p.content, 'base64');
  if (buf.length > 5 * 1024 * 1024) throw httpError(400, 'Ảnh quá lớn (tối đa 5MB)');
  const ext = (p.name.split('.').pop() || '').toLowerCase();
  return { buf, mime: { png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || 'image/jpeg' };
};
const cols = (b) => [b.name, b.category_id, b.kind, b.kind === 'unit' ? 1 : b.qty_total, b.unit || 'cái', b.company_id, b.department_id, b.location, b.holder_id,
  b.serial, b.model, b.supplier, b.purchase_date, b.price, b.warranty_until, b.status, b.note];

router.post('/', ah(async (req, res) => {
  const b = validate(assetSchema, req.body);
  if (!b.company_id) b.company_id = req.user.company_id;
  mustCan(req.user, 'create', { holder_id: b.holder_id, company_id: b.company_id, department_id: b.department_id });
  const ph = photoOf(b.photo);
  const id = await tx(async (c) => {
    let code = b.code;
    if (!code) {
      const pre = b.category_id ? (await c.query('SELECT prefix FROM asset_categories WHERE id = $1', [b.category_id])).rows[0]?.prefix : null;
      code = await nextCode(c, pre);
    }
    if ((await c.query('SELECT 1 FROM assets WHERE code = $1', [code])).rowCount) throw httpError(400, `Mã ${code} đã tồn tại`);
    const { rows } = await c.query(
      `INSERT INTO assets(name, category_id, kind, qty_total, unit, company_id, department_id, location, holder_id, serial, model, supplier,
                          purchase_date, price, warranty_until, status, note, code, photo, photo_mime, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [...cols(b), code, ph?.buf || null, ph?.mime || null, req.user.id]);
    return rows[0].id;
  });
  res.status(201).json({ id });
}));

router.put('/:id(\\d+)', ah(async (req, res) => {
  const a = await loadAsset(req.user, req.params.id);
  mustCan(req.user, 'edit', a);
  const b = validate(assetSchema, req.body);
  if (b.kind === 'qty' && b.qty_total < a.qty_lent) throw httpError(400, `Đang cho mượn ${a.qty_lent} ${a.unit} – tổng số lượng không được nhỏ hơn`);
  if (a.open_loans && b.kind !== a.kind) throw httpError(400, 'Đang có lượt mượn chưa trả – không đổi được kiểu quản lý');
  const ph = photoOf(b.photo);
  const code = b.code || a.code;
  if (code !== a.code && (await query('SELECT 1 FROM assets WHERE code = $1 AND id <> $2', [code, a.id])).rowCount) throw httpError(400, `Mã ${code} đã tồn tại`);
  // trạng thái "đang cho mượn" do hệ thống quản lý
  const status = a.kind === 'unit' && a.open_loans ? 'lent' : (b.status === 'lent' ? 'ready' : b.status);
  await query(
    `UPDATE assets SET name=$1, category_id=$2, kind=$3, qty_total=$4, unit=$5, company_id=$6, department_id=$7, location=$8, holder_id=$9, serial=$10,
            model=$11, supplier=$12, purchase_date=$13, price=$14, warranty_until=$15, status=$16, note=$17, code=$18, updated_at=NOW()
            ${ph ? ', photo=$20, photo_mime=$21' : b.remove_photo ? ', photo=NULL, photo_mime=NULL' : ''}
      WHERE id=$19`,
    [...cols({ ...b, status }), code, a.id, ...(ph ? [ph.buf, ph.mime] : [])]);
  res.json({ ok: true });
}));

router.delete('/:id(\\d+)', ah(async (req, res) => {
  const a = await loadAsset(req.user, req.params.id);
  mustCan(req.user, 'delete', a);
  if (a.open_loans) throw httpError(400, 'Tài sản đang cho mượn – nhận trả trước khi xóa');
  await query('DELETE FROM assets WHERE id = $1', [a.id]);
  res.json({ ok: true });
}));

/* ---------------- cho mượn – trả ---------------- */
const lendSchema = z.object({
  borrower_id: optInt, borrower_name: optStr(200), qty: z.coerce.number().int().positive().optional().default(1),
  borrower_company_id: optInt, borrower_company_name: optStr(200),
  lent_at: optDate, due_date: optDate, purpose: optStr(500), cond_out: optStr(500),
});
/** Ghi 1 lượt cho mượn (đã kiểm tra quyền) */
async function doLend(c, user, a, b) {
  if (!b.borrower_id && !b.borrower_name) throw httpError(400, 'Chọn người mượn');
  if (a.kind === 'unit') {
    if (a.status !== 'ready') throw httpError(400, `Thiết bị đang ở trạng thái "${STATUS[a.status]}" – không cho mượn được`);
    b.qty = 1;
  } else if (b.qty > a.qty_available) throw httpError(400, `Chỉ còn ${a.qty_available} ${a.unit} trong kho`);
  const lentAt = b.lent_at || today();
  if (b.due_date && b.due_date < lentAt) throw httpError(400, 'Hạn trả phải sau ngày mượn');
  let coId = b.borrower_company_id;
  if (!coId && b.borrower_id && !b.borrower_company_name) coId = (await c.query('SELECT company_id FROM users WHERE id = $1', [b.borrower_id])).rows[0]?.company_id || null;
  const { rows } = await c.query(
    `INSERT INTO asset_loans(asset_id, borrower_id, borrower_name, qty, lent_at, due_date, purpose, cond_out, lent_by, borrower_company_id, borrower_company_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [a.id, b.borrower_id, b.borrower_id ? null : b.borrower_name, b.qty, lentAt, b.due_date, b.purpose, b.cond_out, user.id, coId, coId ? null : b.borrower_company_name]);
  if (a.kind === 'unit') await c.query(`UPDATE assets SET status = 'lent', updated_at = NOW() WHERE id = $1`, [a.id]);
  if (b.borrower_id && b.borrower_id !== user.id) {
    await notify([b.borrower_id], `🖥 Bạn đã mượn ${b.qty > 1 ? `${b.qty} ${a.unit} ` : ''}${a.name} (${a.code})${b.due_date ? ` – hạn trả ${b.due_date.split('-').reverse().join('/')}` : ''}`, `/assets/${a.id}`, c);
  }
  return rows[0].id;
}
router.post('/:id(\\d+)/lend', ah(async (req, res) => {
  const a = await loadAsset(req.user, req.params.id);
  mustCan(req.user, 'lend', a);
  const b = validate(lendSchema, req.body);
  const id = await tx((c) => doLend(c, req.user, a, b));
  res.status(201).json({ id });
}));

/** Ghi cho mượn nhanh từ tab "Cho mượn – trả": chọn tài sản có sẵn hoặc gõ thiết bị mới (tự thêm vào danh mục) */
router.post('/loans', ah(async (req, res) => {
  const b = validate(lendSchema.extend({
    asset_id: optInt,
    new_asset: z.object({
      name: z.string().trim().min(1, 'Nhập tên thiết bị').max(255), category_id: optInt, kind: z.enum(['unit', 'qty']).default('unit'),
      qty_total: z.coerce.number().int().min(1).max(1000000).optional().default(1), unit: z.string().trim().max(20).optional().default('cái'), serial: optStr(120),
      model: optStr(160), photo: z.object({ name: z.string().max(200), content: z.string() }).optional().nullable(),
    }).optional().nullable(),
  }), req.body);
  if (!b.asset_id && !b.new_asset) throw httpError(400, 'Chọn tài sản cho mượn');
  let assetId = b.asset_id;
  if (!assetId) {
    const n = b.new_asset;
    const co = req.user.company_id || b.borrower_company_id || null; // tài sản thuộc công ty người ghi
    mustCan(req.user, 'create', { company_id: co, department_id: null, holder_id: null });
    mustCan(req.user, 'lend', { company_id: co, department_id: null, holder_id: null });
    assetId = await tx(async (c) => {
      const pre = n.category_id ? (await c.query('SELECT prefix FROM asset_categories WHERE id = $1', [n.category_id])).rows[0]?.prefix : null;
      const code = await nextCode(c, pre);
      const ph = photoOf(n.photo);
      return (await c.query(`INSERT INTO assets(code, name, category_id, kind, qty_total, unit, company_id, serial, model, photo, photo_mime, status, created_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ready',$12) RETURNING id`,
      [code, n.name, n.category_id, n.kind, n.kind === 'unit' ? 1 : Math.max(n.qty_total, b.qty || 1), n.unit || 'cái', co || null, n.serial, n.model, ph?.buf || null, ph?.mime || null, req.user.id])).rows[0].id;
    });
  }
  const a = await loadAsset(req.user, assetId);
  mustCan(req.user, 'lend', a);
  const id = await tx((c) => doLend(c, req.user, a, b));
  res.status(201).json({ id, asset_id: a.id, code: a.code });
}));

router.post('/loans/:lid(\\d+)/return', ah(async (req, res) => {
  const l = (await query('SELECT * FROM asset_loans WHERE id = $1', [req.params.lid])).rows[0];
  if (!l) throw httpError(404, 'Không tìm thấy lượt mượn');
  if (l.returned_at) throw httpError(400, 'Lượt mượn này đã trả');
  const a = await loadAsset(req.user, l.asset_id);
  mustCan(req.user, 'lend', a);
  const b = validate(z.object({ returned_at: optDate, cond_in: optStr(500), return_note: optStr(500), status: z.enum(['ready', 'broken', 'repair', 'lost']).optional().default('ready') }), req.body);
  const day = b.returned_at || today();
  if (day < l.lent_at) throw httpError(400, 'Ngày trả phải sau ngày mượn');
  await tx(async (c) => {
    await c.query('UPDATE asset_loans SET returned_at=$1, cond_in=$2, return_note=$3, returned_by=$4 WHERE id=$5', [day, b.cond_in, b.return_note, req.user.id, l.id]);
    if (a.kind === 'unit') await c.query('UPDATE assets SET status=$1, updated_at=NOW() WHERE id=$2', [b.status, a.id]);
    else if (b.status === 'lost' || b.status === 'broken') {
      // dụng cụ theo số lượng: mất / hỏng khi trả -> giảm tổng số lượng
      await c.query('UPDATE assets SET qty_total = GREATEST(0, qty_total - $1), updated_at=NOW() WHERE id=$2', [l.qty, a.id]);
    }
  });
  res.json({ ok: true });
}));

/** Lấy 1 lượt mượn + kiểm tra quyền cho mượn / trả */
async function loadLoan(req) {
  const l = (await query('SELECT * FROM asset_loans WHERE id = $1', [req.params.lid])).rows[0];
  if (!l) throw httpError(404, 'Không tìm thấy lượt mượn');
  const a = await loadAsset(req.user, l.asset_id);
  mustCan(req.user, 'lend', a);
  return { l, a };
}

/** Sửa lượt mượn (người mượn, công ty, ngày, hạn, số lượng, tình trạng…) */
router.put('/loans/:lid(\\d+)', ah(async (req, res) => {
  const { l, a } = await loadLoan(req);
  const b = validate(lendSchema.extend({ returned_at: optDate, cond_in: optStr(500), return_note: optStr(500) }), req.body);
  if (!b.borrower_id && !b.borrower_name) throw httpError(400, 'Chọn người mượn');
  const lentAt = b.lent_at || l.lent_at;
  if (b.due_date && b.due_date < lentAt) throw httpError(400, 'Hạn trả phải sau ngày mượn');
  if (l.returned_at && b.returned_at && b.returned_at < lentAt) throw httpError(400, 'Ngày trả phải sau ngày mượn');
  let qty = a.kind === 'unit' ? 1 : b.qty;
  if (a.kind === 'qty' && !l.returned_at && qty > l.qty && qty - l.qty > a.qty_available) throw httpError(400, `Chỉ còn ${a.qty_available} ${a.unit} để mượn thêm`);
  let coId = b.borrower_company_id;
  if (!coId && b.borrower_id && !b.borrower_company_name) coId = (await query('SELECT company_id FROM users WHERE id = $1', [b.borrower_id])).rows[0]?.company_id || null;
  await query(`UPDATE asset_loans SET borrower_id=$1, borrower_name=$2, qty=$3, lent_at=$4, due_date=$5, purpose=$6, cond_out=$7,
      borrower_company_id=$8, borrower_company_name=$9, returned_at=CASE WHEN returned_at IS NULL THEN NULL ELSE COALESCE($10::date, returned_at) END,
      cond_in=COALESCE($11, cond_in), return_note=COALESCE($12, return_note) WHERE id=$13`,
  [b.borrower_id, b.borrower_id ? null : b.borrower_name, qty, lentAt, b.due_date, b.purpose, b.cond_out, coId, coId ? null : b.borrower_company_name,
    b.returned_at, b.cond_in, b.return_note, l.id]);
  res.json({ ok: true });
}));

/** Xóa lượt mượn (ghi nhầm). Đang mượn thì thiết bị trở lại "Sẵn sàng" */
router.delete('/loans/:lid(\\d+)', ah(async (req, res) => {
  const { l, a } = await loadLoan(req);
  await tx(async (c) => {
    await c.query('DELETE FROM asset_loans WHERE id = $1', [l.id]);
    if (!l.returned_at && a.kind === 'unit') await c.query(`UPDATE assets SET status = 'ready', updated_at = NOW() WHERE id = $1 AND status = 'lent'`, [a.id]);
  });
  res.json({ ok: true });
}));

/** Bỏ tick "đã trả" (tick nhầm) -> quay lại đang mượn */
router.post('/loans/:lid(\\d+)/unreturn', ah(async (req, res) => {
  const { l, a } = await loadLoan(req);
  if (!l.returned_at) throw httpError(400, 'Lượt mượn này chưa trả');
  if (a.kind === 'unit' && a.status !== 'ready') throw httpError(400, `Thiết bị đang "${STATUS[a.status]}" – không chuyển về đang mượn được`);
  if (a.kind === 'qty' && l.qty > a.qty_available) throw httpError(400, `Kho chỉ còn ${a.qty_available} ${a.unit}`);
  await tx(async (c) => {
    await c.query('UPDATE asset_loans SET returned_at = NULL, returned_by = NULL, cond_in = NULL, return_note = NULL WHERE id = $1', [l.id]);
    if (a.kind === 'unit') await c.query(`UPDATE assets SET status = 'lent', updated_at = NOW() WHERE id = $1`, [a.id]);
  });
  res.json({ ok: true });
}));

/** Tên người mượn đã gõ tay trước đây (gợi ý khi gõ) */
router.get('/borrowers', ah(async (req, res) => {
  const { rows } = await query(`SELECT l.borrower_name AS name, MAX(COALESCE(c.name, l.borrower_company_name)) AS company, MAX(l.borrower_company_id) AS company_id, MAX(l.id) AS last
      FROM asset_loans l LEFT JOIN companies c ON c.id = l.borrower_company_id WHERE l.borrower_name IS NOT NULL GROUP BY l.borrower_name ORDER BY last DESC LIMIT 300`);
  res.json(rows);
}));

/** Danh sách lượt mượn: open (đang mượn) | overdue | returned | all */
router.get('/loans', ah(async (req, res) => {
  const params = [];
  const w = [viewWhere(req.user, params)];
  const st = req.query.status || 'open';
  if (st === 'open') w.push('l.returned_at IS NULL');
  else if (st === 'overdue') w.push('l.returned_at IS NULL AND l.due_date < CURRENT_DATE');
  else if (st === 'returned') w.push('l.returned_at IS NOT NULL');
  if (req.query.q) { params.push(`%${req.query.q}%`); w.push(`(a.code ILIKE $${params.length} OR a.name ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR l.borrower_name ILIKE $${params.length} OR l.borrower_company_name ILIKE $${params.length})`); }
  if (req.query.mine === '1') { params.push(req.user.id); w.push(`l.borrower_id = $${params.length}`); }
  if (req.query.company_id) { params.push(req.query.company_id); w.push(`l.borrower_company_id = $${params.length}`); }
  const { rows } = await query(
    `SELECT l.*, a.code, a.name, a.unit, a.kind, a.company_id, a.department_id, a.holder_id, COALESCE(u.full_name, l.borrower_name) AS borrower,
            ud.name AS borrower_department, lb.full_name AS lent_by_name, ac.name AS category_name,
            COALESCE(bc.name, l.borrower_company_name) AS borrower_company,
            (l.returned_at IS NULL AND l.due_date < CURRENT_DATE) AS is_overdue,
            CASE WHEN l.returned_at IS NULL AND l.due_date IS NOT NULL THEN CURRENT_DATE - l.due_date END AS days_overdue
       FROM asset_loans l JOIN assets a ON a.id = l.asset_id
       LEFT JOIN users u ON u.id = l.borrower_id LEFT JOIN departments ud ON ud.id = u.department_id
       LEFT JOIN users lb ON lb.id = l.lent_by LEFT JOIN companies bc ON bc.id = l.borrower_company_id
       LEFT JOIN asset_categories ac ON ac.id = a.category_id
      WHERE ${w.join(' AND ')}
      ORDER BY l.returned_at IS NULL DESC, l.due_date NULLS LAST, l.id DESC LIMIT 2000`, params);
  const lend = can(req.user, 'asset', 'lend');
  res.json(rows.map((r) => {
    const ok = !!lend && inScope(req.user, lend, { id: r.holder_id, company_id: r.company_id, department_id: r.department_id });
    return { ...r, can_return: !r.returned_at && ok, can_edit: ok };
  }));
}));

/* ---------------- bảo trì / sửa chữa ---------------- */
router.post('/:id(\\d+)/maintenance', ah(async (req, res) => {
  const a = await loadAsset(req.user, req.params.id);
  mustCan(req.user, 'edit', a);
  const b = validate(z.object({
    work_date: optDate, kind: z.enum(['repair', 'maintain', 'upgrade']).default('repair'), description: z.string().trim().min(1, 'Nhập nội dung').max(4000),
    cost: z.union([z.coerce.number().min(0), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : Number(v))),
    vendor: optStr(200), set_status: z.enum(['', 'ready', 'repair', 'broken', 'disposed']).optional().default(''),
  }), req.body);
  await tx(async (c) => {
    await c.query('INSERT INTO asset_maintenance(asset_id, work_date, kind, description, cost, vendor, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [a.id, b.work_date || today(), b.kind, b.description, b.cost, b.vendor, req.user.id]);
    if (b.set_status && !(a.kind === 'unit' && a.open_loans)) await c.query('UPDATE assets SET status=$1, updated_at=NOW() WHERE id=$2', [b.set_status, a.id]);
  });
  res.status(201).json({ ok: true });
}));
router.delete('/maintenance/:mid(\\d+)', ah(async (req, res) => {
  const m = (await query('SELECT asset_id FROM asset_maintenance WHERE id = $1', [req.params.mid])).rows[0];
  if (!m) throw httpError(404, 'Không tìm thấy');
  mustCan(req.user, 'edit', await loadAsset(req.user, m.asset_id));
  await query('DELETE FROM asset_maintenance WHERE id = $1', [req.params.mid]);
  res.json({ ok: true });
}));
/** Nhật ký sửa chữa / bảo trì toàn bộ */
router.get('/maintenance', ah(async (req, res) => {
  const params = [];
  const w = viewWhere(req.user, params);
  const { rows } = await query(`SELECT m.*, a.code, a.name, u.full_name AS created_by_name FROM asset_maintenance m JOIN assets a ON a.id = m.asset_id
      LEFT JOIN users u ON u.id = m.created_by WHERE ${w} ORDER BY m.work_date DESC, m.id DESC LIMIT 1000`, params);
  res.json(rows);
}));

/* ---------------- kiểm kê ---------------- */
router.get('/audits', ah(async (req, res) => {
  const { rows } = await query(`SELECT au.*, co.name AS company_name, u.full_name AS created_by_name,
      (SELECT COUNT(*)::int FROM asset_audit_items i WHERE i.audit_id = au.id) AS checked,
      (SELECT COUNT(*)::int FROM asset_audit_items i WHERE i.audit_id = au.id AND i.result <> 'ok') AS issues
    FROM asset_audits au LEFT JOIN companies co ON co.id = au.company_id LEFT JOIN users u ON u.id = au.created_by ORDER BY au.id DESC LIMIT 200`);
  const sc = can(req.user, 'asset', 'audit');
  res.json(rows.filter((r) => sc && (sc === 'group' || !r.company_id || inScope(req.user, sc, { company_id: r.company_id }))));
}));
router.post('/audits', ah(async (req, res) => {
  const b = validate(z.object({ name: z.string().trim().min(1).max(200), company_id: optInt }), req.body);
  if (!b.company_id && can(req.user, 'asset', 'audit') !== 'group') b.company_id = req.user.company_id;
  mustCan(req.user, 'audit', b.company_id ? { company_id: b.company_id } : null);
  const r = await query('INSERT INTO asset_audits(name, company_id, created_by) VALUES ($1,$2,$3) RETURNING id', [b.name, b.company_id, req.user.id]);
  res.status(201).json({ id: r.rows[0].id });
}));
async function loadAudit(req) {
  const au = (await query('SELECT au.*, co.name AS company_name FROM asset_audits au LEFT JOIN companies co ON co.id = au.company_id WHERE au.id = $1', [req.params.aid])).rows[0];
  if (!au) throw httpError(404, 'Không tìm thấy đợt kiểm kê');
  mustCan(req.user, 'audit', au.company_id ? { company_id: au.company_id } : null);
  return au;
}
router.get('/audits/:aid(\\d+)', ah(async (req, res) => {
  const au = await loadAudit(req);
  const params = [au.id];
  const w = [`a.status <> 'disposed'`];
  if (au.company_id) { params.push(au.company_id); w.push(`a.company_id = $${params.length}`); }
  const { rows } = await query(
    `SELECT a.id, a.code, a.name, a.kind, a.qty_total, a.unit, a.location, a.status, co.name AS company_name, d.name AS department_name, h.full_name AS holder_name,
            c.name AS category_name, i.result, i.qty_found, i.note, i.checked_at, cu.full_name AS checked_by_name,
            COALESCE((SELECT SUM(qty) FROM asset_loans l WHERE l.asset_id = a.id AND l.returned_at IS NULL), 0)::int AS qty_lent
       FROM assets a LEFT JOIN asset_audit_items i ON i.asset_id = a.id AND i.audit_id = $1
       LEFT JOIN companies co ON co.id = a.company_id LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN users h ON h.id = a.holder_id LEFT JOIN asset_categories c ON c.id = a.category_id LEFT JOIN users cu ON cu.id = i.checked_by
      WHERE ${w.join(' AND ')} ORDER BY co.name NULLS LAST, d.name NULLS LAST, a.code`, params);
  res.json({ ...au, items: rows });
}));
router.post('/audits/:aid(\\d+)/check', ah(async (req, res) => {
  const au = await loadAudit(req);
  if (au.status !== 'open') throw httpError(400, 'Đợt kiểm kê đã khóa');
  const b = validate(z.object({ asset_id: z.coerce.number().int(), result: z.enum(['ok', 'missing', 'broken', '']), qty_found: z.coerce.number().int().min(0).optional().nullable(), note: optStr(500) }), req.body);
  if (!b.result) await query('DELETE FROM asset_audit_items WHERE audit_id = $1 AND asset_id = $2', [au.id, b.asset_id]);
  else await query(`INSERT INTO asset_audit_items(audit_id, asset_id, result, qty_found, note, checked_by) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (audit_id, asset_id) DO UPDATE SET result=EXCLUDED.result, qty_found=EXCLUDED.qty_found, note=EXCLUDED.note, checked_by=EXCLUDED.checked_by, checked_at=NOW()`,
  [au.id, b.asset_id, b.result, b.qty_found ?? null, b.note, req.user.id]);
  res.json({ ok: true });
}));
router.post('/audits/:aid(\\d+)/close', ah(async (req, res) => {
  const au = await loadAudit(req);
  const b = validate(z.object({ apply: z.boolean().optional().default(false) }), req.body || {});
  await tx(async (c) => {
    if (b.apply) {
      // cập nhật trạng thái tài sản theo kết quả kiểm kê (không đụng thiết bị đang cho mượn)
      await c.query(`UPDATE assets a SET status = CASE i.result WHEN 'missing' THEN 'lost' ELSE 'broken' END, updated_at = NOW()
          FROM asset_audit_items i WHERE i.audit_id = $1 AND i.asset_id = a.id AND i.result <> 'ok' AND a.kind = 'unit' AND a.status <> 'lent'`, [au.id]);
    }
    await c.query(`UPDATE asset_audits SET status = 'closed', closed_at = NOW() WHERE id = $1`, [au.id]);
  });
  res.json({ ok: true });
}));
router.delete('/audits/:aid(\\d+)', ah(async (req, res) => {
  await loadAudit(req);
  await query('DELETE FROM asset_audits WHERE id = $1', [req.params.aid]);
  res.json({ ok: true });
}));

/* ---------------- chụp ảnh thiết bị -> đọc chữ trên tem ---------------- */
router.post('/photo-read', ah(async (req, res) => {
  if (!can(req.user, 'asset', 'create') && !can(req.user, 'asset', 'lend')) throw httpError(403, 'Không có quyền');
  const { content } = validate(z.object({ content: z.string().min(100) }), req.body);
  const buf = Buffer.from(content, 'base64');
  if (buf.length > 8 * 1024 * 1024) throw httpError(400, 'Ảnh quá lớn');
  const cats = (await query('SELECT id, name, kind FROM asset_categories ORDER BY sort_order')).rows;
  const sameSerial = async (sn) => (sn ? (await query('SELECT id, code, name, status FROM assets WHERE serial ILIKE $1 LIMIT 1', [sn])).rows[0] || null : null);
  const G = require('../lib/ai');
  let aiError = null;
  // 1) AI nhận diện đồ vật (nếu đã cấu hình khóa đọc được ảnh) – theo thứ tự ưu tiên khóa
  if ((await G.status()).vision) {
    try {
      const r = await G.identifyAsset(content, req.body.mime || 'image/jpeg', cats.map((x) => x.name), { userId: req.user.id });
      r.remaining = await G.remainingFor(r.ai_key_id, r.ai_model).catch(() => null);
      const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const c = r.category ? cats.find((x) => norm(x.name) === norm(r.category)) || cats.find((x) => norm(x.name).startsWith(norm(r.category).split(' ')[0])) : null;
      return res.json({ ...r, category: c?.name || r.category, category_id: c?.id || null, kind: r.kind || c?.kind || null, found: !!r.name, source: 'ai', existing: await sameSerial(r.serial) });
    } catch (e) { aiError = e.message; }
  }
  // 2) không có / lỗi AI -> đọc chữ trên tem bằng OCR trên máy chủ
  let text = '';
  try { text = await require('../lib/textExtract').ocrImage(buf); } catch (e) { throw httpError(400, `Không đọc được ảnh: ${e.message}`); }
  const r = require('../lib/assetLabel').readLabel(text);
  const c = r.category ? cats.find((x) => x.name.toLowerCase().startsWith(r.category.toLowerCase())) : null;
  res.json({ ...r, category_id: c?.id || null, kind: c?.kind || null, source: 'ocr', ai_error: aiError, existing: await sameSerial(r.serial) });
}));

/* ---------------- tem QR ---------------- */
router.post('/labels', ah(async (req, res) => {
  const b = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(500), base: z.string().url().max(300) }), req.body);
  const QR = require('qrcode');
  const params = [b.ids];
  const { rows } = await query(`SELECT a.id, a.code, a.name, a.serial, co.name AS company_name FROM assets a LEFT JOIN companies co ON co.id = a.company_id
      LEFT JOIN users h ON h.id = a.holder_id WHERE a.id = ANY($1) AND ${viewWhere(req.user, params)} ORDER BY a.code`, params);
  const base = b.base.replace(/\/+$/, '');
  const out = [];
  for (const r of rows) out.push({ ...r, url: `${base}/assets/${r.id}`, qr: await QR.toDataURL(`${base}/assets/${r.id}`, { margin: 1, width: 240, errorCorrectionLevel: 'M' }) });
  res.json(out);
}));

/* ---------------- Excel ---------------- */
const XCOLS = [
  ['code', 'Mã tài sản', 14], ['name', 'Tên tài sản (*)', 34], ['category', 'Loại', 20], ['kind', 'Kiểu quản lý', 16], ['qty_total', 'Số lượng', 10], ['unit', 'ĐVT', 8],
  ['company', 'Công ty', 28], ['department', 'Phòng ban', 22], ['location', 'Vị trí', 18], ['holder', 'Người giữ (tên đăng nhập / họ tên)', 24],
  ['serial', 'Serial', 18], ['model', 'Model / cấu hình', 22], ['supplier', 'Nhà cung cấp', 20], ['purchase_date', 'Ngày mua', 12], ['price', 'Nguyên giá', 14],
  ['warranty_until', 'Bảo hành đến', 12], ['status', 'Trạng thái', 16], ['note', 'Ghi chú', 26],
];
async function sheet(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tài sản');
  ws.columns = XCOLS.map(([key, header, width]) => ({ key, header, width }));
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF302E6D' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
  ws.getRow(1).height = 30;
  for (const r of rows) ws.addRow(r);
  ws.getColumn('price').numFmt = '#,##0';
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const g = wb.addWorksheet('Hướng dẫn');
  g.addRows([['Kiểu quản lý', 'Từng chiếc (laptop, máy chiếu…) hoặc Theo số lượng (tô vít, bút chiếu…)'], ['Trạng thái', Object.values(STATUS).join(' / ')],
    ['Mã tài sản', 'Bỏ trống để hệ thống tự sinh theo tiền tố của loại. Trùng mã có sẵn = cập nhật tài sản đó'], ['Loại', 'Chưa có thì tự tạo mới'], ['Ngày', 'dd/mm/yyyy']]);
  g.getColumn(1).width = 18; g.getColumn(2).width = 90;
  return wb;
}
router.get('/export', ah(async (req, res) => {
  const { params, where } = listWhere(req);
  const { rows } = await query(`${SELECT} WHERE ${where} ORDER BY a.code`, params);
  const vn = (d) => (d ? new Date(`${d}T00:00:00Z`) : null);
  const wb = await sheet(rows.map((r) => ({ ...r, category: r.category_name, kind: KIND[r.kind], company: r.company_name, department: r.department_name, holder: r.holder_name,
    purchase_date: vn(r.purchase_date), warranty_until: vn(r.warranty_until), price: r.price != null ? Number(r.price) : null, status: STATUS[r.status] })));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="tai-san-${today()}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));
router.get('/import-template', ah(async (req, res) => {
  const wb = await sheet([{ name: 'Laptop Dell Latitude 5440', category: 'Laptop', kind: 'Từng chiếc', qty_total: 1, unit: 'cái', location: 'Phòng IT', serial: 'ABC123', status: 'Sẵn sàng' },
    { name: 'Tô vít bộ 6 chiếc', category: 'Dụng cụ (tô vít, kìm…)', kind: 'Theo số lượng', qty_total: 10, unit: 'bộ', location: 'Tủ kỹ thuật', status: 'Sẵn sàng' }]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-tai-san.xlsx"');
  await wb.xlsx.write(res); res.end();
}));
router.post('/import', ah(async (req, res) => {
  mustCan(req.user, 'create');
  const { content } = validate(z.object({ content: z.string().min(10) }), req.body);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(Buffer.from(content, 'base64')); } catch { throw httpError(400, 'File không phải Excel (.xlsx)'); }
  const ws = wb.worksheets[0];
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  const head = {};
  ws.getRow(1).eachCell((c, i) => { const h = norm(c.text); const k = XCOLS.find(([, l]) => norm(l).replace(/\s*\(.*\)$/, '') === h.replace(/\s*\(.*\)$/, '') || h.startsWith(norm(l).split(' (')[0])); if (k) head[k[0]] = i; });
  if (!head.name) throw httpError(400, 'Không thấy cột "Tên tài sản" ở dòng 1 – dùng file mẫu nhập');
  const [cats, comps, depts, users] = await Promise.all([
    query('SELECT id, name, prefix, kind FROM asset_categories'), query('SELECT id, name, code FROM companies'),
    query('SELECT id, name, company_id FROM departments'), query('SELECT id, username, full_name, company_id FROM users WHERE is_active')]);
  const statusOf = (t) => Object.keys(STATUS).find((k) => norm(STATUS[k]) === norm(t)) || 'ready';
  const dateOf = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(v).trim());
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null);
  };
  const out = { created: 0, updated: 0, errors: [], new_categories: [] };
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const val = (k) => { if (!head[k]) return null; const c = row.getCell(head[k]); const v = c.value?.result ?? c.value; return v?.text ?? v; };
    const txt = (k) => { const v = val(k); return v == null || v === '' ? null : String(v).trim(); };
    const name = txt('name');
    if (!name) continue;
    try {
      await tx(async (c) => {
        let cat = null;
        const cn = txt('category');
        if (cn) {
          cat = cats.rows.find((x) => norm(x.name) === norm(cn));
          if (!cat) {
            const kindNew = /so luong/.test(norm(txt('kind'))) ? 'qty' : 'unit';
            const pre = norm(cn).split(' ').map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'TS';
            cat = (await c.query('INSERT INTO asset_categories(name, prefix, kind) VALUES ($1,$2,$3) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id, name, prefix, kind', [cn, pre, kindNew])).rows[0];
            cats.rows.push(cat); out.new_categories.push(cn);
          }
        }
        const kind = txt('kind') ? (/so luong/.test(norm(txt('kind'))) ? 'qty' : 'unit') : (cat?.kind || 'unit');
        const coT = txt('company');
        const co = coT ? comps.rows.find((x) => norm(x.name) === norm(coT) || norm(x.code) === norm(coT)) : null;
        if (coT && !co) throw new Error(`không thấy công ty "${coT}"`);
        const company_id = co?.id || req.user.company_id;
        const dT = txt('department');
        const dep = dT ? depts.rows.find((x) => x.company_id === company_id && norm(x.name) === norm(dT)) : null;
        const hT = txt('holder');
        const hol = hT ? users.rows.find((x) => norm(x.username) === norm(hT)) || users.rows.find((x) => norm(x.full_name) === norm(hT) && x.company_id === company_id) || users.rows.find((x) => norm(x.full_name) === norm(hT)) : null;
        const price = val('price'); const qty = Number(val('qty_total')) || 1;
        const b = {
          name, category_id: cat?.id || null, kind, qty_total: kind === 'unit' ? 1 : qty, unit: txt('unit') || 'cái', company_id, department_id: dep?.id || null,
          location: txt('location'), holder_id: hol?.id || null, serial: txt('serial'), model: txt('model'), supplier: txt('supplier'),
          purchase_date: dateOf(val('purchase_date')), price: price != null && price !== '' && !Number.isNaN(Number(price)) ? Number(price) : null,
          warranty_until: dateOf(val('warranty_until')), status: statusOf(txt('status')), note: txt('note'),
        };
        mustCan(req.user, 'create', { holder_id: b.holder_id, company_id: b.company_id, department_id: b.department_id });
        const code = txt('code');
        const ex = code ? (await c.query('SELECT id, status FROM assets WHERE code = $1', [code])).rows[0] : null;
        if (ex) {
          if (ex.status === 'lent') b.status = 'lent';
          await c.query(`UPDATE assets SET name=$1, category_id=$2, kind=$3, qty_total=$4, unit=$5, company_id=$6, department_id=$7, location=$8, holder_id=$9, serial=$10,
              model=$11, supplier=$12, purchase_date=$13, price=$14, warranty_until=$15, status=$16, note=$17, updated_at=NOW() WHERE id=$18`, [...cols(b), ex.id]);
          out.updated++;
        } else {
          await c.query(`INSERT INTO assets(name, category_id, kind, qty_total, unit, company_id, department_id, location, holder_id, serial, model, supplier,
              purchase_date, price, warranty_until, status, note, code, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
          [...cols(b), code || await nextCode(c, cat?.prefix), req.user.id]);
          out.created++;
        }
      });
    } catch (e) { out.errors.push(`Dòng ${r}: ${e.message}`); }
  }
  res.json(out);
}));

module.exports = router;
module.exports.STATUS = STATUS;
