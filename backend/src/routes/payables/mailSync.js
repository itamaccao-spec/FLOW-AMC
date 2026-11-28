/** Đồng bộ hoá đơn từ email (Gmail / IMAP) và xem hoá đơn */
const {
  ah, alertNew, canEdit, dateStr, dueDays, getSettings, httpError, isConfigured, loadPayable,
  logPayable, optDate, query, refetchFiles, scope, syncGmail, validate, who, z,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/gmail/status', ah(async (req, res) => {
    const s = await getSettings();
    const stats = (await query(`SELECT result, COUNT(*) AS n FROM gmail_sync_log WHERE user_id = $1 GROUP BY result`, [req.user.id])).rows;
    const { rows: [mine] } = await query('SELECT email, kind, imap_host, last_sync_at, last_error FROM user_mail_accounts WHERE user_id = $1', [req.user.id]);
    // Hộp thư chung (.env GMAIL_USER) chỉ dành cho tài khoản quản trị; người khác dùng Gmail của chính họ
    const sharedOk = isConfigured() && req.user.role === 'admin';
    res.json({
      configured: sharedOk || !!mine,
      shared: sharedOk ? process.env.GMAIL_USER : null,
      is_admin: req.user.role === 'admin',
      mine: mine || null,
      account: mine?.email || (sharedOk ? process.env.GMAIL_USER : null),
      last_sync: s.gmail_last_sync || null,
      stats: Object.fromEntries(stats.map((r) => [r.result, r.n])),
    });
  }));
  /** Đồng bộ hóa đơn từ Gmail */
  router.post('/gmail/sync', canEdit, ah(async (req, res) => {
    const { since, until, max, force } = validate(z.object({
      since: dateStr,
      until: optDate,
      max: z.coerce.number().int().min(1).max(2000).optional().default(500),
      force: z.boolean().optional().default(false),
      mailbox: z.enum(['mine', 'shared']).optional(), // mặc định: Gmail của tôi nếu đã kết nối
    }), req.body);
    if (until && until < since) throw httpError(400, '"Đến ngày" phải sau "Từ ngày"');
    const mine = await require('../../lib/userMail').mailAccount(req.user.id);
    const isAdm = req.user.role === 'admin';
    const box = req.body.mailbox || (mine || !isAdm ? 'mine' : 'shared');
    if (box === 'shared' && !isAdm) throw httpError(403, 'Hộp thư chung chỉ dành cho quản trị. Bạn hãy kết nối email của chính mình ở Tài khoản của tôi → Kết nối email nhận hóa đơn');
    if (box === 'mine' && !mine) throw httpError(400, 'Bạn chưa kết nối email – vào Tài khoản của tôi → Kết nối email nhận hóa đơn (Gmail hoặc mail công ty)');
    req.setTimeout(15 * 60 * 1000);
    const r = await syncGmail({ since, until, max, force, userId: req.user.id, defaultDueDays: await dueDays(), account: box === 'mine' ? mine : null });
    await logPayable(null, { kind: 'sync', title: `${who(req)} đồng bộ email ${r.mailbox} ${since.split('-').reverse().join('/')}${until ? ` → ${until.split('-').reverse().join('/')}` : ''}: ${r.created.length} hóa đơn mới, ${r.duplicate.length} trùng${r.new_suppliers.length ? `, ${r.new_suppliers.length} NCC mới` : ''}${r.errors.length ? `, ${r.errors.length} lỗi` : ''}`,
      amount: r.total_amount, source: 'gmail', user_id: req.user.id, detail: { scanned: r.scanned, processed: r.processed, created: r.created.map((x) => x.message), new_suppliers: r.new_suppliers, errors: r.errors.map((x) => x.message), no_xml: r.no_xml.length } });
    await alertNew(req, r, 'Đồng bộ email');
    res.json(r);
  }));
  /** Lấy lại file hóa đơn (PDF + XML) từ email gốc cho các khoản đã đồng bộ nhưng chưa có file */
  router.post('/gmail/refetch-files', canEdit, ah(async (req, res) => {
    const { ids } = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(2000) }), req.body);
    const mine = await require('../../lib/userMail').mailAccount(req.user.id);
    const isAdm = req.user.role === 'admin';
    if (!mine && !(isAdm && isConfigured())) throw httpError(400, 'Bạn chưa kết nối email – vào Tài khoản của tôi → Kết nối email nhận hóa đơn (Gmail hoặc mail công ty)');
    // chỉ các khoản người dùng được xem
    const params = [];
    const sc = scope(req.user, params);
    params.push(ids);
    const ok = (await query(`SELECT p.id FROM payables p WHERE ${sc} AND p.id = ANY($${params.length})`, params)).rows.map((r) => r.id);
    req.setTimeout(10 * 60 * 1000);
    const run = (account) => refetchFiles({ ids: ok, userId: req.user.id, account });
    let r = await run(mine || null);
    // không thấy trong Gmail của mình -> thử hộp thư chung (quản trị)
    if (isAdm && mine && isConfigured() && r.not_found) { const r2 = await run(null); r = { ...r, fetched: r.fetched + r2.fetched, files: r.files + r2.files, not_found: r2.not_found, mailbox: `${r.mailbox}, ${r2.mailbox}` }; }
    res.json(r);
  }));
  /** Dữ liệu để xem hóa đơn: ưu tiên đọc file XML, nếu không có thì dựng từ dữ liệu đã lưu */
  router.get('/:id(\\d+)/invoice-view', ah(async (req, res) => {
    const p = await loadPayable(req.user, req.params.id);
    const x = (await query(`SELECT data FROM payable_attachments WHERE payable_id = $1 AND mime LIKE '%xml' ORDER BY id LIMIT 1`, [p.id])).rows[0];
    let inv = null;
    if (x) { try { inv = require('../../lib/einvoice').parseInvoiceXml(x.data); } catch { inv = null; } }
    const { rows: [sc] } = await query(`SELECT s.name, s.tax_code, s.address, s.bank_account, s.bank_name, c.name AS cname, c.tax_code AS ctax, c.address AS caddr
        FROM payables p JOIN suppliers s ON s.id = p.supplier_id JOIN companies c ON c.id = p.company_id WHERE p.id = $1`, [p.id]);
    res.json(inv ? { from: 'xml', ...inv } : {
      from: 'data', series: p.invoice_series, number: p.invoice_no || p.doc_no, date: p.invoice_date, currency: 'VND',
      seller: { name: sc.name, tax_code: sc.tax_code, address: sc.address, bank_account: sc.bank_account, bank_name: sc.bank_name },
      buyer: { name: sc.cname, tax_code: sc.ctax, address: sc.caddr },
      items: p.items || [], vat: p.vat_amount, total: p.amount, subtotal: p.vat_amount != null ? p.amount - p.vat_amount : null, lookup_code: p.lookup_code,
    });
  }));
};
