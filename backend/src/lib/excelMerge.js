/**
 * Trộn thư từ file Excel tổng hợp nhân sự (giống Mail Merge của Word):
 *  - đọc sheet có cột "HỌ VÀ TÊN", lấy chữ đúng như hiển thị trong Excel
 *  - ghép tên trường của mẫu Word (MERGEFIELD «HỌ_VÀ_TÊN», «VỊ_TRÍ_nhân_viên_phó_phòng»…) với tiêu đề cột
 */
const XLSX = require('xlsx');

/** Khóa so khớp: chỉ giữ chữ + số, chữ thường (Word đổi khoảng trắng → "_", bỏ ký tự đặc biệt, cắt 40 ký tự) */
const compact = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Tên trường Word tự sinh từ tiêu đề cột (để hiển thị gợi ý) */
const wordName = (h) => String(h || '').normalize('NFC').trim().replace(/\s/g, '_').replace(/[^\p{L}\p{N}_]+/gu, '').slice(0, 40);

const excelDate = (n) => { const d = new Date(Math.round((n - 25569) * 86400000)); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };

const { moneyWords } = require('./docFill');
/** Ngày từ ô tham chiếu (số Excel hoặc chữ dd/mm/yyyy) → [d, m, y] */
function refDate(ws, ref) {
  const c = ws[ref.replace(/\$/g, '')];
  if (!c) return null;
  if (c.t === 'n' && c.v > 10000) { const d = new Date(Math.round((c.v - 25569) * 86400000)); return [d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear()]; }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(c.w ?? c.v ?? '').trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}
/** Ô lỗi (#NAME? do hàm VND() của add-in, #VALUE!…): tự tính lại các công thức hay gặp */
function recompute(ws, f) {
  let m = /vnd\(\s*(\$?[A-Z]+\$?\d+)/i.exec(f || '');
  if (m) { const c = ws[m[1].replace(/\$/g, '')]; const n = c && (c.t === 'n' ? c.v : Number(String(c.v || '').replace(/[^\d]/g, ''))); return n ? moneyWords(n) : ''; }
  m = /DAY\((\$?[A-Z]+\$?\d+)\)\s*&\s*"\s*tháng\s*"/i.exec(f || '');
  if (m) { const d = refDate(ws, m[1]); return d ? `${d[0]} tháng ${d[1]} năm ${d[2]}` : ''; }
  return '';
}
/** Chữ hiển thị của 1 ô; cột ngày mà ô là số (Excel lưu dạng số) → dd/mm/yyyy */
function cellText(cell, header, ws) {
  if (!cell) return '';
  if (cell.t === 'e') return ws ? recompute(ws, cell.f) : '';
  if (cell.t === 'n' && /ngày|ngay/i.test(header) && cell.v > 10000 && cell.v < 80000 && !/bằng chữ/i.test(header)) return excelDate(cell.v);
  if (cell.t === 'd' && cell.v instanceof Date) return excelDate(cell.v.getTime() / 86400000 + 25569);
  const w = cell.w != null ? cell.w : cell.v != null ? String(cell.v) : '';
  return String(w).trim();
}

/** Đọc file → danh sách sheet + sheet dữ liệu nhân sự */
function readWorkbook(buf, sheetName) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: false, cellNF: true, cellText: true, cellFormula: true });
  const sheets = wb.SheetNames;
  const findHead = (ws) => {
    const ref = ws['!ref']; if (!ref) return null;
    const rg = XLSX.utils.decode_range(ref);
    for (let r = rg.s.r; r <= Math.min(rg.e.r, rg.s.r + 10); r++) {
      for (let c = rg.s.c; c <= Math.min(rg.e.c, 40); c++) {
        const v = ws[XLSX.utils.encode_cell({ r, c })];
        if (v && /^h[ọo]\s*(v[àa]\s*)?t[êe]n$/i.test(String(v.v || '').normalize('NFC').trim())) return { row: r, range: rg };
      }
    }
    return null;
  };
  let name = sheetName && sheets.includes(sheetName) ? sheetName : sheets.find((n) => findHead(wb.Sheets[n]));
  if (!name) throw Object.assign(new Error('Không tìm thấy sheet có cột "HỌ VÀ TÊN" trong file Excel'), { status: 400 });
  const ws = wb.Sheets[name];
  const h = findHead(ws);
  if (!h) throw Object.assign(new Error(`Sheet "${name}" không có cột "HỌ VÀ TÊN"`), { status: 400 });
  const headers = [];
  for (let c = h.range.s.c; c <= h.range.e.c; c++) {
    const v = ws[XLSX.utils.encode_cell({ r: h.row, c })];
    headers.push({ col: c, name: v ? String(v.w ?? v.v ?? '').trim() : '' });
  }
  const used = headers.filter((x) => x.name);
  const nameCol = used.find((x) => /^h[ọo]\s*(v[àa]\s*)?t[êe]n$/i.test(x.name.normalize('NFC')));
  const rows = [];
  for (let r = h.row + 1; r <= h.range.e.r; r++) {
    const row = {};
    for (const x of used) row[x.name] = cellText(ws[XLSX.utils.encode_cell({ r, c: x.col })], x.name, ws);
    if (!row[nameCol.name]) continue; // bỏ dòng trống
    row.__row = r + 1; // số dòng trong Excel
    rows.push(row);
  }
  return { sheets, sheet: name, headers: used.map((x) => x.name), rows };
}

/** Cột theo tên tiêu đề gần đúng (vd "SỐ CMT", "PHÒNG BAN") */
function col(headers, ...names) {
  for (const n of names) { const k = compact(n); const h = headers.find((x) => compact(x) === k); if (h) return h; }
  for (const n of names) { const k = compact(n); const h = headers.find((x) => compact(x).startsWith(k)); if (h) return h; }
  return null;
}

// trường trong mẫu không có cột tương ứng → lấy cột khác
const FALLBACK = { chỗởhiệnnay: ['HỘ KHẨU THƯỜNG TRÚ'], tạmtrú: ['HỘ KHẨU THƯỜNG TRÚ'], địachỉct: ['ĐỊA CHỈ'] };

/**
 * Ghép tên trường của mẫu → tiêu đề cột.
 * Quy tắc như Word: trùng khớp hoàn toàn; tên bị cắt 40 ký tự → khớp phần đầu; tiêu đề trùng nhau → Word thêm số 1, 2… vào tên.
 * @returns Map(tên trường → tiêu đề cột | null)
 */
function matchFields(names, headers) {
  const hs = headers.map((h) => ({ h, k: compact(h) }));
  const out = new Map();
  for (const name of names) {
    const k = compact(name);
    let hit = hs.find((x) => x.k === k);
    if (!hit) {
      const pre = hs.filter((x) => x.k.startsWith(k)).sort((a, b) => a.k.length - b.k.length);
      if (pre.length) hit = pre[0];
    }
    if (!hit) {
      const m = /^(.*?)(\d+)$/.exec(k);
      if (m) { const same = hs.filter((x) => x.k.startsWith(m[1])); if (same[+m[2]]) hit = same[+m[2]]; }
    }
    if (!hit && FALLBACK[k]) { const f = col(headers, ...FALLBACK[k]); if (f) hit = { h: f }; }
    out.set(name, hit ? hit.h : null);
  }
  return out;
}

/** Thông tin chính để hiển thị danh sách người */
function summary(headers, row) {
  const g = (...n) => { const c = col(headers, ...n); return c ? row[c] : ''; };
  return {
    row: row.__row, stt: g('STT'), ho_ten: g('HỌ VÀ TÊN', 'HỌ TÊN'), gioi_tinh: g('GIỚI TÍNH'), ngay_sinh: g('NGÀY SINH'), so_cccd: g('SỐ CMT', 'SỐ CCCD', 'CCCD'),
    ma_cong_ty: g('MÃ CÔNG TY', 'MÃ ĐƠN VỊ'), don_vi: g('TÊN ĐƠN VỊ'), phong_ban: g('PHÒNG BAN'), vi_tri: g('VỊ TRÍ', 'CHỨC DANH'), sdt: g('SĐT', 'ĐIỆN THOẠI'),
  };
}

module.exports = { readWorkbook, matchFields, summary, col, compact, wordName, excelDate };
