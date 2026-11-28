/**
 * Đồng bộ hóa đơn điện tử từ Gmail qua IMAP (dùng Mật khẩu ứng dụng - App Password).
 * Cấu hình trong backend/.env:
 *   GMAIL_USER=it.amaccao@gmail.com
 *   GMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx
 */
const { ImapFlow } = require('imapflow');
const tls = require('tls');

/**
 * Bộ chứng chỉ gốc = mặc định của Node + kho chứng chỉ hệ điều hành (Windows).
 * Cần khi firewall (FortiGate SSL deep inspection) hoặc antivirus thay chứng chỉ của Google
 * bằng chứng chỉ riêng đã được cài vào Windows -> tránh lỗi "self-signed certificate in certificate chain".
 */
function caBundle() {
  try {
    if (typeof tls.getCACertificates !== 'function') return undefined; // Node < 22.15
    const set = new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')]);
    return [...set];
  } catch {
    return undefined;
  }
}
const { simpleParser } = require('mailparser');
const { query, tx } = require('../db');
const { parseInvoiceXml, extractXmlFiles, importInvoice } = require('./einvoice');
const { pdfText } = require('./textExtract');
const { parseInvoiceText } = require('./pdfInvoice');

/**
 * Lưu file hóa đơn (PDF + XML) làm chứng từ của khoản nợ; bỏ qua file đã có (trùng tên).
 * @returns số file đã lưu
 */
async function saveInvoiceFiles(payableId, { pdfs = [], xml = null }, userId) {
  const have = new Set((await query('SELECT lower(file_name) AS n FROM payable_attachments WHERE payable_id = $1', [payableId])).rows.map((r) => r.n));
  let n = 0;
  const put = async (name, mime, buf) => {
    if (!buf?.length || buf.length > 20 * 1024 * 1024 || have.has(name.toLowerCase())) return;
    await query('INSERT INTO payable_attachments(payable_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [payableId, name.slice(0, 255), mime, buf.length, buf, userId || null]);
    have.add(name.toLowerCase()); n++;
  };
  for (const a of pdfs) await put(a.filename || 'hoa-don.pdf', 'application/pdf', a.content);
  if (xml) await put(/\.xml$/i.test(xml.name || '') ? xml.name.split(/[\\/]/).pop() : 'hoa-don.xml', 'application/xml', Buffer.isBuffer(xml.content) ? xml.content : Buffer.from(String(xml.content)));
  return n;
}
const pdfAtts = (atts) => atts.filter((a) => /\.pdf$/i.test(a.filename || '') || a.contentType === 'application/pdf');

const isConfigured = () => !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
const sharedAccount = () => (isConfigured() ? { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } : null);

const running = new Set(); // hộp thư đang đồng bộ

function imapClient(acc) {
  if (acc.kind === 'imap') { // mail công ty (HostVN, SmarterMail, cPanel…): máy chủ / cổng do người dùng nhập
    return new ImapFlow({
      host: acc.host, port: acc.port || 993, secure: acc.secure !== false,
      auth: { user: acc.user, pass: String(acc.pass) },
      logger: false, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 5 * 60 * 1000,
      tls: { ca: caBundle(), servername: acc.host, rejectUnauthorized: !acc.insecure },
    });
  }
  return new ImapFlow({
    host: 'imap.gmail.com', port: 993, secure: true,
    auth: { user: acc.user, pass: String(acc.pass).replace(/\s+/g, '') },
    logger: false,
    tls: { ca: caBundle(), servername: 'imap.gmail.com' },
  });
}
function connectError(e, acc) {
  const msg = e.responseText || e.message || '';
  if (acc?.kind === 'imap') {
    const h = `${acc.host}:${acc.port || 993}`;
    const code = e.code || '';
    if (/ENOTFOUND|EAI_AGAIN/.test(code + msg)) return Object.assign(new Error(`Không tìm thấy máy chủ mail "${acc.host}". Kiểm tra lại tên máy chủ IMAP (xem trong cài đặt tài khoản Outlook hoặc hỏi nhà cung cấp hosting).`), { status: 400 });
    if (/ECONNREFUSED|ETIMEDOUT|ECONNRESET|timeout/i.test(code + msg)) return Object.assign(new Error(`Không kết nối được ${h} (${code || msg}). Kiểm tra cổng (993 SSL hoặc 143) và tường lửa / FortiGate có cho máy chủ ra cổng này không.`), { status: 400 });
    if (/certificate|self.signed|CERT_|UNABLE_TO|altname|Hostname/i.test(msg + code)) return Object.assign(new Error(`Chứng chỉ SSL của ${acc.host} không hợp lệ hoặc không khớp tên (${msg}). Dùng đúng tên máy chủ IMAP mà nhà cung cấp ghi trong cài đặt Outlook, hoặc tick "Chấp nhận chứng chỉ không khớp tên máy chủ".`), { status: 400 });
    if (/auth|credential|invalid|password|AUTHENTICATIONFAILED|LOGIN/i.test(msg)) return Object.assign(new Error(`Máy chủ ${acc.host} từ chối đăng nhập: sai địa chỉ email hoặc mật khẩu.`), { status: 400 });
    return Object.assign(new Error(`Không đăng nhập được ${h}: ${msg || code}`), { status: 400 });
  }
  if (/certificate|self.signed|CERT_|UNABLE_TO/i.test(msg + (e.code || ''))) {
    return Object.assign(new Error(`Kết nối SSL tới Gmail bị chặn/kiểm tra (${msg}). Firewall (FortiGate SSL inspection) hoặc phần mềm diệt virus đang thay chứng chỉ. Cách xử lý: chạy app bằng CHAY-APP.bat (Node ≥ 22.15 dùng --use-system-ca), hoặc loại trừ imap.gmail.com khỏi kiểm tra SSL.`), { status: 400 });
  }
  if (/auth|credential|invalid|password|AUTHENTICATIONFAILED/i.test(msg)) {
    return Object.assign(new Error('Gmail từ chối đăng nhập: sai địa chỉ hoặc Mật khẩu ứng dụng (16 ký tự), hoặc tài khoản chưa bật Xác minh 2 bước / IMAP.'), { status: 400 });
  }
  return Object.assign(new Error(`Không đăng nhập được Gmail: ${msg}. Kiểm tra Mật khẩu ứng dụng và đã bật IMAP.`), { status: 400 });
}
/** Thử đăng nhập IMAP – dùng khi người dùng kết nối Gmail */
async function testLogin(acc) {
  const client = imapClient(acc);
  try { await client.connect(); } catch (e) { throw connectError(e, acc); }
  let folders = [];
  try { folders = (await client.list()).map((b) => b.path); } catch { /* bỏ qua */ }
  await client.logout().catch(() => {});
  return { ok: true, folders };
}

/* ---------- Tìm thư trên máy chủ IMAP thường (không có cú pháp tìm kiếm của Gmail) ---------- */
const imapDay = (d, add = 0) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + add); return x; };
function decodeName(n) { try { return require('libmime').decodeWords(n); } catch { return n; } }
/** Tên + kiểu các tệp đính kèm trong bodyStructure */
function attParts(node, out = []) {
  if (!node) return out;
  const n = node.dispositionParameters?.filename || node.parameters?.name;
  if (n || /^application\//.test(node.type || '')) out.push({ name: n ? decodeName(n) : '', type: node.type || '' });
  (node.childNodes || []).forEach((c) => attParts(c, out));
  return out;
}
const isInvAtt = (a) => /\.(xml|zip|pdf)$/i.test(a.name) || /\/(pdf|xml|zip|x-zip[\w-]*)$/i.test(a.type);
/** Thư mục cần quét: thư mục người dùng chọn (khớp không phân biệt hoa thường), mặc định INBOX */
function pickFolders(boxes, wanted = ['INBOX']) {
  const out = [];
  for (const w of wanted) {
    const b = boxes.find((x) => x.path.toLowerCase() === w.toLowerCase() || (x.name || '').toLowerCase() === w.toLowerCase());
    if (b && !out.includes(b.path)) out.push(b.path);
  }
  return out.length ? out : ['INBOX'];
}
/** Thư mục quét của 1 tài khoản (Gmail: "Tất cả thư") */
async function scanFolders(client, acc) {
  const boxes = await client.list();
  return acc.kind === 'imap' ? pickFolders(boxes, acc.folders) : [boxes.find((b) => b.specialUse === '\\All')?.path || 'INBOX'];
}
/**
 * Tìm thư trong thư mục đang mở theo khoảng ngày rồi lọc bằng hàm keep({ envelope, atts }).
 * Dùng cho mail công ty (IMAP chuẩn) – Gmail dùng gmraw.
 */
async function stdFind(client, { since, until, keep }) {
  const q = { since: imapDay(since) };
  if (until) q.before = imapDay(until, 1);
  const uids = (await client.search(q, { uid: true })) || [];
  if (!uids.length) return [];
  const out = [];
  for await (const m of client.fetch(uids, { uid: true, envelope: true, bodyStructure: true }, { uid: true })) {
    if (keep({ envelope: m.envelope || {}, atts: attParts(m.bodyStructure) })) out.push(m.uid);
  }
  return out;
}
const INV_SUBJ = /h(o|ó|ò)a\s*đ(o|ơ)n|hoa\s*don|invoice/i;

/**
 * @param {object} o
 * @param {string} o.since  'YYYY-MM-DD' - chỉ lấy email từ ngày này
 * @param {number} o.max    số email tối đa xử lý mỗi lần
 * @param {number} o.userId người thực hiện
 * @param {number} o.defaultDueDays
 */
async function syncGmail({ since, until, max = 300, userId, defaultDueDays, force = false, account }) {
  const acc = account || sharedAccount();
  if (!acc) throw Object.assign(new Error('Chưa có hộp thư để đồng bộ: hãy kết nối email của bạn ở trang Tài khoản của tôi (hoặc quản trị cấu hình GMAIL_USER / GMAIL_APP_PASSWORD trong .env)'), { status: 400 });
  const box = acc.user.toLowerCase();
  if (running.has(box)) throw Object.assign(new Error(`Hộp thư ${acc.user} đang được đồng bộ, vui lòng đợi`), { status: 409 });
  running.add(box);

  const result = { scanned: 0, processed: 0, created: [], duplicate: [], skipped: [], errors: [], new_companies: [], new_suppliers: [], no_xml: [], total_amount: 0, mailbox: acc.user, personal: !!account };
  const client = imapClient(acc);

  try {
    try {
      await client.connect();
    } catch (e) {
      throw connectError(e, acc);
    }
    // Gmail: hộp "Tất cả thư" (tìm theo cờ \All); mail công ty: các thư mục người dùng chọn (mặc định INBOX)
    const isImap = acc.kind === 'imap';
    for (const folder of await scanFolders(client, acc)) {
    const lock = await client.getMailboxLock(folder);
    try {
      // Gmail: after:A before:B (B không tính) -> lấy cả ngày "đến ngày"
      const after = since.replace(/-/g, '/');
      const dayAfter = (d) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10).replace(/-/g, '/'); };
      const range = `after:${after}${until ? ` before:${dayAfter(until)}` : ''}`;
      const uids = isImap
        ? await stdFind(client, { since, until, keep: ({ atts }) => atts.some(isInvAtt) })
        : (await client.search({ gmraw: `has:attachment (filename:xml OR filename:zip OR filename:pdf) ${range}` }, { uid: true })) || [];
      result.scanned += uids.length;

      // Bỏ qua email đã xử lý thành công ở lần trước
      const envelopes = [];
      if (uids.length) {
        for await (const m of client.fetch(uids, { uid: true, envelope: true }, { uid: true })) {
          envelopes.push({ uid: m.uid, messageId: m.envelope?.messageId || `uid-${m.uid}`, subject: m.envelope?.subject || '' });
        }
      }
      // Bỏ qua email đã xử lý; nếu "xử lý lại" thì chỉ bỏ email đã tạo khoản nợ còn tồn tại
      const done = new Set((await query(
        force
          ? `SELECT l.message_id FROM gmail_sync_log l JOIN payables p ON p.id = l.payable_id WHERE l.message_id = ANY($1) AND l.user_id IS NOT DISTINCT FROM $2`
          : `SELECT message_id FROM gmail_sync_log WHERE message_id = ANY($1) AND result <> 'error' AND user_id IS NOT DISTINCT FROM $2`,
        [envelopes.map((e) => e.messageId), userId || null]
      )).rows.map((r) => r.message_id));
      const todo = envelopes.filter((e) => !done.has(e.messageId)).slice(-max); // ưu tiên email mới nhất

      for (const env of todo) {
        let logResult = 'skipped';
        let logDetail = 'Không có file XML hóa đơn hợp lệ';
        let payableId = null;
        try {
          const msg = await client.fetchOne(env.uid, { source: true }, { uid: true });
          const mail = await simpleParser(msg.source);
          const atts = mail.attachments || [];
          const files = atts.flatMap((a) => { try { return extractXmlFiles(a.filename || '', a.content); } catch { return []; } });
          // Không có XML: thử đọc hóa đơn PDF đính kèm
          const pdfs = files.length ? [] : atts.filter((a) => /\.pdf$/i.test(a.filename || '') || a.contentType === 'application/pdf');
          const items = [...files.map((f) => ({ kind: 'xml', f })), ...pdfs.map((a) => ({ kind: 'pdf', a }))];
          for (const it of items) {
            let inv;
            try {
              if (it.kind === 'xml') inv = parseInvoiceXml(it.f.content);
              else {
                const text = await pdfText(it.a.content);
                inv = parseInvoiceText(text);
                if (!inv.seller.tax_code || !inv.total || !inv.number) continue; // PDF không phải hóa đơn
              }
            } catch {
              continue; // không phải hóa đơn (vd file thông báo, chữ ký)
            }
            const r = await tx((c) => importInvoice(c, inv, {
              userId, source: 'gmail', sourceRef: env.messageId, defaultDueDays,
            }));
            const row = { ...r, subject: env.subject, date: mail.date };
            // lưu file hóa đơn (PDF + XML) làm chứng từ; khoản trùng mà còn thiếu file thì bổ sung
            if (r.payable_id && ['created', 'duplicate'].includes(r.status)) {
              await saveInvoiceFiles(r.payable_id, { pdfs: it.kind === 'pdf' ? [it.a] : pdfAtts(atts), xml: it.kind === 'xml' ? it.f : null }, userId).catch(() => {});
            }
            if (r.status === 'created') {
              result.created.push(row);
              result.total_amount += inv.total;
            } else if (r.status === 'duplicate') result.duplicate.push(row);
            else result.skipped.push(row);
            if (r.created_company) result.new_companies.push(r.created_company);
            if (r.created_supplier) result.new_suppliers.push(r.created_supplier);
            logResult = r.status;
            logDetail = r.message;
            payableId = r.payable_id || null;
          }
          if (!items.length || logResult === 'skipped') {
            if (logDetail === 'Không có file XML hóa đơn hợp lệ') result.skipped.push({ status: 'skipped', message: `${env.subject}: ${logDetail}` });
          }
        } catch (e) {
          logResult = 'error';
          logDetail = e.message;
          result.errors.push({ status: 'error', message: `${env.subject}: ${e.message}` });
        }
        result.processed++;
        await query(
          `INSERT INTO gmail_sync_log(message_id, subject, result, detail, payable_id, mailbox, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (message_id, (COALESCE(user_id, 0))) DO UPDATE SET result=EXCLUDED.result, detail=EXCLUDED.detail,
             payable_id=EXCLUDED.payable_id, mailbox=EXCLUDED.mailbox, user_id=EXCLUDED.user_id, processed_at=NOW()`,
          [env.messageId.slice(0, 500), env.subject.slice(0, 1000), logResult, logDetail, payableId, box.slice(0, 255), userId || null]
        );
      }

      // Email báo hóa đơn nhưng KHÔNG kèm XML (chỉ có link tra cứu) -> cần tải XML thủ công
      const noXml = isImap
        ? await stdFind(client, { since, until, keep: ({ envelope, atts }) => INV_SUBJ.test(String(envelope.subject || '').normalize('NFC')) && !atts.some(isInvAtt) }).catch(() => [])
        : (await client.search({ gmraw: `subject:("hóa đơn" OR "hóa đơn" OR invoice) -filename:xml -filename:zip -filename:pdf ${range}` }, { uid: true })) || [];
      if (noXml.length) {
        for await (const m of client.fetch(noXml.slice(-100), { uid: true, envelope: true }, { uid: true })) {
          result.no_xml.push({ subject: m.envelope?.subject, from: m.envelope?.from?.[0]?.address, date: m.envelope?.date });
        }
        result.no_xml.reverse();
      }
    } finally {
      lock.release();
    }
    }
    if (account) await query('UPDATE user_mail_accounts SET last_sync_at = NOW(), last_error = NULL WHERE user_id = $1', [userId]);
    else await query(
      `INSERT INTO settings(key, value) VALUES ('gmail_last_sync', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [new Date().toISOString()]
    );
  } catch (e) {
    if (account) await query('UPDATE user_mail_accounts SET last_error = $1 WHERE user_id = $2', [String(e.message).slice(0, 1000), userId]).catch(() => {});
    throw e;
  } finally {
    running.delete(box);
    await client.logout().catch(() => {});
  }
  result.new_companies = [...new Set(result.new_companies)];
  result.new_suppliers = [...new Set(result.new_suppliers)];
  return result;
}

/**
 * Lấy lại file hóa đơn cho các khoản nợ đã đồng bộ từ Gmail nhưng chưa có file:
 * tìm đúng email gốc theo Message-ID (rfc822msgid) rồi lưu PDF + XML.
 */
async function refetchFiles({ ids, userId, account, limit = 300 }) {
  const acc = account || sharedAccount();
  if (!acc) throw Object.assign(new Error('Chưa có hộp thư Gmail để lấy file – hãy kết nối Gmail ở Tài khoản của tôi'), { status: 400 });
  const box = acc.user.toLowerCase();
  if (running.has(box)) throw Object.assign(new Error(`Hộp thư ${acc.user} đang được đồng bộ, vui lòng đợi`), { status: 409 });
  const { rows } = await query(
    `SELECT p.id, p.source_ref FROM payables p
      WHERE p.source_ref IS NOT NULL AND p.source IN ('gmail','gmail_pdf') AND p.id = ANY($1)
        AND NOT EXISTS (SELECT 1 FROM payable_attachments a WHERE a.payable_id = p.id AND (a.mime = 'application/pdf' OR a.mime LIKE '%xml'))
      ORDER BY p.id DESC LIMIT $2`, [ids, limit]);
  const result = { mailbox: acc.user, checked: rows.length, fetched: 0, files: 0, not_found: 0, errors: [] };
  if (!rows.length) return result;
  running.add(box);
  const client = imapClient(acc);
  try {
    try { await client.connect(); } catch (e) { throw connectError(e, acc); }
    const folders = await scanFolders(client, acc);
    const found = new Set();
    for (const folder of folders) {
    const lock = await client.getMailboxLock(folder);
    try {
      for (const p of rows) {
        if (found.has(p.id)) continue;
        try {
          const mid = p.source_ref.replace(/^<|>$/g, '');
          const uids = (acc.kind === 'imap'
            ? await client.search({ header: { 'message-id': mid } }, { uid: true })
            : await client.search({ gmraw: `rfc822msgid:${mid}` }, { uid: true })) || [];
          if (!uids.length) continue;
          found.add(p.id);
          const msg = await client.fetchOne(uids[0], { source: true }, { uid: true });
          const mail = await simpleParser(msg.source);
          const atts = mail.attachments || [];
          const xmls = atts.flatMap((a) => { try { return extractXmlFiles(a.filename || '', a.content); } catch { return []; } });
          // chọn đúng XML của hóa đơn này (email có thể kèm nhiều hóa đơn)
          const { rows: [pp] } = await query('SELECT invoice_no, invoice_series FROM payables WHERE id = $1', [p.id]);
          const xml = xmls.find((f) => { try { const v = parseInvoiceXml(f.content); return v.number === pp.invoice_no && (!pp.invoice_series || v.series === pp.invoice_series); } catch { return false; } }) || (xmls.length === 1 ? xmls[0] : null);
          const n = await saveInvoiceFiles(p.id, { pdfs: pdfAtts(atts), xml }, userId);
          result.fetched++; result.files += n;
        } catch (e) { result.errors.push(e.message); }
      }
    } finally { lock.release(); }
    }
    result.not_found = rows.length - found.size;
  } finally {
    running.delete(box);
    await client.logout().catch(() => {});
  }
  return result;
}

module.exports = { scanFolders, stdFind, INV_SUBJ, syncGmail, isConfigured, testLogin, refetchFiles, saveInvoiceFiles, imapClient, connectError, sharedAccount, running };
