/**
 * Đọc "Bảng kê hóa đơn bán hàng" xuất từ phần mềm kế toán (Excel 2003 XML / .xlsx / .xls).
 * Tìm dòng tiêu đề có "Ngày ct" + "Mã khách", ghép cột theo tên tiêu đề (không phụ thuộc thứ tự cột).
 */
const XLSX = require('xlsx');

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

/** tiêu đề trong file -> cột trong bảng sales_lines */
const COLS = [
  ['Ngày ct', 'doc_date', 'date'], ['Mã ct', 'doc_type'], ['Số ct', 'doc_no'], ['Mã khách', 'customer_code'], ['Tên khách', 'customer_name'],
  ['Người mua', 'buyer'], ['Diễn giải', 'description'], ['Mã hàng', 'item_code'], ['Tên mặt hàng', 'item_name'], ['Đvt', 'unit'],
  ['Số lượng', 'qty', 'num'], ['Giá bán', 'price', 'num'], ['Doanh thu', 'revenue', 'num'], ['Thuế', 'tax', 'num'], ['Chiết khấu', 'discount', 'num'],
  ['Phải thu', 'receivable', 'num'], ['Giá vốn', 'cost_price', 'num'], ['Tiền vốn', 'cost', 'num'], ['Tỷ lệ chiết khấu', 'discount_rate', 'num'],
  ['Giá sau chiết khấu', 'price_after', 'num'], ['Tiền sau chiết khấu', 'amount_after', 'num'], ['Mã NVBH', 'staff_code'], ['Tên NVBH', 'staff_name'],
  ['Mã nx', 'nx_code'], ['Kho hàng', 'warehouse'], ['Tk kho', 'acc_stock'], ['Tk doanh thu', 'acc_revenue'], ['Tk giá vốn', 'acc_cost'],
  ['Vụ việc', 'job_code'], ['Tên vụ việc', 'job_name'], ['Bộ phận', 'department'], ['Hợp đồng', 'contract'], ['Tên đơn vị vận chuyển', 'carrier'],
  ['Biển số xe', 'plate'], ['Lái xe', 'driver'], ['Địa điểm giao hàng', 'delivery_place'], ['Số lượng trả', 'qty_returned', 'num'],
  ['Đơn hàng', 'order_no'], ['Ngày đơn hàng', 'order_date', 'date'], ['Mã kênh', 'channel'], ['Mã dòng tiền', 'cashflow_code'],
  ['Tên dòng tiền', 'cashflow_name'], ['Mã lĩnh vực', 'field_code'], ['Ghi chú', 'note'], ['Nhóm sản phẩm chính', 'product_group'],
];
const pad = (n) => String(n).padStart(2, '0');
function toDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : null; }
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s); if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}
function toNum(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/\s/g, '');
  const n = Number(/,\d{3}(\D|$)/.test(s) && !/\.\d{1,2}$/.test(s) ? s.replace(/,/g, '') : s.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}
const str = (v, n) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const LEN = { doc_type: 20, doc_no: 60, customer_code: 60, customer_name: 400, buyer: 200, item_code: 80, item_name: 400, unit: 30, staff_code: 60, staff_name: 200,
  nx_code: 30, warehouse: 60, acc_stock: 30, acc_revenue: 30, acc_cost: 30, job_code: 80, job_name: 300, department: 120, contract: 120, carrier: 200, plate: 40,
  driver: 120, delivery_place: 300, order_no: 60, channel: 30, cashflow_code: 40, cashflow_name: 200, field_code: 40, product_group: 80 };

/** buf -> { lines:[{...}], from, to, title } */
function parseSalesFile(buf) {
  let wb;
  try { wb = XLSX.read(buf, { cellDates: false, dense: true }); } catch (e) { throw Object.assign(new Error(`Không đọc được file: ${e.message}`), { status: 400 }); }
  for (const name of wb.SheetNames) {
    const a = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const hi = a.findIndex((r) => r && r.some((c) => norm(c) === 'ngay ct') && r.some((c) => norm(c) === 'ma khach'));
    if (hi < 0) continue;
    const head = a[hi].map(norm);
    const map = COLS.map(([label, key, type]) => ({ i: head.indexOf(norm(label)), key, type })).filter((c) => c.i >= 0);
    for (const need of ['doc_date', 'customer_code']) if (!map.some((c) => c.key === need)) throw Object.assign(new Error('File thiếu cột Ngày ct / Mã khách'), { status: 400 });
    const lines = [];
    for (const r of a.slice(hi + 1)) {
      if (!r) continue;
      const o = Object.fromEntries(COLS.map(([, k, t]) => [k, t === 'num' ? 0 : null]));
      for (const c of map) { const v = r[c.i]; o[c.key] = c.type === 'date' ? toDate(v) : c.type === 'num' ? toNum(v) : str(v, LEN[c.key] || 100000); }
      if (!o.doc_date || (!o.customer_code && !o.item_code)) continue; // dòng tổng cộng / trống
      o.cust_search = norm(`${o.customer_code || ''} ${o.customer_name || ''} ${o.buyer || ''}`);
      o.item_search = norm(`${o.item_code || ''} ${o.item_name || ''}`);
      lines.push(o);
    }
    if (!lines.length) throw Object.assign(new Error('File không có dòng bán hàng nào'), { status: 400 });
    const txt = a.slice(0, hi).flat().filter(Boolean).map(String).join(' ');
    const m = /(\d{1,2}\/\d{1,2}\/\d{4})\D+(\d{1,2}\/\d{1,2}\/\d{4})/.exec(txt);
    const dates = lines.map((l) => l.doc_date).sort();
    return { lines, from: (m && toDate(m[1])) || dates[0], to: (m && toDate(m[2])) || dates[dates.length - 1], title: str(a.slice(0, hi).flat().find(Boolean), 200), columns: map.length };
  }
  throw Object.assign(new Error('Không tìm thấy bảng kê (cần dòng tiêu đề có "Ngày ct" và "Mã khách")'), { status: 400 });
}

module.exports = { parseSalesFile, COLS, norm };
