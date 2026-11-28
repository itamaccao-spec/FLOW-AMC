/**
 * Đọc hóa đơn điện tử XML (chuẩn Thông tư 78/2021, NĐ 123/2020) và nhập thành công nợ phải trả.
 * Dùng được cho mọi nhà cung cấp dịch vụ HĐĐT: Viettel, VNPT, MISA, EasyInvoice/Softdreams, BKAV, Fast, ...
 */
const { XMLParser } = require('fast-xml-parser');
const AdmZip = require('adm-zip');

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false, // giữ nguyên chuỗi (MST có số 0 đầu, số hóa đơn 0000123)
  trimValues: true,
  isArray: (name) => ['HHDVu', 'TTin', 'LTSuat'].includes(name),
});

const str = (v) => (v === undefined || v === null || typeof v === 'object' ? '' : String(v).trim());
const num = (v) => {
  const s = str(v).replace(/,/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

/** Tìm node <HDon> ở bất kỳ độ sâu nào (một số nhà cung cấp bọc trong TDiep/DLieu) */
function findHDon(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (node.HDon && typeof node.HDon === 'object') return Array.isArray(node.HDon) ? node.HDon[0] : node.HDon;
  for (const v of Object.values(node)) {
    const r = findHDon(Array.isArray(v) ? v[0] : v, depth + 1);
    if (r) return r;
  }
  return null;
}

/** Chuyển danh sách TTKhac/TTin thành object { tên trường: giá trị } */
function ttKhac(node) {
  const list = node?.TTKhac?.TTin || [];
  const o = {};
  for (const t of list) if (t && t.TTruong) o[str(t.TTruong)] = str(t.DLieu);
  return o;
}

/**
 * Phân tích nội dung XML -> thông tin hóa đơn, hoặc ném lỗi nếu không phải HĐĐT.
 */
function parseInvoiceXml(xml) {
  let text = Buffer.isBuffer(xml) ? xml.toString('utf8') : String(xml);
  text = text.replace(/^﻿/, '');
  const doc = parser.parse(text);
  const hd = findHDon(doc);
  const dl = hd?.DLHDon;
  if (!dl?.TTChung || !dl?.NDHDon) throw new Error('Không phải file hóa đơn điện tử (thiếu HDon/DLHDon)');

  const tc = dl.TTChung;
  const nd = dl.NDHDon;
  const ban = nd.NBan || {};
  const mua = nd.NMua || {};
  const tt = nd.TToan || {};
  const extraTC = ttKhac(tc);

  const rate = num(tc.TGia) || 1;
  const currency = str(tc.DVTTe) || 'VND';
  const items = (nd.DSHHDVu?.HHDVu || []).map((h) => ({
    name: str(h.THHDVu),
    unit: str(h.DVTinh),
    qty: num(h.SLuong),
    price: num(h.DGia),
    amount: num(h.ThTien),
    vat_rate: str(h.TSuat),
    kind: str(h.TChat), // 1 hàng hóa, 2 khuyến mại, 3 chiết khấu, 4 ghi chú
  })).filter((i) => i.name);

  let total = num(tt.TgTTTBSo);
  if (!total) total = num(tt.TgTCThue) + num(tt.TgTThue);

  // Trạng thái thanh toán (một số nhà cung cấp như Viettel ghi trong TTKhac)
  const payKey = Object.keys(extraTC).find((k) => /thanh\s*to[aá]n/i.test(k) && /tr[aạ]ng\s*th[aá]i/i.test(k));
  const paidOnInvoice = payKey ? /đã\s*thanh\s*toán/i.test(extraTC[payKey]) : false;

  const lookup = extraTC.Fkey || extraTC['Mã số bí mật'] || extraTC['Mã tra cứu'] || str(hd.MCCQT) || null;

  return {
    type: str(tc.THDon),
    form: str(tc.KHMSHDon),
    series: `${str(tc.KHMSHDon)}${str(tc.KHHDon)}`,
    number: str(tc.SHDon),
    date: str(tc.NLap).slice(0, 10),
    currency,
    rate,
    is_related: !!tc.TTHDLQuan, // hóa đơn thay thế / điều chỉnh
    related_note: tc.TTHDLQuan ? `Liên quan HĐ ${str(tc.TTHDLQuan.KHMSHDCLQuan)}${str(tc.TTHDLQuan.KHHDCLQuan)}-${str(tc.TTHDLQuan.SHDCLQuan)}` : null,
    seller: {
      name: str(ban.Ten), tax_code: str(ban.MST), address: str(ban.DChi), phone: str(ban.SDThoai),
      email: str(ban.DCTDTu), bank_account: str(ban.STKNHang), bank_name: str(ban.TNHang).replace(/^[-\s]+/, ''),
    },
    buyer: { name: str(mua.Ten), tax_code: str(mua.MST), address: str(mua.DChi) },
    items,
    subtotal: Math.round(num(tt.TgTCThue) * rate),
    vat: Math.round(num(tt.TgTThue) * rate),
    total: Math.round(total * rate),
    paid_on_invoice: paidOnInvoice,
    lookup_code: lookup ? lookup.slice(0, 255) : null,
  };
}

/** Lấy các file XML từ 1 file (xml hoặc zip) */
function extractXmlFiles(name, buffer) {
  const lower = (name || '').toLowerCase();
  if (lower.endsWith('.zip')) {
    try {
      return new AdmZip(buffer).getEntries()
        .filter((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.xml'))
        .map((e) => ({ name: e.entryName, content: e.getData() }));
    } catch {
      return [];
    }
  }
  if (lower.endsWith('.xml')) return [{ name, content: buffer }];
  return [];
}

/** Rút gọn nội dung hóa đơn thành mô tả công nợ */
function describe(inv) {
  const goods = inv.items.filter((i) => i.kind !== '4');
  if (!goods.length) return inv.type || 'Hóa đơn';
  const first = goods[0].name.length > 180 ? goods[0].name.slice(0, 180) + '…' : goods[0].name;
  return goods.length > 1 ? `${first} (+${goods.length - 1} mặt hàng khác)` : first;
}

/** Chuẩn hóa tên công ty để so khớp: bỏ dấu, viết thường, bỏ loại hình doanh nghiệp */
function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/cong ty (co phan|cp|tnhh( mot thanh vien| mtv)?)|ctcp|cty|tnhh/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const addDaysStr = (s, n) => {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Nhập 1 hóa đơn đã phân tích thành khoản công nợ.
 * @returns {{status:'created'|'duplicate'|'skipped', message, payable_id?, created_company?, created_supplier?}}
 */
async function importInvoice(client, inv, { userId, source = 'xml', sourceRef = null, defaultDueDays = 30, createCompany = true }) {
  const label = `${inv.series}-${inv.number} (${inv.seller.name || inv.seller.tax_code})`;
  if (!inv.seller.tax_code) return { status: 'skipped', message: `${label}: thiếu MST người bán` };
  if (!inv.number) return { status: 'skipped', message: `${label}: thiếu số hóa đơn (có thể là hóa đơn nháp)` };
  if (inv.total <= 0) return { status: 'skipped', message: `${label}: tổng tiền ≤ 0 (hóa đơn điều chỉnh giảm) – cần xử lý thủ công` };
  const start = (await client.query(`SELECT value FROM settings WHERE key = 'payable_start_date'`)).rows[0]?.value;
  if (start && inv.date && inv.date < start) {
    return { status: 'skipped', message: `${label}: hóa đơn ngày ${inv.date.split('-').reverse().join('/')} – trước ngày bắt đầu tính công nợ ${start.split('-').reverse().join('/')}` };
  }

  // --- Công ty mua hàng (theo MST) ---
  let createdCompany = null;
  let company = inv.buyer.tax_code
    ? (await client.query('SELECT id, name FROM companies WHERE tax_code = $1', [inv.buyer.tax_code])).rows[0]
    : null;
  if (!company && inv.buyer.name) {
    // Chưa có MST trong danh mục -> thử khớp theo tên, nếu khớp thì lưu luôn MST
    const key = normName(inv.buyer.name);
    const all = (await client.query('SELECT id, name, tax_code FROM companies')).rows;
    const byName = all.find((c) => normName(c.name) === key && !c.tax_code);
    if (byName) {
      if (inv.buyer.tax_code) await client.query('UPDATE companies SET tax_code = $1 WHERE id = $2', [inv.buyer.tax_code, byName.id]);
      company = byName;
    }
  }
  if (!company) {
    if (!inv.buyer.tax_code || !createCompany) {
      return { status: 'skipped', message: `${label}: không xác định được công ty mua (MST người mua: ${inv.buyer.tax_code || 'trống'})` };
    }
    const code = `MST${inv.buyer.tax_code}`.slice(0, 20);
    company = (await client.query(
      `INSERT INTO companies(code, name, tax_code, address, sort_order) VALUES ($1,$2,$3,$4,99)
       ON CONFLICT (code) DO UPDATE SET tax_code = EXCLUDED.tax_code RETURNING id, name`,
      [code, inv.buyer.name || inv.buyer.tax_code, inv.buyer.tax_code, inv.buyer.address || null]
    )).rows[0];
    createdCompany = company.name;
  }

  // --- Nhà cung cấp (theo MST) ---
  let createdSupplier = null;
  let supplier = (await client.query('SELECT id, payment_terms_days FROM suppliers WHERE tax_code = $1 AND owner_id IS NOT DISTINCT FROM $2', [inv.seller.tax_code, userId || null])).rows[0]; // NCC riêng từng người
  if (!supplier) {
    supplier = (await client.query(
      `INSERT INTO suppliers(owner_id, created_by, code, name, tax_code, address, phone, email, bank_account, bank_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, payment_terms_days`,
      [userId || null, userId || null, await require('./supplierCode').uniqueSupplierCode(client.query.bind(client), inv.seller.name || inv.seller.tax_code, null, userId || null), inv.seller.name || inv.seller.tax_code, inv.seller.tax_code, inv.seller.address || null,
       inv.seller.phone || null, inv.seller.email || null, inv.seller.bank_account || null, inv.seller.bank_name || null]
    )).rows[0];
    createdSupplier = inv.seller.name;
    await require('./payableLog').logPayable(client.query.bind(client), { kind: 'supplier_new', title: `NCC mới từ hóa đơn: ${inv.seller.name} (MST ${inv.seller.tax_code})`, source, supplier_id: supplier.id, user_id: userId,
      detail: { tax_code: inv.seller.tax_code, bank_account: inv.seller.bank_account || null, bank_name: inv.seller.bank_name || null, invoice: label } });
  } else if (inv.seller.bank_account) {
    // NCC đã có: giữ thông tin đã lưu, chỉ bổ sung STK nếu còn trống
    await client.query(`UPDATE suppliers SET bank_account = COALESCE(NULLIF(bank_account,''), $1), bank_name = COALESCE(NULLIF(bank_name,''), $2) WHERE id = $3`,
      [inv.seller.bank_account.replace(/\s+/g, ''), inv.seller.bank_name || null, supplier.id]);
  }

  // --- Trùng hóa đơn? ---
  const dup = (await client.query(
    'SELECT id FROM payables WHERE supplier_id=$1 AND invoice_series=$2 AND invoice_no=$3 AND owner_id IS NOT DISTINCT FROM $4', // trùng trong công nợ của chính người này
    [supplier.id, inv.series, inv.number, userId || null]
  )).rows[0];
  if (dup) return { status: 'duplicate', message: `${label}: đã có trong hệ thống`, payable_id: dup.id };

  const days = supplier.payment_terms_days ?? defaultDueDays;
  const dueDate = inv.date ? addDaysStr(inv.date, days) : null;
  const notes = [
    inv.currency !== 'VND' ? `Nguyên tệ ${inv.currency}, tỷ giá ${inv.rate}` : null,
    inv.related_note,
  ].filter(Boolean).join('. ') || null;

  const { rows } = await client.query(
    `INSERT INTO payables(company_id, supplier_id, doc_no, description, invoice_date, due_date, amount, vat_amount,
                          invoice_series, invoice_no, lookup_code, source, source_ref, items, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [company.id, supplier.id, `${inv.series}-${inv.number}`, describe(inv), inv.date || null, dueDate, inv.total, inv.vat,
     inv.series, inv.number, inv.lookup_code, source, sourceRef, JSON.stringify(inv.items.slice(0, 200)), notes, userId]
  );
  const id = rows[0].id;
  if (inv.paid_on_invoice) {
    await client.query(
      `INSERT INTO payable_payments(payable_id, pay_date, amount, method, note, created_by)
       VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, 'other', 'Hóa đơn ghi trạng thái "Đã thanh toán"', $4)`,
      [id, inv.date || null, inv.total, userId]
    );
    await client.query(`UPDATE payables SET paid_amount = amount, status = 'paid' WHERE id = $1`, [id]);
  }
  await require('./payableLog').logPayable(client.query.bind(client), { kind: 'invoice_new', title: `Hóa đơn mới ${label}${inv.paid_on_invoice ? ' – đã thanh toán' : ''}`, amount: inv.total, source,
    payable_id: id, supplier_id: supplier.id, company_id: company.id, user_id: userId, detail: { invoice_no: inv.number, series: inv.series, date: inv.date, buyer: company.name, ref: sourceRef } });
  return {
    status: 'created',
    message: `${label}: ${inv.total.toLocaleString('vi-VN')} đ${inv.paid_on_invoice ? ' – đã thanh toán' : ''}`,
    payable_id: id,
    created_company: createdCompany,
    created_supplier: createdSupplier,
  };
}

module.exports = { parseInvoiceXml, extractXmlFiles, importInvoice, normName };
