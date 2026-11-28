/**
 * Mẫu ĐNTT riêng của từng công ty (file Excel thật đang dùng).
 * - detectTemplate(): tự tìm các ô cần điền dựa vào nhãn ("Người đề nghị", "Số tiền", "Bằng chữ", ...)
 * - fillTemplate():   điền dữ liệu khoản công nợ vào đúng các ô đó, giữ nguyên định dạng mẫu.
 * Hỗ trợ thêm placeholder dạng {{so_tien}} nếu người dùng tự đánh dấu trong file.
 */
const ExcelJS = require('exceljs');
const { vndToWords } = require('./dntt');
const { patchXlsx } = require('./xlsxPatch');

/* ---------- Tiện ích đọc ô ---------- */
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

function cellText(cell) {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.formula || v.sharedFormula) return `=${v.formula || ''}`;
    if (v.text) return String(v.text);
    if (v instanceof Date) return v.toISOString();
    if ('result' in v) return String(v.result ?? '');
    return '';
  }
  return String(v);
}
const isFormula = (cell) => cell.value && typeof cell.value === 'object' && (cell.value.formula || cell.value.sharedFormula);
const isMaster = (cell) => !cell.isMerged || cell.master === cell;

/** Lấy phần nhãn (trước & gồm dấu ':') từ chữ hoặc công thức ="Nhãn: "&... */
function labelPrefix(text) {
  let t = text;
  const m = /^="([^"]*)"/.exec(t);
  if (m) t = m[1];
  const i = t.indexOf(':');
  if (i >= 0) return t.slice(0, i + 1).replace(/^\s+/, '') + ' ';
  return t.trim() + ': ';
}
/** Phần nội dung sau dấu ':' (bỏ dấu chấm lửng) – để biết nhãn có kèm giá trị hay không */
function afterColon(text) {
  if (text.startsWith('=')) return 'formula';
  const i = text.indexOf(':');
  return i >= 0 ? text.slice(i + 1).replace(/[.…\s]/g, '') : '';
}

/* ---------- Định nghĩa trường ---------- */
const LABELS = [
  { field: 'requester', re: /^=?"?nguoi de nghi/ },
  { field: 'department', re: /bo phan/, not: /phu trach|cac bo phan|ky xac nhan|thu truong/ },
  { field: 'basis', re: /^=?"?can cu vao/ },
  { field: 'beneficiary', re: /don vi thu huong/ },
  { field: 'account', re: /^=?"?\s*so tai khoan/ },
  { field: 'bank', re: /ngan hang/, not: /so tai khoan|ten tai khoan/ },
  { field: 'content', re: /^noi dung (thanh toan|chuyen khoan|chuyen tien|chi|de nghi)\s*:/ }, // "Nội dung chuyển khoản:" (mẫu Tư vấn HN, Tập đoàn)
  { field: 'deadline', re: /^thoi han cham nhat/ },
];
const anyLabel = (n) => LABELS.some((l) => l.re.test(n) && !(l.not && l.not.test(n))) || /^so tien\s*:|^bang chu/.test(n);

const FIELD_LABEL = {
  company_name: 'Tên công ty', company_address: 'Địa chỉ công ty', date_line: 'Ngày lập', kinh_gui: 'Kính gửi',
  requester: 'Người đề nghị', department: 'Bộ phận', basis: 'Căn cứ vào', amount: 'Số tiền', words: 'Bằng chữ',
  beneficiary: 'Đơn vị thụ hưởng', account: 'Số tài khoản', bank: 'Ngân hàng', content: 'Nội dung thanh toán',
  deadline: 'Thời hạn chuyển tiền', total: 'Tổng giá trị phải TT', paid: 'Lũy kế đã TT', pay1: 'Thanh toán lần 1',
  pay2: 'Thanh toán lần 2', pay3: 'Thanh toán lần 3', request: 'Đề nghị lần này', remaining: 'Còn lại phải TT',
};

/** Chọn sheet giấy đề nghị chuyển khoản */
function pickSheet(wb, wanted) {
  if (wanted) return wb.getWorksheet(wanted);
  const score = (n) => {
    const s = norm(n);
    if (/^tt ck \(01ab\)$/.test(s)) return 10;
    if (/chuyen khoan|\bck\b/.test(s) && /01/.test(s)) return 9;
    if (/^tt ck/.test(s) || /chuyen khoan/.test(s)) return 8;
    if (/dntt|de nghi/.test(s) && !/tu|hu/.test(s)) return 5;
    return 0;
  };
  const sorted = [...wb.worksheets].filter((w) => w.state !== 'hidden' && w.state !== 'veryHidden')
    .sort((a, b) => score(b.name) - score(a.name));
  return sorted[0] && score(sorted[0].name) > 0 ? sorted[0] : wb.worksheets.find((w) => w.state === 'visible') || wb.worksheets[0];
}

/**
 * Tự nhận diện. Trả về { sheet, fields: [{ field, cell, mode, prefix, upper?, original }] }
 *   mode = 'value' (ghi đè ô) | 'text' (ghi "nhãn: giá trị" vào cùng ô) | 'kinhgui'
 */
function detectSheet(ws, opts = {}) {
  const fields = [];
  const claimed = new Set();
  const have = new Set();
  const add = (f) => { if (!have.has(f.field)) { fields.push(f); have.add(f.field); claimed.add(f.cell); } };
  const r0 = opts.r0 || 1; // khối biểu mẫu: hàng bắt đầu / kết thúc (mẫu 2 trang trên cùng 1 sheet)
  const maxR = Math.min(opts.rEnd || ws.rowCount || 60, 150);
  const maxC = Math.min(ws.columnCount || 12, 14);
  const at = (r, c) => ws.getCell(r, c);

  // 0. Placeholder {{ten_truong}} do người dùng tự đánh dấu
  for (let r = r0; r <= maxR; r++) {
    for (let c = 1; c <= maxC; c++) {
      const cell = at(r, c);
      const t = cellText(cell);
      const m = /^\{\{\s*([a-z0-9_]+)\s*\}\}$/.exec(t.trim());
      if (m) add({ field: m[1], cell: cell.address, mode: 'value', original: t });
    }
  }

  const rightValue = (r, c) => {
    for (let k = c + 1; k <= Math.min(c + 5, maxC); k++) {
      const cell = at(r, k);
      if (!isMaster(cell)) continue;
      const t = cellText(cell).trim();
      if (!t) continue;
      if ((t.includes(':') && anyLabel(norm(t))) || claimed.has(cell.address)) return null;
      return cell;
    }
    return null;
  };

  // 1. Tên & địa chỉ công ty (đầu trang) + dòng ngày
  for (let r = r0; r <= Math.min(r0 + 3, maxR); r++) {
    for (let c = 1; c <= 3; c++) {
      const cell = at(r, c);
      if (!isMaster(cell)) continue;
      const n = norm(cellText(cell));
      const headerFormula = r === r0 && c === 1 && isFormula(cell) && /!\$?A\$?1/i.test(cell.value.formula || '');
      if (!have.has('company_name') && ((/^(cong ty|nha may|chi nhanh|nm |cn )/.test(n) && !/kinh gui/.test(n)) || headerFormula)) {
        add({ field: 'company_name', cell: cell.address, mode: 'value', upper: headerFormula || cellText(cell) === cellText(cell).toUpperCase(), original: cellText(cell) });
        const next = at(r + 1, c);
        const raw = cellText(next);
        const nt = norm(raw);
        if (nt && !/ngay|thang|giay de nghi|kinh gui/.test(nt)) {
          const pre = /^(đ|d)[ịi]a ch[ỉi]\s*:/i.exec(raw.trim());
          add(pre ? { field: 'company_address', cell: next.address, mode: 'text', prefix: labelPrefix(raw), original: raw }
            : { field: 'company_address', cell: next.address, mode: 'value', original: raw });
        }
      }
    }
  }
  for (let r = r0; r <= Math.min(r0 + 7, maxR); r++) {
    for (let c = 1; c <= maxC; c++) {
      const cell = at(r, c);
      const t = cellText(cell);
      const n = norm(t);
      if (!have.has('date_line') && ((/ngay/.test(n) && /thang/.test(n) && /nam/.test(n)) || /today\(\)/.test(n))) {
        add({ field: 'date_line', cell: cell.address, mode: 'value', original: t });
      }
    }
  }

  if (!have.has('date_line') && isFormula(at(r0 + 2, 1))) add({ field: 'date_line', cell: at(r0 + 2, 1).address, mode: 'value', original: cellText(at(r0 + 2, 1)) });

  // 2. Các nhãn
  for (let r = r0; r <= maxR; r++) {
    for (let c = 1; c <= maxC; c++) {
      const cell = at(r, c);
      if (!isMaster(cell) || claimed.has(cell.address)) continue;
      const t = cellText(cell);
      const n = norm(t.replace(/^="/, ''));
      if (!n || n.length > 120) continue;

      if (!have.has('kinh_gui') && /^kinh gui/.test(n)) {
        const m = /k[íi]nh\s*g[ửu]i\s*:?\s*(ban\s+(l[ãa]nh\s*[đd][ạa]o|gi[áa]m\s*[đd][ốo]c|t[ổo]ng\s*gi[áa]m\s*[đd][ốo]c))?\s*/i.exec(t);
        let target = cell;
        if (c > 6) {
          for (let k = 1; k <= 3; k++) {
            const x = at(r, k);
            if (isFormula(x) && (x.value.formula || '').toUpperCase().includes(cell.address.replace(/\d+/, ''))) { target = x; break; }
          }
        }
        add({ field: 'kinh_gui', cell: target.address, mode: 'kinhgui', prefix: (m ? m[0] : 'Kính gửi: ').replace(/\s*$/, ' '), upper: /K[ÍI]NH G[ỬU]I/.test(t), original: cellText(target) });
        continue;
      }
      if (!have.has('amount') && /^so tien\s*:/.test(n)) {
        const v = rightValue(r, c) || at(r, c + 1);
        add({ field: 'amount', cell: v.address, mode: 'value', original: cellText(v) });
        claimed.add(cell.address);
        continue;
      }
      if (!have.has('words') && /^bang chu/.test(n)) {
        const v = rightValue(r, c);
        if (v) { add({ field: 'words', cell: v.address, mode: 'value', original: cellText(v) }); claimed.add(cell.address); }
        else add({ field: 'words', cell: cell.address, mode: 'text', prefix: labelPrefix(t), original: t });
        continue;
      }
      for (const l of LABELS) {
        if (have.has(l.field) || !l.re.test(n) || (l.not && l.not.test(n))) continue;
        if (opts.strict && !t.includes(':')) continue; // khối trang 2: bỏ tiêu đề / chữ ký trùng nhãn (vd "Người đề nghị" ở ô ký)
        const after = afterColon(t);
        const v = rightValue(r, c);
        if (v && (after === '' || after === 'formula')) {
          add({ field: l.field, cell: v.address, mode: 'value', original: cellText(v) });
          // nhãn dạng công thức ="Nhãn: "&VLOOKUP(...) -> đổi thành chữ tĩnh
          if (isFormula(cell)) fields.push({ field: `_label_${l.field}`, cell: cell.address, mode: 'static', prefix: labelPrefix(t) });
          claimed.add(cell.address);
        } else {
          add({ field: l.field, cell: cell.address, mode: 'text', prefix: labelPrefix(t), original: t });
        }
        break;
      }
    }
  }

  // 3. Bảng giá trị: hàng tiêu đề có "Số tiền" + "Ngày tháng"
  let amtCol = null, dateCol = null, headRow = null;
  for (let r = r0; r <= maxR && !headRow; r++) {
    for (let c = 1; c <= maxC; c++) {
      const n = norm(cellText(at(r, c)));
      if (n === 'so tien') {
        for (let k = c + 1; k <= maxC; k++) if (/^ngay thang/.test(norm(cellText(at(r, k))))) { dateCol = k; break; }
        amtCol = c; headRow = r;
        break;
      }
    }
  }
  if (headRow) {
    const rowsMap = [[/tong gia tri/, 'total'], [/luy ke/, 'paid'], [/lan 1\b/, 'pay1'], [/lan 2\b/, 'pay2'], [/lan 3\b/, 'pay3'], [/lan nay/, 'request'], [/con lai/, 'remaining']];
    for (let r = headRow + 1; r <= Math.min(headRow + 12, maxR); r++) {
      let label = '';
      for (let c = 1; c < amtCol; c++) label += ' ' + norm(cellText(at(r, c)));
      const hit = rowsMap.find(([re]) => re.test(label));
      if (!hit || have.has(hit[1])) continue;
      add({ field: hit[1], cell: at(r, amtCol).address, mode: 'value', original: cellText(at(r, amtCol)) });
      if (dateCol) fields.push({ field: `${hit[1]}_date`, cell: at(r, dateCol).address, mode: 'value' });
    }
  }

  // 4. Mọi ô dùng hàm đọc số VND() (add-in ngoài) trong sheet -> sẽ thay bằng chữ
  if (opts.vnd !== false) ws.eachRow((row) => row.eachCell((cell) => {
    if (isMaster(cell) && isFormula(cell) && /VND\(/i.test(cell.value.formula || '') && !claimed.has(cell.address)) {
      fields.push({ field: 'words', cell: cell.address, mode: 'value', extra: true });
    }
  }));
  return fields;
}

async function detectTemplate(buffer, sheetName) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = pickSheet(wb, sheetName);
  if (!ws) throw Object.assign(new Error('Không tìm thấy sheet phù hợp trong file mẫu'), { status: 400 });
  let fields = detectSheet(ws);
  // Mẫu 2 trang trên cùng 1 sheet (vd Nhà máy bê tông: trang 1 "Giấy đề nghị", trang 2 "Phê duyệt đề nghị"):
  // khối thứ 2 bắt đầu ở hàng lặp lại tên công ty đầu trang → nhận diện riêng và điền giống trang 1
  const head = fields.find((f) => f.field === 'company_name');
  if (head) {
    const hr = ws.getCell(head.cell).row;
    const key = norm(head.original || '');
    let start2 = null;
    for (let r = hr + 8; r <= Math.min(ws.rowCount || 0, 150) && !start2; r++) {
      for (let c = 1; c <= 3; c++) {
        const cell = ws.getCell(r, c);
        if (isMaster(cell) && key && norm(cellText(cell)) === key) { start2 = r; break; }
      }
    }
    if (start2) {
      const first = detectSheet(ws, { rEnd: start2 - 1 });
      const second = detectSheet(ws, { r0: start2, vnd: false, strict: true });
      if (second.some((f) => f.field === 'amount')) {
        fields = [...first, ...second.map((f) => ({ ...f, copy: 2 }))];
        // ô trang 2 lấy theo công thức trỏ về ô trang 1 (vd D43 "=C8") → điền luôn giá trị (khỏi phụ thuộc Excel tính lại)
        const used = new Set(fields.map((f) => f.cell));
        ws.eachRow((row, r) => {
          if (r < start2) return;
          row.eachCell((cell) => {
            if (!isMaster(cell) || !isFormula(cell) || used.has(cell.address)) return;
            const ref = String(cell.value.formula || '').replace(/^[=+\s]+/, '').replace(/\$/g, '').trim().toUpperCase();
            const src = first.find((f) => f.cell === ref && ['value', 'text'].includes(f.mode) && FIELD_LABEL[f.field]);
            if (src) { fields.push({ ...src, cell: cell.address, copy: 2 }); used.add(cell.address); }
          });
        });
      }
    }
  }
  const main = fields.filter((f) => FIELD_LABEL[f.field] && !f.extra && !f.copy);
  return {
    sheet: ws.name,
    sheets: wb.worksheets.map((w) => w.name),
    fields,
    summary: main.map((f) => ({ field: f.field, label: FIELD_LABEL[f.field], cell: f.cell, mode: f.mode, original: (f.original || '').slice(0, 80) })),
    missing: ['requester', 'amount', 'words', 'beneficiary', 'account', 'content'].filter((k) => !main.some((f) => f.field === k)).map((k) => FIELD_LABEL[k]),
  };
}

const fmtVN = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const shortCompany = (name) => String(name || '')
  .replace(/^CÔNG TY CỔ PHẦN\s+/i, 'CTCP ').replace(/^CÔNG TY CP\s+/i, 'CTCP ');

/**
 * Điền dữ liệu vào mẫu
 * @param p   khoản công nợ (company_*, supplier_*, amount, invoice_date, payments[])
 * @param o   tùy chọn người dùng (requester, department, amount, basis, content, deadline)
 */
async function fillTemplate(buffer, sheetName, fields, p, o) {
  const d = o.date ? new Date(o.date) : new Date();
  const pays = [...(p.payments || [])].sort((a, b) => String(a.pay_date).localeCompare(String(b.pay_date)));
  const paid = pays.reduce((a, x) => a + Number(x.amount), 0);
  const rest = pays.slice(2);
  const total = Number(p.amount);
  const request = Number(o.amount);
  const companyName = String(p.company_name || '');
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const values = {
    company_name: companyName, company_address: p.company_address || '',
    date_line: `Ngày ${d.getDate()} Tháng ${d.getMonth() + 1} Năm ${d.getFullYear()}`,
    kinh_gui: shortCompany(companyName),
    requester: o.requester || '', department: o.department || '', basis: o.basis || '',
    amount: request, words: vndToWords(request),
    beneficiary: String(p.supplier_name || '').toUpperCase(),
    account: p.supplier_bank_account || '', bank: p.supplier_bank_name || '', content: o.content || '',
    deadline: o.deadline ? fmtVN(o.deadline) : '',
    total, total_date: fmtVN(p.invoice_date),
    paid: paid || 0,
    pay1: pays[0] ? Number(pays[0].amount) : '', pay1_date: fmtVN(pays[0]?.pay_date),
    pay2: pays[1] ? Number(pays[1].amount) : '', pay2_date: fmtVN(pays[1]?.pay_date),
    pay3: rest.length ? rest.reduce((a, x) => a + Number(x.amount), 0) : '', pay3_date: fmtVN(rest[rest.length - 1]?.pay_date),
    request, request_date: fmtVN(today),
    remaining: total - paid - request, remaining_date: '', paid_date: '',
    so_hoa_don: p.invoice_no || p.doc_no || '', ngay_hoa_don: fmtVN(p.invoice_date), mst_ncc: p.supplier_tax_code || '',
  };
  if (!fields.some((f) => f.field === 'bank') && values.bank) {
    values.account = values.account ? `${values.account} - ${values.bank}` : values.bank;
  }
  const alias = { so_tien: 'amount', bang_chu: 'words', nguoi_de_nghi: 'requester', bo_phan: 'department', can_cu: 'basis',
    don_vi_thu_huong: 'beneficiary', so_tai_khoan: 'account', ngan_hang: 'bank', noi_dung: 'content', thoi_han: 'deadline',
    cong_ty: 'company_name', dia_chi_cong_ty: 'company_address', ngay_lap: 'date_line', tong_gia_tri: 'total',
    da_thanh_toan: 'paid', de_nghi_lan_nay: 'request', con_lai: 'remaining' };

  const edits = [];
  for (const f of fields) {
    const key = alias[f.field] || f.field;
    if (f.mode === 'static') { edits.push({ ref: f.cell, value: f.prefix.trim() }); continue; }
    if (!(key in values)) continue;
    let v = values[key];
    if (f.mode === 'kinhgui') v = `${f.prefix}${f.upper ? String(v).toUpperCase() : v}`;
    else if (f.mode === 'text') v = `${f.prefix}${v ?? ''}`.replace(/\s+$/, '');
    else if (key === 'company_name' && f.upper) v = String(v).toUpperCase();
    // mẫu gốc ghi tên công ty 2 dòng (vd "NHÀ MÁY …\nCN CÔNG TY …") → tách tên mới tại dấu " - " cho khỏi tràn
    if (key === 'company_name' && /\n/.test(f.original || '') && !/\n/.test(String(v))) v = String(v).replace(/\s+-\s+/, '\n');
    edits.push({ ref: f.cell, value: v });
  }
  return patchXlsx(buffer, sheetName, edits);
}

module.exports = { detectTemplate, fillTemplate, FIELD_LABEL, norm, cellText };
