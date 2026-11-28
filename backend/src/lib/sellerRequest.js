/**
 * Đọc "Phiếu đề nghị thanh toán" do BÊN BÁN gửi (file Excel), lấy:
 *  bên mua (kính gửi, MST), số hóa đơn + ngày, số tiền, người thụ hưởng, số tài khoản, ngân hàng, nội dung.
 */
const ExcelJS = require('exceljs');
const { norm, cellText } = require('./dnttTemplate');
const { wordsToNumber } = require('./pdfInvoice');
const { extractFromText, parseMoney } = require('./textExtract');

/** Tính công thức đơn giản khi file chưa lưu sẵn kết quả (=SUM(A1:B3), =F10*G10, =F12+F13-F14, =ROUND(..,0)) */
function evalFormula(ws, formula, depth = 0) {
  if (depth > 8) return null;
  const ref = (a) => {
    const v = ws.getCell(a.replace(/\$/g, '')).value;
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && 'formula' in v) return typeof v.result === 'number' ? v.result : evalFormula(ws, v.formula || v.sharedFormula || '', depth + 1) || 0;
    if (typeof v === 'string') return parseMoney(v) || 0;
    return 0;
  };
  const range = (a, b) => {
    const ca = ws.getCell(a.replace(/\$/g, '')); const cb = ws.getCell(b.replace(/\$/g, ''));
    let sum = 0;
    for (let r = Math.min(ca.row, cb.row); r <= Math.max(ca.row, cb.row); r++) for (let c = Math.min(ca.col, cb.col); c <= Math.max(ca.col, cb.col); c++) sum += ref(ws.getCell(r, c).address);
    return sum;
  };
  try {
    let e = String(formula).replace(/^=/, '').toUpperCase();
    e = e.replace(/SUM\(([^()]*)\)/g, (_, args) => `(${args.split(/[,;]/).map((x) => (x.includes(':') ? range(...x.split(':')) : x)).join('+')})`);
    e = e.replace(/ROUND(?:UP|DOWN)?\(([^,;()]*)[,;][^()]*\)/g, '($1)');
    e = e.replace(/\$?[A-Z]{1,3}\$?\d+/g, (a) => String(ref(a)));
    if (!/^[\d\s+\-*/().%]+$/.test(e)) return null;
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict";return (${e.replace(/%/g, '/100')})`)();
    return Number.isFinite(v) ? Math.round(v) : null;
  } catch { return null; }
}

function grid(ws) {
  const rows = [];
  const maxR = Math.min(ws.rowCount || 200, 200);
  const maxC = Math.min(ws.columnCount || 30, 30);
  for (let r = 1; r <= maxR; r++) {
    for (let c = 1; c <= maxC; c++) {
      const cell = ws.getCell(r, c);
      if (cell.isMerged && cell.master !== cell) continue;
      let v = cell.value;
      if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) {
        v = v.result !== undefined && v.result !== null && typeof v.result !== 'object' ? v.result : evalFormula(ws, v.formula || cell.formula || '');
      } else if (v && typeof v === 'object' && 'result' in v) v = v.result;
      const t = (typeof v === 'number' ? String(v) : v == null ? '' : cellText(cell)).trim();
      if (!t || t.startsWith('=')) continue;
      // số tiền gõ dạng chữ: "12.500.000", "12,500,000 đ", "12.500.000 VNĐ"
      let num = typeof v === 'number' ? v : null;
      if (num === null && /^[\s\d.,]+(đ|d|vnđ|vnd|đồng|dong)?\.?$/i.test(t) && /\d{1,3}([.,]\d{3})+|\d{4,}/.test(t)) num = parseMoney(t);
      rows.push({ r, c, t, n: norm(t), num });
    }
  }
  return rows;
}

/** Giá trị của một nhãn: phần sau dấu ':' trong cùng ô, hoặc ô kế bên phải cùng hàng */
function valueOf(cells, re, { after } = {}) {
  for (const x of cells) {
    if (after && x.r < after) continue;
    if (!re.test(x.n)) continue;
    const i = x.t.indexOf(':');
    const rest = i >= 0 ? x.t.slice(i + 1).trim() : '';
    if (rest.replace(/[.…\s]/g, '')) return { value: rest, row: x.r };
    const right = cells.filter((y) => y.r === x.r && y.c > x.c).sort((a, b) => a.c - b.c)[0];
    if (right) return { value: right.t, row: x.r, num: right.num };
  }
  return null;
}

const parseDate = (s) => {
  const m = /(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/.exec(s || '');
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const fixTax = (s) => {
  const d = String(s || '').replace(/[^\d-]/g, '');
  return /^\d{9}$/.test(d) ? `0${d}` : d; // Excel hay làm mất số 0 đầu của MST
};

async function parseSellerRequest(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  // chọn sheet có chữ "đề nghị"/"thanh toán" nhiều nhất trong các sheet đang hiện
  const sheets = wb.worksheets.filter((w) => w.state === 'visible' && w.rowCount > 3);
  let ws = sheets[0] || wb.worksheets[0];
  let cells = grid(ws);
  if (sheets.length > 1) {
    let best = -1;
    for (const w of sheets) {
      const g = grid(w);
      const score = g.filter((x) => /de nghi|thanh toan|so tien|tai khoan/.test(x.n)).length;
      if (score > best) { best = score; ws = w; cells = g; }
    }
  }
  const all = cells.map((x) => x.t).join('\n');

  const buyer = valueOf(cells, /^kinh gui/);
  const tax = valueOf(cells, /^ma so thue/);
  const ben = valueOf(cells, /nguoi thu huong|don vi thu huong|ten tai khoan|chu tai khoan/);
  const addr = ben ? valueOf(cells, /^dia chi/, { after: ben.row }) : null;
  const acc = valueOf(cells, /so tai khoan|^stk/);
  const bank = valueOf(cells, /^tai (nh|ngan hang)|^ngan hang/);

  // Số hóa đơn & ngày
  const invLine = cells.find((x) => /hoa don/.test(x.n) && /\d/.test(x.t));
  let invoiceNo = null;
  let invoiceDate = null;
  if (invLine) {
    const m = /s[ốo]\s*(?:h[oó][aá]\s*[đd][ơo]n)?\s*[:\s]*\s*(?:s[ốo]\s*[:\s]*)?(\d{1,10})/i.exec(invLine.t.replace(/hóa đơn|hóa đơn|hoa don/gi, ' $& '));
    invoiceNo = m ? m[1] : (/(\d{3,10})/.exec(invLine.t) || [])[1] || null;
    invoiceDate = parseDate(invLine.t.replace(/\s+/g, ''));
  }

  // Số tiền: ưu tiên nhãn "tổng cộng / tổng tiền thanh toán / số tiền đề nghị"; trong cùng ô (sau dấu :) hoặc ô số cùng hàng / ngay dưới
  let amount = null;
  const LABELS = [/tong (cong )?tien thanh toan|tong thanh toan|tong so tien thanh toan/, /so tien (de nghi|can|thanh toan|con phai|phai)/, /tong cong|tong tien|cong tien|tong gia tri/, /so tien(?! bang chu)/, /thanh tien|gia tri thanh toan/];
  for (const re of LABELS) {
    for (const lab of cells.filter((x) => re.test(x.n) && !/bang chu/.test(x.n))) {
      const mm = re.exec(lab.n);
      const after = mm ? lab.n.slice(mm.index + mm[0].length) : '';
      const inCell = /\d/.test(after) ? parseMoney(after.replace(/^[^\d:]*:?/, '')) : null; // chỉ lấy số đứng SAU nhãn
      if (inCell && inCell >= 1000) { amount = inCell; break; }
      const near = cells.filter((x) => x.num && x.num >= 1000 && ((x.r === lab.r && x.c > lab.c) || (x.r > lab.r && x.r <= lab.r + 2 && Math.abs(x.c - lab.c) <= 6)))
        .sort((a, b) => a.r - b.r || b.c - a.c)[0];
      if (near) { amount = near.num; break; }
    }
    if (amount) break;
  }
  // Số tiền bằng chữ
  const words = cells.find((x) => /bang chu/.test(x.n));
  const wordsVal = words ? wordsToNumber((words.t.includes(':') ? words.t.slice(words.t.indexOf(':') + 1) : '') || (cells.find((y) => y.r === words.r && y.c > words.c)?.t || '')) : null;
  if (!amount && wordsVal >= 1000) amount = wordsVal;
  if (!amount) {
    const nums = cells.filter((x) => x.num && x.num >= 1000 && !/^\d{9,13}$/.test(String(x.num))).map((x) => x.num); // bỏ STK/MST
    if (nums.length) amount = Math.max(...nums);
  }

  // Người bán: người thụ hưởng, hoặc câu mở đầu "Công ty ... xin cảm ơn"
  let seller = ben?.value || null;
  if (!seller) {
    const intro = /((c[ôo]ng ty|cty)[^,.\n]{5,120}?)\s+xin/i.exec(all);
    if (intro) seller = intro[1].trim();
  }
  const content = valueOf(cells, /^noi dung/)?.value || null;

  // bổ sung từ toàn bộ chữ trong file (khi nhãn không đúng mẫu)
  const ex = extractFromText(all);
  return {
    amount_in_words: wordsVal || null,
    buyer_name: buyer?.value?.replace(/^\s*(quý\s*)?(công ty|cty)?\s*/i, (m) => m) || null,
    buyer_tax_code: tax ? fixTax(tax.value) : null,
    seller_name: seller || ex.seller_name || null,
    seller_address: addr?.value || null,
    bank_account: acc ? String(acc.value).replace(/[\s.-]+/g, '') : ex.bank_account || null,
    bank_name: bank?.value || ex.bank_name || null,
    invoice_no: invoiceNo || ex.invoice_no || null,
    invoice_date: invoiceDate || ex.invoice_date || null,
    amount: amount || ex.amount || null,
    content: content || ex.content || null,
  };
}

module.exports = { parseSellerRequest };
