/**
 * Tạo "GIẤY ĐỀ NGHỊ CHUYỂN KHOẢN" (mẫu 01A/ĐNCK của Tập đoàn AMACCAO, bản áp dụng 10/06/2026)
 * từ một khoản công nợ phải trả.
 */
const ExcelJS = require('exceljs');

/* ---------- Đọc số thành chữ tiếng Việt ---------- */
const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const UNITS = ['', ' nghìn', ' triệu', ' tỷ', ' nghìn tỷ', ' triệu tỷ'];

function readTriple(n, full) {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const out = [];
  if (full || h > 0) out.push(`${DIGITS[h]} trăm`);
  if (t > 1) {
    out.push(`${DIGITS[t]} mươi`);
    if (u === 1) out.push('mốt');
    else if (u === 4) out.push('tư');
    else if (u === 5) out.push('lăm');
    else if (u > 0) out.push(DIGITS[u]);
  } else if (t === 1) {
    out.push('mười');
    if (u === 5) out.push('lăm');
    else if (u > 0) out.push(DIGITS[u]);
  } else if (u > 0) {
    if (full || h > 0) out.push('linh');
    out.push(DIGITS[u]);
  }
  return out.join(' ');
}

/** 28380000 -> "Hai mươi tám triệu ba trăm tám mươi nghìn đồng chẵn." */
function vndToWords(amount) {
  let n = Math.round(Math.abs(Number(amount) || 0));
  if (n === 0) return 'Không đồng.';
  const groups = [];
  while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000); }
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i] === 0) continue;
    parts.push(readTriple(groups[i], i < groups.length - 1) + UNITS[i]);
  }
  const s = parts.join(' ').replace(/\s+/g, ' ').trim();
  const even = Math.round(Math.abs(Number(amount))) % 1000 === 0;
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} đồng${even ? ' chẵn' : ''}.`;
}

const fmtVN = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
const toDate = (s) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`) : null);

/** "CÔNG TY CỔ PHẦN XỬ LÝ RÁC THẢI BẾN TRE" -> "CTCP XỬ LÝ RÁC THẢI BẾN TRE" */
const shortCompany = (name) => String(name || '').toUpperCase()
  .replace(/^CÔNG TY CỔ PHẦN\s+/, 'CTCP ')
  .replace(/^CÔNG TY CP\s+/, 'CTCP ')
  .replace(/^CÔNG TY TNHH\s+/, 'CÔNG TY TNHH ');

/**
 * @param {object} p   khoản công nợ (đã join supplier/company) + payments[]
 * @param {object} o   { requester, department, amount, content, basis, deadline, attachments:{invoice,receipt,cert,acceptance,other}, date }
 */
async function buildDnttWorkbook(p, o) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AMACCAO - Công nợ phải trả';
  const ws = wb.addWorksheet('TT CK (01AB)', {
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.48, right: 0.3, top: 0.39, bottom: 0.39, header: 0.2, footer: 0.2 },
      printArea: 'A1:F36',
    },
    views: [{ showGridLines: false }],
  });
  ws.columns = [{ width: 8.4 }, { width: 12 }, { width: 14 }, { width: 28.9 }, { width: 19.7 }, { width: 26.9 }];

  const FONT = 'Times New Roman';
  const thin = { style: 'thin' };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const MONEY = '#,##0';
  const set = (addr, value, style = {}) => {
    const c = ws.getCell(addr);
    c.value = value;
    c.font = { name: FONT, size: 13, ...(style.font || {}) };
    c.alignment = { vertical: 'middle', wrapText: true, ...(style.alignment || {}) };
    if (style.numFmt) c.numFmt = style.numFmt;
    if (style.border) c.border = style.border;
    return c;
  };
  const merge = (range, value, style) => { ws.mergeCells(range); return set(range.split(':')[0], value, style); };
  const heights = { 1: 26.25, 2: 30, 3: 16.5, 4: 29.25, 5: 24, 6: 18, 7: 24.75, 8: 20.45, 9: 21, 10: 19.15, 11: 21.6, 12: 19.9, 13: 33.75, 22: 23.45, 23: 22.15, 24: 27, 25: 18.6, 26: 27.6, 31: 22.9, 32: 20.25 };
  for (let r = 14; r <= 21; r++) heights[r] = 21.6;
  Object.entries(heights).forEach(([r, h]) => { ws.getRow(Number(r)).height = h; });

  const d = o.date ? new Date(o.date) : new Date();
  const total = Number(p.amount);
  const request = Number(o.amount);

  // --- Phần đầu ---
  merge('A1:F1', String(p.company_name || '').toUpperCase(), { font: { size: 12, bold: true }, alignment: { horizontal: 'center' } });
  merge('A2:F2', p.company_address || '', { font: { size: 12 }, alignment: { horizontal: 'center' }, border: { bottom: { style: 'medium' } } });
  merge('A3:F3', `Ngày ${d.getDate()} Tháng ${d.getMonth() + 1} Năm ${d.getFullYear()}`, { font: { size: 12, bold: true, italic: true }, alignment: { horizontal: 'right' } });
  merge('A4:F4', 'GIẤY ĐỀ NGHỊ CHUYỂN KHOẢN', { font: { size: 18, bold: true }, alignment: { horizontal: 'center' } });
  merge('A5:F5', `KÍNH GỬI: BAN LÃNH ĐẠO ${shortCompany(p.company_name)}`, { font: { size: 12 }, alignment: { horizontal: 'center' } });
  merge('A6:D6', `Người đề nghị: ${o.requester || ''}`);
  merge('E6:F6', `Bộ phận: ${o.department || ''}`);
  merge('A7:F7', `Căn cứ vào: ${o.basis || ''}`);
  merge('A8:F8', 'Kính đề nghị Ban lãnh đạo duyệt chuyển khoản :');
  set('A9', 'Số tiền:');
  merge('B9:C9', request, { numFmt: MONEY, font: { bold: true }, alignment: { horizontal: 'left' } });
  set('D9', 'đồng');
  merge('A10:B10', 'Bằng chữ:');
  merge('C10:F10', vndToWords(request), { font: { italic: true }, alignment: { horizontal: 'left' } });
  merge('A11:F11', `Cho đơn vị thụ hưởng: ${String(p.supplier_name || '').toUpperCase()}`);
  merge('A12:C12', `Số tài khoản: ${p.supplier_bank_account || '……………………'}`);
  merge('D12:F12', `Ngân hàng: ${p.supplier_bank_name || '……………………'}`);
  if (`${p.supplier_bank_name || ''}`.length > 45) ws.getRow(12).height = 33;
  merge('A13:F13', `Nội dung thanh toán: ${o.content || ''}`, { alignment: { horizontal: 'left', vertical: 'top' } });

  // --- Bảng giá trị ---
  const hdr = { font: { bold: true }, alignment: { horizontal: 'center' }, border: box };
  merge('A14:D14', 'Nội dung', hdr);
  set('E14', 'Số tiền', hdr);
  set('F14', 'Ngày tháng', hdr);

  const pays = [...(p.payments || [])].sort((a, b) => String(a.pay_date).localeCompare(String(b.pay_date)));
  const lan = [pays[0], pays[1], pays.slice(2)];
  const lanAmt = [lan[0]?.amount || null, lan[1]?.amount || null, lan[2].length ? lan[2].reduce((a, x) => a + Number(x.amount), 0) : null];
  const lanDate = [lan[0]?.pay_date, lan[1]?.pay_date, lan[2].length ? lan[2][lan[2].length - 1].pay_date : null];
  const paid = pays.reduce((a, x) => a + Number(x.amount), 0);

  const rows = [
    ['- Tổng giá trị phải thanh toán :', total, toDate(p.invoice_date), true],
    ['- Lũy kế giá trị đã thanh toán :', paid || 0, null, true],
    ['+ Giá trị thanh toán lần 1', lanAmt[0], toDate(lanDate[0]), false],
    ['+ Giá trị thanh toán lần 2', lanAmt[1], toDate(lanDate[1]), false],
    [pays.length > 3 ? '+ Giá trị thanh toán lần 3 trở đi' : '+ Giá trị thanh toán lần 3', lanAmt[2], toDate(lanDate[2]), false],
    ['- Giá trị đề nghị thanh toán lần này :', request, d, true],
    ['- Giá trị còn lại phải thanh toán :', total - paid - request, null, true],
  ];
  rows.forEach(([label, amt, date, bold], i) => {
    const r = 15 + i;
    merge(`A${r}:D${r}`, label, { font: { bold }, alignment: { horizontal: 'left', indent: bold ? 0 : 2 }, border: box });
    set(`E${r}`, amt, { font: { bold }, numFmt: MONEY, alignment: { horizontal: 'right' }, border: box });
    set(`F${r}`, date, { numFmt: 'dd/mm/yyyy', alignment: { horizontal: 'center' }, border: box });
  });

  merge('A22:F22', `Thời hạn chậm nhất phải chuyển tiền: ${o.deadline ? fmtVN(o.deadline) : '…………...….………………………………'}`);
  merge('A23:F23', 'Lưu ý: Các giấy tờ kèm theo đề nghị thanh toán:', { font: { size: 12, italic: true } });
  const a = o.attachments || { invoice: true };
  const ck = (v) => (v ? '☑' : '☐');
  merge('A24:F24',
    `      ${ck(a.invoice)} Hóa đơn          ${ck(a.receipt)} Phiếu nhập kho          ${ck(a.cert)} Chứng chỉ          ${ck(a.acceptance)} BB nghiệm thu          ${ck(a.other)} Khác`,
    { font: { size: 12 } });

  // --- Chữ ký ---
  const sig = { font: { size: 12, bold: true }, alignment: { horizontal: 'center' } };
  merge('A25:B25', 'Thủ trưởng đơn vị', sig);
  merge('C25:D25', 'Kế toán trưởng', sig);
  set('E25', 'Phụ trách bộ phận', sig);
  set('F25', 'Người đề nghị', sig);
  merge('A26:F26', '(Các bộ phận ký xác nhận cam kết đã kiểm tra kỹ, sẵn sàng đền bù 100% nếu nhầm lẫn, sai sót, sẵn sàng chịu trách nhiệm trước pháp luật)',
    { font: { size: 8, italic: true }, alignment: { horizontal: 'center' } });
  set('F30', o.requester || '', { font: { size: 12, bold: true }, alignment: { horizontal: 'center' } });
  merge('A31:F31', 'PHÊ DUYỆT KIỂM SOÁT', { font: { bold: true }, alignment: { horizontal: 'center' } });
  merge('A32:C32', 'Đại diện ủy quyền', sig);
  merge('D32:E32', 'T/V HĐQT chuyên trách', sig);
  set('F32', 'Trợ lý Tài chính', sig);

  return wb;
}

module.exports = { buildDnttWorkbook, vndToWords };
