/** Nhật ký công nợ, cảnh báo, báo cáo theo kỳ, ngày bắt đầu tính công nợ */
const {
  ah, canPerm, clearSettingsCache, dateStr, getSettings, logPayable, query, requireRole, scope, tx,
  validate, who, z,
} = require('./_shared');

/* ---------- Nhật ký công nợ + cảnh báo chưa xem ---------- */
const LOG_KIND = { invoice_new: 'Hóa đơn mới', supplier_new: 'NCC mới', sync: 'Đồng bộ email', import: 'Nhập file', paid: 'Tick đã trả', unpaid: 'Bỏ tick', payment: 'Thanh toán',
  dntt: 'Lập ĐNTT', delete: 'Xóa khoản nợ', purge: 'Xóa công nợ cũ', supplier_delete: 'Xóa NCC', supplier_update: 'Sửa NCC' };

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/log', ah(async (req, res) => {
    const params = [];
    const where = ['TRUE'];
    const add = (c, v) => { params.push(v); where.push(c.replace('?', `$${params.length}`)); };
    if (req.query.kind) add('l.kind = ANY(string_to_array(?, \',\'))', req.query.kind);
    if (req.query.from) add('l.created_at >= ?::date', req.query.from);
    if (req.query.to) add(`l.created_at < (?::date + 1)`, req.query.to);
    if (req.query.q) add('l.title ILIKE ?', `%${req.query.q}%`);
    if (!req.user._payAll) { params.push(req.user.id); where.push(`(l.payable_id IN (SELECT id FROM payables WHERE owner_id = $${params.length}) OR (l.payable_id IS NULL AND l.created_by = $${params.length}))`); }
    else if (canPerm(req.user, 'payables', 'view') !== 'group') { params.push(req.user.company_id); where.push(`(l.company_id IS NULL OR l.company_id = $${params.length})`); }
    params.push(Math.min(Number(req.query.limit) || 300, 2000));
    const { rows } = await query(
      `SELECT l.*, u.full_name AS user_name, s.name AS supplier_name, c.name AS company_name
         FROM payable_log l LEFT JOIN users u ON u.id = l.created_by LEFT JOIN suppliers s ON s.id = l.supplier_id LEFT JOIN companies c ON c.id = l.company_id
        WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT $${params.length}`, params);
    const seen = (await query('SELECT last_id FROM payable_log_seen WHERE user_id=$1', [req.user.id])).rows[0]?.last_id || 0;
    res.json({ items: rows.map((r) => ({ ...r, kind_label: LOG_KIND[r.kind] || r.kind, unseen: r.id > seen })), kinds: LOG_KIND });
  }));
  /** Cảnh báo: hóa đơn mới & NCC mới kể từ lần xem trước */
  router.get('/alerts', ah(async (req, res) => {
    const seen = (await query('SELECT last_id FROM payable_log_seen WHERE user_id=$1', [req.user.id])).rows[0]?.last_id || 0;
    const { rows } = await query(
      `SELECT l.id, l.kind, l.title, l.amount, l.source, l.payable_id, l.supplier_id, l.created_at, s.name AS supplier_name, s.bank_account
         FROM payable_log l LEFT JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.id > $1 AND l.kind IN ('invoice_new','supplier_new') AND (l.created_by IS NULL OR l.created_by <> $2 OR l.source IN ('gmail','xml','pdf'))
          AND (l.payable_id IN (SELECT id FROM payables WHERE owner_id = $2) OR (l.payable_id IS NULL AND l.created_by = $2)) -- chỉ hóa đơn / NCC của chính mình
        ORDER BY l.id DESC LIMIT 500`, [seen, req.user.id]);
    const inv = rows.filter((r) => r.kind === 'invoice_new');
    const sup = rows.filter((r) => r.kind === 'supplier_new');
    res.json({ invoices: inv, suppliers: sup, invoice_total: inv.reduce((a, x) => a + Number(x.amount || 0), 0), max_id: rows[0]?.id || seen });
  }));
  router.post('/alerts/seen', ah(async (req, res) => {
    const max = (await query('SELECT COALESCE(MAX(id),0) AS m FROM payable_log')).rows[0].m;
    await query(`INSERT INTO payable_log_seen(user_id, last_id) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET last_id = EXCLUDED.last_id`, [req.user.id, max]);
    res.json({ ok: true });
  }));
  /* ---------- Báo cáo công nợ theo công ty × tuần / tháng / năm ---------- */
  router.get('/report', ah(async (req, res) => {
    const g = ['week', 'month', 'quarter', 'year'].includes(req.query.group) ? req.query.group : 'month';
    const basis = req.query.basis === 'due' ? 'p.due_date' : 'p.invoice_date';
    const params = [];
    const where = [scope(req.user, params), `p.status <> 'cancelled'`, `${basis} IS NOT NULL`];
    const s = await getSettings();
    const from = req.query.from || s.payable_start_date || null;
    if (from) { params.push(from); where.push(`${basis} >= $${params.length}`); }
    if (req.query.to) { params.push(req.query.to); where.push(`${basis} <= $${params.length}`); }
    if (req.query.company_id) { params.push(req.query.company_id); where.push(`p.company_id = $${params.length}`); }
    if (req.query.supplier_id) { params.push(req.query.supplier_id); where.push(`p.supplier_id = $${params.length}`); }
    const { rows } = await query(
      `SELECT date_trunc('${g}', ${basis})::date AS period, p.company_id, c.name AS company_name,
              COUNT(*) AS count, SUM(p.amount) AS amount, SUM(p.paid_amount) AS paid, SUM(p.amount - p.paid_amount) AS remaining,
              SUM(CASE WHEN p.due_date < CURRENT_DATE AND p.status IN ('unpaid','partial') THEN p.amount - p.paid_amount ELSE 0 END) AS overdue
         FROM payables p JOIN companies c ON c.id = p.company_id
        WHERE ${where.join(' AND ')}
        GROUP BY 1, 2, 3 ORDER BY 1, 3`, params);
    const num = (x) => Number(x) || 0;
    const label = (d) => {
      const [y, m, dd] = d.split('-');
      if (g === 'year') return y;
      if (g === 'quarter') return `Q${Math.floor((Number(m) - 1) / 3) + 1}/${y}`;
      if (g === 'month') return `${m}/${y}`;
      const end = new Date(`${d}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 6);
      return `${dd}/${m} – ${String(end.getUTCDate()).padStart(2, '0')}/${String(end.getUTCMonth() + 1).padStart(2, '0')}/${end.getUTCFullYear()}`;
    };
    const periods = [...new Set(rows.map((r) => r.period))].sort().map((p) => ({ key: p, label: label(p) }));
    const companies = [...new Map(rows.map((r) => [r.company_id, r.company_name])).entries()].map(([id, name]) => ({ id, name }));
    const cells = rows.map((r) => ({ period: r.period, company_id: r.company_id, count: num(r.count), amount: num(r.amount), paid: num(r.paid), remaining: num(r.remaining), overdue: num(r.overdue) }));
    const total = (f) => cells.filter(f).reduce((a, x) => ({ count: a.count + x.count, amount: a.amount + x.amount, paid: a.paid + x.paid, remaining: a.remaining + x.remaining, overdue: a.overdue + x.overdue }), { count: 0, amount: 0, paid: 0, remaining: 0, overdue: 0 });
    res.json({
      group: g, from, periods, cells,
      companies: companies.map((c) => ({ ...c, total: total((x) => x.company_id === c.id) })).sort((a, b) => b.total.amount - a.total.amount),
      period_totals: periods.map((p) => ({ ...p, total: total((x) => x.period === p.key) })),
      grand: total(() => true),
    });
  }));
  /* ---------- Ngày bắt đầu tính công nợ & xóa công nợ cũ ---------- */
  router.get('/start-date', ah(async (req, res) => {
    const s = await getSettings();
    const start = s.payable_start_date || null;
    const op = start ? [start] : [];
    const old = start ? (await query(`SELECT COUNT(*) AS n, COALESCE(SUM(amount - paid_amount),0) AS remaining FROM payables p WHERE COALESCE(invoice_date, created_at::date) < $1 AND ${scope(req.user, op)}`, op)).rows[0] : { n: 0, remaining: 0 };
    res.json({ start, old_count: old.n, old_remaining: Number(old.remaining) });
  }));
  router.put('/start-date', requireRole('admin'), ah(async (req, res) => {
    const { start } = validate(z.object({ start: dateStr }), req.body);
    await query(`INSERT INTO settings(key, value) VALUES ('payable_start_date', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [start]);
    clearSettingsCache();
    res.json({ ok: true });
  }));
  /** Xóa các khoản công nợ có ngày hóa đơn trước ngày bắt đầu (kèm thanh toán, chứng từ, ĐNTT) */
  router.post('/purge-before', requireRole('admin'), ah(async (req, res) => {
    const { before, confirm } = validate(z.object({ before: dateStr, confirm: z.literal('XOA') }), req.body);
    const r = await tx(async (c) => {
      const pp = [before];
      const ids = (await c.query(`SELECT id FROM payables p WHERE COALESCE(invoice_date, created_at::date) < $1 AND ${scope(req.user, pp)}`, pp)).rows.map((x) => x.id);
      if (!ids.length) return 0;
      await c.query('UPDATE gmail_sync_log SET payable_id = NULL WHERE payable_id = ANY($1)', [ids]);
      await c.query('DELETE FROM payables WHERE id = ANY($1)', [ids]);
      return ids.length;
    });
    await logPayable(null, { kind: 'purge', title: `${who(req)} xóa ${r} khoản công nợ cũ trước ${before.split('-').reverse().join('/')}`, user_id: req.user.id });
    res.json({ deleted: r });
  }));
};
