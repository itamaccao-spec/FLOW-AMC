/**
 * Đọc file báo cáo tài chính (Excel theo mẫu BMAMC, file xuất Fast/Bravo/MISA, PDF BCTC) thành bảng chuẩn:
 *   { name, code, title, unit, columns:[{key,label,type}], rows:[{key,label,tt,code,level}], values:{rowKey:{colKey:value}} }
 * Không cần khai báo trước: tự tìm dòng tiêu đề (dòng đánh số A | B | C | 01 | 02…, hoặc dòng có "TT / Chỉ tiêu"),
 * gộp tiêu đề 2 tầng (vd "Thực hiện trong kỳ – TH"), nhận dạng cột mã chỉ tiêu, cột tên, cột ghi chú.
 */
const XLSX = require('xlsx');

const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const txt = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50);

/** Số kiểu VN: 1.234.567 | 1,234,567 | (1.234) | -1.234 | 12,5% */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s || /[a-zA-ZÀ-ỹ]/.test(s.replace(/đ$/i, ''))) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  const pct = s.endsWith('%'); s = s.replace(/[%\s đ]/gi, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!/^[\d.,]+$/.test(s)) return null;
  const dots = (s.match(/\./g) || []).length; const commas = (s.match(/,/g) || []).length;
  if (dots > 1 || (dots === 1 && commas === 0 && /\.\d{3}$/.test(s) && !pct)) s = s.replace(/\./g, '').replace(',', '.');
  else if (commas > 1 || (commas === 1 && dots === 0 && /,\d{3}$/.test(s))) s = s.replace(/,/g, '');
  else if (dots === 1 && commas >= 1) s = s.indexOf('.') < s.indexOf(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  let n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (pct) n /= 100;
  return neg ? -n : n;
}

const TEXT_COL = /^(ghi chu|dvt|the ts|so the|ma tai san|ma ts|giai trinh|huong xu ly|kinh doanh|cong trinh|khach hang|thoi gian|ma sp|ten san pham|thuyet minh|nguoi|ngay)/;
const LABEL_COL = /(chi tieu|noi dung|tong hop|ten san pham|dien giai|khoan muc|ten (khach|doi tuong|ngan hang|nha cung cap|tai san|vat tu|hang muc))/;
const STOP = /^(lap bieu|nguoi lap|ke toan truong|giai trinh cac chi tieu|hoi dong quan tri|ii, ket luan|ii\. ket luan|truong hop don vi)/;

/** Cấp dòng: theo mã 3 số (100/110/111), nếu không theo kiểu số thứ tự: A > I > 1 > 1.1 > 1.1.1 > - (sau đó nén lại theo sheet) */
function levelOf(tt, code, label) {
  let t = txt(tt);
  if (code && /^\d{3}$/.test(code)) return code.endsWith('00') ? 0 : code.endsWith('0') ? 1 : 2;
  if (!t) { const m = txt(label).match(/^([IVX]+|[A-H]|\d+(?:\.\d+)*[A-Z]?|[-+•])[.)]?\s/); t = m ? m[1] : ''; }
  if (/^[IVX]+\.?$/.test(t)) return 11;
  if (/^[A-H]\.?$/.test(t)) return 10;
  if (/^\d+[A-Z]?\.?$/.test(t)) return 12;
  if (/^\d+\.\d+[A-Z]?\.?$/.test(t)) return 13;
  if (/^\d+\.\d+\.\d+/.test(t)) return 14;
  return 15;
}
/** Ngày đầu kỳ: "Từ ngày 01/01/2026 đến…" */
function detectFrom(text) {
  const t = norm(text);
  if (/thong tu|quyet dinh|ban hanh/.test(t)) return null;
  const m = t.match(/tu (?:ngay )?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  if (/luy ke|\d+ thang dau nam|tu dau nam/.test(t)) return 'ytd';
  return null;
}
/** Ngày cuối kỳ ghi trên báo cáo / tên file: "đến ngày 31/08/2026", "đến 30.09.2026", "tháng 10/2026", "quý 3/2026" */
function detectDate(text) {
  const t = norm(text);
  const pad = (n) => String(n).padStart(2, '0');
  const last = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (/thong tu|quyet dinh|ban hanh|tt-btc|qd-btc/.test(t)) return null;
  let m = t.match(/den (?:het )?(?:ngay )?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/) || t.match(/ngay (\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${pad(m[2])}-${pad(Math.min(+m[1], last(+m[3], +m[2])))}`;
  m = t.match(/quy (\d|iv|i{1,3})[ ./-]*(?:nam )?(\d{4})/);
  if (m) { const q = { i: 1, ii: 2, iii: 3, iv: 4 }[m[1]] || +m[1]; if (q >= 1 && q <= 4) return `${m[2]}-${pad(q * 3)}-${pad(last(+m[2], q * 3))}`; }
  m = t.match(/thang (\d{1,2})[ ./-]*(?:nam )?(\d{4})/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${pad(m[1])}-${pad(last(+m[2], +m[1]))}`;
  m = t.match(/(\d{1,2})[.](\d{1,2})[.](\d{4})/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${pad(m[2])}-${pad(Math.min(+m[1], last(+m[3], +m[2])))}`;
  return null;
}

/** Đọc 1 sheet → bảng chuẩn (null nếu không nhận dạng được) */
function parseSheet(ws, name) {
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  if (!grid.length) return null;
  const width = Math.min(60, Math.max(...grid.slice(0, 200).map((r) => r.length)));
  const cell = (r, c) => (grid[r] ? grid[r][c] : null);
  // thông tin đầu trang
  let code = null; let title = null; let unit = null; let asOf = null; let asOfSrc = ''; let org = null; let asFrom = null;
  for (let r = 0; r < Math.min(12, grid.length); r++) {
    for (let c = 0; c < width; c++) {
      const v = txt(cell(r, c)); if (!v) continue;
      if (!asFrom && v.length < 160) asFrom = detectFrom(v);
      if (v.length < 160 && (!asOf || (/den /.test(norm(v)) && !/den /.test(asOfSrc)))) { const d = detectDate(v); if (d) { asOf = d; asOfSrc = norm(v); } }
      const m = v.match(/(BMAMC[\w.\-/]*)/i); if (m && !code) code = m[1].toUpperCase();
      if (!title && /^(bao cao|bang|tong hop|danh sach|bien ban)/.test(norm(v)) && v.length > 10) title = v;
      if (!org && /^(cong ty|chi nhanh|nha may|tong cong ty|van phong)\b/.test(norm(v)) && v.length < 160 && !/:/.test(v)) org = v.replace(/\s+-\s+.*$/, (m) => (/cong ty/.test(norm(m)) ? m : '')).trim();
      const u = v.match(/^(?:ĐVT|Đơn vị tính)\s*:?\s*(.*)$/i); if (u) unit = u[1].replace(/\.$/, '').trim() || txt(grid[r].slice(c + 1).find((x) => txt(x))) || unit;
    }
  }
  // fill vùng gộp ô để tiêu đề 2 tầng đọc được
  const merges = ws['!merges'] || [];
  const filled = grid.map((r) => [...r]);
  for (const m of merges) {
    if (m.s.r > 40) continue;
    const v = cell(m.s.r, m.s.c);
    for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) { (filled[r] ||= [])[c] = v; }
  }
  const f = (r, c) => (filled[r] ? filled[r][c] : null);
  // dòng đánh số A | B | …
  let idxRow = -1;
  for (let r = 0; r < Math.min(40, grid.length); r++) {
    const vals = (grid[r] || []).map(txt).filter(Boolean);
    if (vals.length >= 3 && /^a$/i.test(vals[0]) && /^b$/i.test(vals[1])) { idxRow = r; break; }
  }
  // dòng tiêu đề chính
  let hdr = -1;
  for (let r = 0; r < Math.min(40, grid.length); r++) {
    const row = (grid[r] || []).map((v) => norm(v));
    if (row.some((v) => /^(s?tt|stt)$/.test(v)) && row.some((v) => LABEL_COL.test(v))) { hdr = r; break; }
    if (row.some((v) => v === 'chi tieu') && row.filter(Boolean).length >= 3) { hdr = r; break; }
  }
  if (hdr < 0 && idxRow > 0) hdr = idxRow - 1;
  if (hdr < 0) return null;
  // dòng đánh số cột kiểu 1 | 2 | 3 | 4 (phần mềm kế toán xuất ra)
  if (idxRow < 0) {
    for (let r = hdr + 1; r <= Math.min(hdr + 4, grid.length - 1); r++) {
      const vals = (grid[r] || []).map(txt).filter(Boolean);
      if (vals.length >= 3 && vals.every((v, i) => /^\d+$/.test(v) && (i === 0 || +v === +vals[i - 1] + 1))) { idxRow = r; break; }
    }
  }
  const hdrEnd = idxRow > hdr ? idxRow - 1 : (() => {
    // tiêu đề tầng 2: dòng ngay sau có chữ ở các cột số mà cột tên trống
    const nxt = (grid[hdr + 1] || []).map(txt);
    return nxt.filter(Boolean).length && nxt.every((v) => !v || num(v) === null) ? hdr + 1 : hdr;
  })();
  const dataStart = (idxRow > 0 ? idxRow : hdrEnd) + 1;
  const hlabel = (c) => {
    const parts = [];
    for (let r = hdr; r <= hdrEnd; r++) { const v = txt(f(r, c)); if (v && !parts.includes(v)) parts.push(v); }
    return parts.join(' – ');
  };
  let ttCol = -1; let labelCol = -1; let codeCol = -1;
  for (let c = 0; c < width; c++) {
    const h = norm(hlabel(c)); if (!h) continue;
    if (ttCol < 0 && /^(s?tt)$/.test(h)) ttCol = c;
    else if (labelCol < 0 && LABEL_COL.test(h)) labelCol = c;
    else if (codeCol < 0 && /^(ma|ma so|ma hieu|ma chi tieu|ma sp)$/.test(h)) codeCol = c;
  }
  if (labelCol < 0) labelCol = ttCol >= 0 ? ttCol + 1 : 1;
  if (ttCol < 0 && labelCol > 0) ttCol = labelCol - 1;
  // tiêu đề "Chỉ tiêu" gộp 2 cột (cột STT không có tiêu đề riêng): cột đầu chỉ chứa số thứ tự → dời sang cột kế bên
  if (ttCol < 0 || ttCol === labelCol) {
    const sample = grid.slice((idxRow > 0 ? idxRow : hdrEnd) + 1, (idxRow > 0 ? idxRow : hdrEnd) + 40);
    const ttLike = sample.filter((r) => /^([IVX]+|[A-E]|\d+(\.\d+)*[A-Z]?|[-+])\.?$/.test(txt(r[labelCol]))).length;
    const longNext = sample.filter((r) => txt(r[labelCol + 1]).length > 3 && num(r[labelCol + 1]) === null).length;
    if (ttLike >= 3 && longNext >= 3) { ttCol = labelCol; labelCol += 1; }
  }
  const columns = [];
  for (let c = 0; c < width; c++) {
    if ([ttCol, labelCol, codeCol].includes(c)) continue;
    const label = hlabel(c); if (!label) continue;
    if (c > 0 && label === hlabel(c - 1)) continue; // phần kéo dài của ô gộp tiêu đề
    const key = idxRow > 0 && txt(cell(idxRow, c)) ? txt(cell(idxRow, c)).replace(/^\((\d+).*\)$/, '$1').replace(/[^\w]/g, '') || `c${c}` : `c${c}`;
    const type = TEXT_COL.test(norm(label.split(' – ').pop())) || TEXT_COL.test(norm(label)) ? 'text' : /%|ty le|ti le/.test(norm(label)) ? 'percent' : 'number';
    columns.push({ key: columns.some((x) => x.key === key) ? `${key}_${c}` : key, label, type, col: c });
  }
  // dòng dữ liệu
  const rows = []; const values = {}; const stack = [];
  for (let r = dataStart; r < grid.length; r++) {
    const tt = txt(cell(r, ttCol)); const label = txt(cell(r, labelCol)); const rc = codeCol >= 0 ? txt(cell(r, codeCol)) : '';
    if (STOP.test(norm(label)) || STOP.test(norm(tt)) || ['*'].includes(tt)) break;
    const vals = {}; let any = false;
    for (const col of columns) {
      const raw = cell(r, col.col);
      if (col.type === 'text') { const t = txt(raw); if (t) vals[col.key] = t; continue; }
      const n = num(raw); if (n !== null) { vals[col.key] = n; any = true; }
    }
    if (!label && !tt) { if (!any) continue; }
    if (!label && tt && !any) continue;
    if (/^…+$|^\.\.\.$/.test(label) || label === '-' ) continue;
    const name = label || tt;
    const code = /^\d{2,4}[A-Z]{0,3}\d{0,2}$/.test(rc) ? rc : '';
    const level = levelOf(code && tt === rc ? '' : tt, code, label);
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const own = code ? `c${code}` : (tt && !['-', '+'].includes(tt) ? tt.replace(/\.$/, '') : slug(name));
    let key = code ? own : [...stack.map((s) => s.own), own].join('/');
    if (values[key] || rows.some((x) => x.key === key)) key = `${key}#${r}`;
    rows.push({ key, label: name, tt, code: code || null, level, ...(/^(cong|tong cong|tong)$|^(tong cong|cong) /.test(norm(name).replace(/:$/, '')) ? { total: true } : {}) });
    values[key] = vals;
    stack.push({ level, own });
  }
  if (!rows.length || !columns.some((c) => c.type !== 'text')) return null;
  // nén cấp dòng về 0, 1, 2…
  const lv = [...new Set(rows.map((r) => r.level))].sort((a, b) => a - b);
  for (const r of rows) r.level = lv.indexOf(r.level);
  return { name, code, title, unit, org, as_of: asOf, as_from: asFrom, columns: columns.map(({ col, ...c }) => c), rows, values };
}

function parseWorkbook(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const out = [];
  for (const n of wb.SheetNames) {
    try { const s = parseSheet(wb.Sheets[n], n); if (s) out.push(s); } catch { /* bỏ qua sheet lỗi */ }
  }
  return out;
}

/* ---------- PDF báo cáo tài chính chuẩn (B01, B02, B03 – TT200/TT133) ---------- */
const STATEMENTS = [
  ['B02', /ket qua (hoat dong )?kinh doanh/], ['B01', /bang can doi ke toan|tinh hinh tai chinh/], ['B03', /luu chuyen tien te/],
];
function parsePdfText(text) {
  const out = {};
  const lines0 = text.split(/\r?\n/).slice(0, 200);
  const asOf = lines0.map((l) => (/den |tai ngay|quy|thang/.test(norm(l)) ? detectDate(l) : null)).find(Boolean) || null;
  const asFrom = lines0.map((l) => detectFrom(l)).find(Boolean) || null;
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim(); if (!line) continue;
    const n = norm(line);
    const st = STATEMENTS.find(([, re]) => re.test(n) && line.length < 120 && !/\d{3,}/.test(line.replace(/\d{2}\/\d{2}\/\d{4}/g, '')));
    if (st) { cur = st[0]; out[cur] ||= { name: cur, code: cur, title: line, unit: null, rows: [], values: {} }; continue; }
    if (!cur) continue;
    const u = line.match(/đơn vị tính\s*:?\s*(.+)/i); if (u) out[cur].unit = u[1].trim();
    // "<tên chỉ tiêu> <mã số> [thuyết minh] <số kỳ này> <số kỳ trước>"
    const m = line.match(/^(.*?[^\d\s.,()-].*?)\s+(\d{2,3})\s+(?:(?:[IVX]+|V\.\d+|VI\.\d+|\d{1,2}(?:\.\d+)?)\s+)?(\(?-?[\d.,]+\)?|-)\s*(\(?-?[\d.,]+\)?|-)?$/);
    if (!m) continue;
    const [, label, code, a, b] = m;
    if (out[cur].values[`c${code}`]) continue;
    out[cur].rows.push({ key: `c${code}`, label: label.replace(/^[\dIVX]+[.)]\s*/, '').trim(), tt: '', code, level: code.endsWith('0') ? (code.endsWith('00') ? 0 : 1) : 2 });
    out[cur].values[`c${code}`] = { cur: a === '-' ? 0 : num(a), prev: b === '-' ? 0 : num(b) };
  }
  return Object.values(out).filter((s) => s.rows.length >= 3).map((s) => ({ ...s, as_of: asOf, as_from: asFrom, columns: [{ key: 'cur', label: 'Kỳ này / Số cuối kỳ', type: 'number' }, { key: 'prev', label: 'Kỳ trước / Số đầu năm', type: 'number' }] }));
}

/** Vai trò cột để dựng dashboard (kế hoạch / thực hiện / lũy kế / cùng kỳ / số dư / nhóm tuổi nợ…) */
function columnRole(label) {
  const l = norm(label);
  if (/%|ty le|ti le/.test(l)) return 'pct';
  if (/^(nam truoc|ky truoc|so dau nam)$/.test(l)) return 'prev';
  if (/^(nam nay|ky nay)$/.test(l)) return 'actual';
  if (/^(thuc hien|th)$/.test(l)) return 'actual';
  if (/^(ke hoach|kh)$/.test(l)) return 'plan';
  if (/ghi chu|giai trinh/.test(l)) return 'note';
  if (/so du|tong so|thanh tien|^cuoi ky$|so cuoi ky|ky nay/.test(l) && !/ke hoach/.test(l)) return 'total';
  if (/chua den han/.test(l)) return 'bucket';
  if (/qua han|no xau|khong (co kha nang )?thu hoi|^[<>]|\d+m/.test(l)) return 'bucket';
  if (/nam \d{4} – kh$/.test(l)) return 'plan_year';
  if (/nam \d{4} – th$/.test(l)) return 'actual_year';
  if (/ke hoach nam|kh nam/.test(l) && !/trong ky|luy ke/.test(l)) return 'plan_year';
  if (/trong ky|ky bao cao/.test(l)) return /– kh$|ke hoach/.test(l) ? 'plan' : 'actual';
  if (/luy ke cuoi ky|luy ke/.test(l) && !/dau ky/.test(l)) return /– kh$/.test(l) ? 'ytd_plan' : 'ytd';
  if (/luy ke dau ky/.test(l)) return 'other';
  if (/cung ky/.test(l)) return /lkth/.test(l) ? 'prev_ytd' : 'prev';
  if (/^thuc hien nam|^th nam/.test(l)) return 'actual_year';
  if (/^ke hoach nam|^kh nam/.test(l)) return 'plan_year';
  if (/han muc/.test(l)) return 'limit';
  if (/chi tieu giao/.test(l)) return 'plan';
  return 'other';
}

module.exports = { detectFrom, detectDate, parseWorkbook, parseSheet, parsePdfText, columnRole, num, norm };
