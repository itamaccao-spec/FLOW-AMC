/**
 * Điền mẫu hợp đồng (Word .docx / Excel .xlsx) bằng dữ liệu nhân sự.
 *  - Trường dạng {{ho_ten}} hoặc «Họ tên» (giống trộn thư Word)
 *  - Mẫu chưa có trường: tự dò "Nhãn: ……….." (Ông/Bà, Sinh ngày, Số CCCD, Cấp ngày, Tại, Thường trú…) và chèn trường
 */
const AdmZip = require('adm-zip');
const ExcelJS = require('exceljs');

const FIELDS = [
  // người lao động
  ['ho_ten', 'Họ tên'], ['ho_ten_in_hoa', 'HỌ TÊN (in hoa)'], ['ma_nv', 'Mã nhân viên'], ['gioi_tinh', 'Giới tính'], ['ong_ba', 'Ông/Bà'],
  ['ngay_sinh', 'Ngày sinh'], ['noi_sinh', 'Nơi sinh'], ['que_quan', 'Quê quán'], ['quoc_tich', 'Quốc tịch'], ['dan_toc', 'Dân tộc'], ['ton_giao', 'Tôn giáo'],
  ['so_cccd', 'Số CCCD'], ['ngay_cap_cccd', 'Ngày cấp CCCD'], ['noi_cap_cccd', 'Nơi cấp CCCD'],
  ['thuong_tru', 'Địa chỉ thường trú'], ['tam_tru', 'Chỗ ở hiện nay'], ['dien_thoai', 'Điện thoại'], ['email', 'Email'],
  ['trinh_do', 'Trình độ'], ['chuyen_nganh', 'Chuyên ngành'], ['mst', 'Mã số thuế cá nhân'], ['so_bhxh', 'Số sổ BHXH'],
  ['so_tai_khoan', 'Số tài khoản'], ['ngan_hang', 'Ngân hàng'],
  // công ty
  ['cong_ty', 'Tên công ty'], ['cong_ty_in_hoa', 'TÊN CÔNG TY (in hoa)'], ['dia_chi_cong_ty', 'Địa chỉ công ty'], ['mst_cong_ty', 'MST công ty'],
  ['dien_thoai_cong_ty', 'Điện thoại công ty'], ['nguoi_dai_dien', 'Người đại diện'], ['chuc_vu_dai_dien', 'Chức vụ người đại diện'],
  // hợp đồng
  ['stt', 'Số thứ tự HĐ'], ['nam_ky', 'Năm HĐ'], ['ma_cong_ty', 'Ký hiệu công ty (trong số HĐ)'], ['noi_dao_tao', 'Nơi đào tạo'],
  ['ngay_ky_chu', 'Ngày ký (ngày … tháng … năm …)'], ['ngay_nua_thu_viec', 'Hết ½ thời gian thử việc'], ['nguoi_dai_dien_in_hoa', 'NGƯỜI ĐẠI DIỆN (in hoa)'],
  ['so_hd', 'Số hợp đồng'], ['loai_hd', 'Loại hợp đồng'], ['thoi_han', 'Thời hạn hợp đồng'], ['ngay_ky', 'Ngày ký'],
  ['ngay_ky_ngay', 'Ngày ký – ngày'], ['ngay_ky_thang', 'Ngày ký – tháng'], ['ngay_ky_nam', 'Ngày ký – năm'],
  ['tu_ngay', 'Từ ngày'], ['tu_ngay_ngay', 'Từ ngày – ngày'], ['tu_ngay_thang', 'Từ ngày – tháng'], ['tu_ngay_nam', 'Từ ngày – năm'],
  ['den_ngay', 'Đến ngày'], ['den_ngay_ngay', 'Đến ngày – ngày'], ['den_ngay_thang', 'Đến ngày – tháng'], ['den_ngay_nam', 'Đến ngày – năm'],
  ['phong_ban', 'Phòng ban / bộ phận'], ['chuc_danh', 'Chức danh / vị trí'], ['dia_diem_lam_viec', 'Địa điểm làm việc'], ['thoi_gio_lam_viec', 'Thời giờ làm việc'],
  ['luong_co_ban', 'Mức lương'], ['luong_bang_chu', 'Lương bằng chữ'], ['phu_cap', 'Phụ cấp'], ['phu_cap_bang_chu', 'Phụ cấp bằng chữ'],
  ['luong_bhxh', 'Lương đóng BHXH'], ['tong_thu_nhap', 'Tổng thu nhập'], ['tong_thu_nhap_bang_chu', 'Tổng thu nhập bằng chữ'], ['ghi_chu', 'Ghi chú'],
];
const LABEL2KEY = new Map();
const nrm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
FIELDS.forEach(([k, l]) => { LABEL2KEY.set(nrm(l), k); LABEL2KEY.set(k, k); });
// tên trường trộn thư hay dùng trong mẫu Word (MERGEFIELD)
const ALIAS = {
  'stt': 'stt', 'ma cong ty': 'ma_cong_ty', 'ngay thang nam hd': 'ngay_ky_chu', 'ten don vi': 'cong_ty', 'ten cong ty': 'cong_ty', 'dia chi': 'dia_chi_cong_ty',
  'ma so thue': 'mst_cong_ty', 'ten nguoi ky hd': 'nguoi_dai_dien', 'nguoi dai dien': 'nguoi_dai_dien', 'tham quyen ky quyet dinh': 'chuc_vu_dai_dien', 'chuc vu nguoi ky': 'chuc_vu_dai_dien',
  'ho va ten': 'ho_ten', 'ho ten': 'ho_ten', 'ngay sinh': 'ngay_sinh', 'ho khau thuong tru': 'thuong_tru', 'hktt': 'thuong_tru', 'cho o hien nay': 'tam_tru',
  'so cmt': 'so_cccd', 'so cmnd': 'so_cccd', 'so cccd': 'so_cccd', 'ngay cap': 'ngay_cap_cccd', 'noi cap': 'noi_cap_cccd', 'chuc danh': 'chuc_danh',
  'phong ban': 'phong_ban', 'dia diem lam viec': 'dia_diem_lam_viec', 'gioi tinh': 'gioi_tinh', 'dien thoai': 'dien_thoai', 'so dien thoai': 'dien_thoai',
  'muc luong': 'luong_co_ban', 'luong co ban': 'luong_co_ban', 'luong': 'luong_co_ban', 'bang chu': 'luong_bang_chu', 'phu cap': 'phu_cap', 'loai hop dong': 'loai_hd',
  'thoi han': 'thoi_han', 'tu ngay': 'tu_ngay', 'den ngay': 'den_ngay', 'so hd': 'so_hd', 'so hop dong': 'so_hd', 'quoc tich': 'quoc_tich', 'dan toc': 'dan_toc',
  'trinh do': 'trinh_do', 'so tai khoan': 'so_tai_khoan', 'ngan hang': 'ngan_hang', 'ma so thue ca nhan': 'mst', 'que quan': 'que_quan',
};
Object.entries(ALIAS).forEach(([a, k]) => LABEL2KEY.set(a, k));

/* ---------- Số tiền bằng chữ ---------- */
const DIGIT = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
function read3(n, full) {
  const h = Math.floor(n / 100); const t = Math.floor((n % 100) / 10); const u = n % 10;
  const out = [];
  if (full || h) out.push(`${DIGIT[h]} trăm`);
  if (t > 1) out.push(`${DIGIT[t]} mươi`); else if (t === 1) out.push('mười'); else if (u && (full || h)) out.push('linh');
  if (u) out.push(t > 1 && u === 1 ? 'mốt' : t >= 1 && u === 5 ? 'lăm' : t > 1 && u === 4 ? 'tư' : DIGIT[u]);
  return out.join(' ');
}
function moneyWords(v) {
  let n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return n === 0 ? 'Không đồng' : '';
  const units = ['', ' nghìn', ' triệu', ' tỷ', ' nghìn tỷ', ' triệu tỷ'];
  const parts = [];
  let i = 0;
  while (n > 0) { parts.unshift([n % 1000, i]); n = Math.floor(n / 1000); i++; }
  const words = parts.map(([g, u], idx) => (g ? read3(g, idx > 0) + units[u] : '')).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1) + ' đồng';
}
const money = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('vi-VN'));
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/** Bổ sung các trường suy ra (in hoa, ngày tách ngày/tháng/năm, tiền bằng chữ) */
function expandValues(v) {
  const o = { ...v };
  const dateParts = (k) => { const s = o[k]; if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return; const [y, m, d] = s.slice(0, 10).split('-'); o[`${k}_ngay`] = d; o[`${k}_thang`] = m; o[`${k}_nam`] = y; o[k] = `${d}/${m}/${y}`; };
  ['ngay_ky', 'tu_ngay', 'den_ngay'].forEach(dateParts);
  ['ngay_sinh', 'ngay_cap_cccd'].forEach((k) => { if (o[k] && /^\d{4}-/.test(o[k])) o[k] = dmy(o[k]); });
  if (o.ngay_ky_ngay) o.ngay_ky_chu = o.ngay_ky_chu || `${o.ngay_ky_ngay} tháng ${o.ngay_ky_thang} năm ${o.ngay_ky_nam}`;
  if (!o.nam_ky && o.ngay_ky_nam) o.nam_ky = o.ngay_ky_nam;
  if (v.tu_ngay && v.den_ngay && /^\d{4}-/.test(v.tu_ngay) && /^\d{4}-/.test(v.den_ngay)) {
    const a = new Date(v.tu_ngay + 'T00:00:00'); const b = new Date(v.den_ngay + 'T00:00:00');
    const mid = new Date(a.getTime() + Math.floor((b - a) / 2 / 86400000) * 86400000);
    o.ngay_nua_thu_viec = `${String(mid.getDate()).padStart(2, '0')}/${String(mid.getMonth() + 1).padStart(2, '0')}/${mid.getFullYear()}`;
  }
  if (o.nguoi_dai_dien) o.nguoi_dai_dien_in_hoa = o.nguoi_dai_dien.toUpperCase();
  if (!o.so_hd && o.stt) o.so_hd = `${o.stt}/${o.nam_ky || ''}`;
  if (o.ho_ten) o.ho_ten_in_hoa = o.ho_ten.toUpperCase();
  if (o.cong_ty) o.cong_ty_in_hoa = o.cong_ty.toUpperCase();
  if (!o.ong_ba && o.gioi_tinh) o.ong_ba = /n[uữ]/i.test(o.gioi_tinh) ? 'Bà' : 'Ông';
  for (const [k, w] of [['luong_co_ban', 'luong_bang_chu'], ['phu_cap', 'phu_cap_bang_chu'], ['tong_thu_nhap', 'tong_thu_nhap_bang_chu']]) {
    if (o[k] !== undefined && o[k] !== null && o[k] !== '' && !Number.isNaN(Number(o[k]))) { if (!o[w]) o[w] = moneyWords(o[k]); o[k] = money(o[k]); }
  }
  if (o.luong_bhxh !== undefined && o.luong_bhxh !== '' && !Number.isNaN(Number(o.luong_bhxh))) o.luong_bhxh = money(o.luong_bhxh);
  if (!o.den_ngay && o.loai_hd && /không xác định/i.test(o.loai_hd)) o.den_ngay = 'Không xác định thời hạn';
  return o;
}

/* ---------- Word: thao tác trên từng đoạn (w:p), xử lý trường bị Word cắt thành nhiều run ---------- */
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function eachParagraph(xml, fn) {
  let pi = -1; // thứ tự đoạn (kể cả đoạn trống)
  return xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => {
    pi++;
    const nodes = [];
    const re = /<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:t\/>/g;
    let m;
    while ((m = re.exec(p))) nodes.push({ start: m.index, end: re.lastIndex, text: unesc(m[1] || '') });
    if (!nodes.length) return p;
    const full = nodes.map((n) => n.text).join('');
    const spans = fn(full, pi); // [{start, end, text}]
    if (!spans || !spans.length) return p;
    // phân bổ lại chữ cho từng node
    const owner = []; nodes.forEach((n, i) => { for (let k = 0; k < n.text.length; k++) owner.push(i); });
    const out = nodes.map(() => '');
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    let pos = 0;
    for (const s of sorted) {
      for (; pos < s.start; pos++) out[owner[pos]] += full[pos];
      out[owner[Math.min(s.start, full.length - 1)] ?? 0] += s.text;
      pos = Math.max(pos, s.end);
    }
    for (; pos < full.length; pos++) out[owner[pos]] += full[pos];
    let res = ''; let last = 0;
    nodes.forEach((n, i) => { res += p.slice(last, n.start) + `<w:t xml:space="preserve">${esc(out[i])}</w:t>`; last = n.end; });
    return res + p.slice(last);
  });
}

const PH = /\{\{\s*([^{}]+?)\s*\}\}|«([^»]+)»/g;
const keyOf = (raw) => LABEL2KEY.get(raw.trim()) || LABEL2KEY.get(nrm(raw)) || LABEL2KEY.get(nrm(raw).replace(/_/g, ' ').replace(/\s+/g, ' ').trim()) || nrm(raw).replace(/[^a-z0-9]+/g, '_');

/** Bỏ mã trường trộn thư (MERGEFIELD) của Word, chỉ giữ chữ «TÊN» để thay bằng dữ liệu */
function stripMergeFields(xml, opts = {}) {
  const runs = [...xml.matchAll(/<w:r(?: [^>]*)?>[\s\S]*?<\/w:r>/g)];
  const edits = []; let st = null;
  for (const m of runs) {
    const r = m[0];
    if (/w:fldCharType="begin"/.test(r)) { st = { begin: m, instr: '', instrRuns: [], sep: null, result: [] }; continue; }
    if (!st) continue;
    const it = r.match(/<w:instrText[^>]*>([\s\S]*?)<\/w:instrText>/);
    if (it && !st.sep) { st.instr += it[1]; st.instrRuns.push(m); continue; }
    if (/w:fldCharType="separate"/.test(r)) { st.sep = m; continue; }
    if (/w:fldCharType="end"/.test(r)) {
      const mf = unesc(st.instr).match(/MERGEFIELD\s+("?)([^"\\]+?)\1(\s|\\|$)/);
      if (mf) {
        const src = opts.placeholder && st.result.length ? st.result[0][0] : st.begin[0];
        const rpr = (src.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
        const ph = `<w:r>${rpr}<w:t xml:space="preserve">«${esc(mf[2].trim())}»</w:t></w:r>`;
        // placeholder: bỏ cả chữ kết quả cũ của trường (dữ liệu mẫu) → «TÊN_TRƯỜNG» để trộn dữ liệu mới
        for (const x of [st.begin, ...st.instrRuns, ...(st.sep ? [st.sep] : []), ...(opts.placeholder ? st.result : [])]) edits.push([x.index, x.index + x[0].length, '']);
        edits.push([m.index, m.index + m[0].length, st.sep && !opts.placeholder ? '' : ph]);
      }
      st = null;
      continue;
    }
    if (st.sep) st.result.push(m);
  }
  edits.sort((a, b) => b[0] - a[0]);
  for (const [a, b, t] of edits) xml = xml.slice(0, a) + t + xml.slice(b);
  return xml.replace(/<w:fldSimple [^>]*w:instr="\s*MERGEFIELD\s+(?:&quot;)?([^"&\\]+?)(?:&quot;)?(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/w:fldSimple>/g,
    (all, name, inner) => (opts.placeholder ? `<w:r>${(inner.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0]}<w:t xml:space="preserve">«${name.trim()}»</w:t></w:r>` : inner));
}

/** Tên trường trộn thư trong mẫu (MERGEFIELD của Word, «TÊN» hoặc {{TÊN}}) – giữ nguyên chữ */
function mergeNames(buf) {
  const zip = new AdmZip(buf);
  const names = new Set();
  for (const e of docxParts(zip)) eachParagraph(stripMergeFields(e.getData().toString('utf8'), { placeholder: true }), (t) => { for (const m of t.matchAll(PH)) names.add((m[1] || m[2]).trim()); return null; });
  return [...names];
}
const hasMergeFields = (buf) => { const zip = new AdmZip(buf); return docxParts(zip).some((e) => /MERGEFIELD|«[^»]+»/.test(e.getData().toString('utf8'))); };
/** Trộn thư: thay mọi trường bằng resolve(tên) – giữ định dạng chữ của trường */
function mergeDocx(buf, resolve) {
  const zip = new AdmZip(buf);
  for (const e of docxParts(zip)) {
    const xml = eachParagraph(stripMergeFields(e.getData().toString('utf8'), { placeholder: true }), (t) => [...t.matchAll(PH)].map((m) => {
      const val = resolve((m[1] || m[2]).trim());
      return { start: m.index, end: m.index + m[0].length, text: val == null ? '' : String(val) };
    }));
    zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  }
  return zip.toBuffer();
}

function docxParts(zip) {
  return zip.getEntries().filter((e) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(e.entryName));
}
function docxFields(buf) {
  const zip = new AdmZip(buf);
  const keys = new Set();
  for (const e of docxParts(zip)) eachParagraph(stripMergeFields(e.getData().toString('utf8')), (t) => { for (const m of t.matchAll(PH)) keys.add(keyOf(m[1] || m[2])); return null; });
  return [...keys];
}
function fillDocx(buf, values) {
  const v = expandValues(values);
  const zip = new AdmZip(buf);
  for (const e of docxParts(zip)) {
    const xml = eachParagraph(stripMergeFields(e.getData().toString('utf8')), (t) => [...t.matchAll(PH)].map((m) => {
      const k = keyOf(m[1] || m[2]);
      const val = v[k];
      return { start: m.index, end: m.index + m[0].length, text: val == null || val === '' ? '…………' : String(val) };
    }));
    zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  }
  return zip.toBuffer();
}

/* ---------- Biến hợp đồng mẫu (đã điền sẵn 1 người, hoặc còn "……") thành mẫu có trường ---------- */
// [regex nhãn (đứng trước dấu ":"), khóa bên người lao động, khóa bên công ty]
const LV = [
  [/người đại diện(?: là)?(?: ông\/bà| ông \(bà\)| ông| bà)?|đại diện(?: là)?(?: ông\/bà| ông| bà)?/iu, 'nguoi_dai_dien', 'nguoi_dai_dien'],
  [/tên tổ chức|tên công ty|tên đơn vị|người sử dụng lao động/iu, 'cong_ty', 'cong_ty'],
  [/chức vụ(?: \([^)]*\))?/iu, 'chuc_danh', 'chuc_vu_dai_dien'],
  [/địa chỉ(?: trụ sở)?/iu, 'thuong_tru', 'dia_chi_cong_ty'],
  [/mã số thuế(?: cá nhân)?|mst/iu, 'mst', 'mst_cong_ty'],
  [/số điện thoại(?: liên hệ)?|điện thoại(?: liên hệ)?/iu, 'dien_thoai', 'dien_thoai_cong_ty'],
  [/ông \(bà\)|ông\/bà|họ và tên|họ tên|ông|bà/iu, 'ho_ten', null],
  [/ngày sinh|sinh ngày|ngày, tháng, năm sinh/iu, 'ngay_sinh'], [/nơi sinh/iu, 'noi_sinh'], [/quê quán|nguyên quán/iu, 'que_quan'],
  [/quốc tịch/iu, 'quoc_tich', null], [/dân tộc/iu, 'dan_toc'], [/tôn giáo/iu, 'ton_giao'], [/giới tính/iu, 'gioi_tinh'],
  [/hộ khẩu thường trú|địa chỉ thường trú|hktt|thường trú|nơi cư trú/iu, 'thuong_tru'],
  [/chỗ ở hiện nay|chỗ ở hiện tại|địa chỉ tạm trú|tạm trú|nơi ở hiện nay|địa chỉ liên hệ/iu, 'tam_tru'],
  [/số cmnd\/cccd|số cccd\/cmnd|số cccd|số cmnd|cmnd\/cccd|căn cước công dân(?: số)?|số định danh(?: cá nhân)?/iu, 'so_cccd'],
  [/ngày cấp|cấp ngày/iu, 'ngay_cap_cccd'], [/nơi cấp/iu, 'noi_cap_cccd'],
  [/trình độ chuyên môn|trình độ(?: đào tạo)?/iu, 'trinh_do'], [/nơi đào tạo|trường đào tạo/iu, 'noi_dao_tao'], [/chuyên ngành/iu, 'chuyen_nganh'],
  [/số tài khoản|stk/iu, 'so_tai_khoan'], [/tại ngân hàng|ngân hàng/iu, 'ngan_hang'], [/số sổ bhxh|số bhxh/iu, 'so_bhxh'],
  [/loại hợp đồng(?: lao động)?/iu, 'loai_hd'], [/thời hạn hợp đồng|thời gian thử việc|thời gian học việc/iu, 'thoi_han'],
  [/địa điểm làm việc|nơi làm việc/iu, 'dia_diem_lam_viec'],
  [/phòng\s*\/\s*ban(?:\s*\/\s*đơn vị)?|phòng ban(?:\s*\/\s*đơn vị)?|bộ phận làm việc/iu, 'phong_ban'],
  [/chức danh(?: chuyên môn)?(?: \([^)]*\))?|vị trí công việc|vị trí công tác/iu, 'chuc_danh'],
  [/phụ cấp(?: chức vụ| trách nhiệm)?/iu, 'phu_cap'],
  [/lương cơ bản|mức lương cơ bản|mức lương chính|lương chính/iu, 'luong_co_ban'],
];
const LV_RE = new RegExp(`(^|[\\s\\-+•(;,.])(${LV.map(([r]) => r.source).join('|')})\\s*:`, 'giu');
const FILLER = /^[\s.…_:]*$/;
const DATE = String.raw`\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{4}|[.…_]{2,}`;

function labelKey(label, side) {
  for (const [re, kB, kA] of LV) {
    const full = new RegExp(`^(?:${re.source})$`, 'iu');
    if (full.test(label.trim())) return side === 'A' ? (kA === undefined ? kB : kA) : kB;
  }
  return null;
}

function autoTemplateDocx(buf) {
  const zip = new AdmZip(buf);
  const samples = {};
  let side = null;
  const parts = docxParts(zip);
  // lượt 1: theo nhãn
  for (const e of parts) {
    const xml = eachParagraph(stripMergeFields(e.getData().toString('utf8')), (t) => {
      const n = nrm(t);
      if (/^(i\.?\s*)?(nguoi su dung lao dong|ben a\b|ben su dung)/.test(n) || /^nguoi su dung lao dong/.test(n)) side = 'A';
      if (/^(ii\.?\s*)?(nguoi lao dong|ben b\b)/.test(n)) side = 'B';
      const spans = [];
      const used = (a, b) => spans.some((s) => a < s.end && b > s.start);
      const add = (a, b, key, val, ins) => { if ((a < b || (ins && a === b)) && !spans.some((x) => (a < x.end && b > x.start) || (a === b && x.start === a))) { spans.push({ start: a, end: b, text: `{{${key}}}` }); if (val && !FILLER.test(val) && !samples[key]) samples[key] = val.trim(); } };
      const hasPH = /\{\{|«/.test(t);
      // số hợp đồng: "Số: 12/2023/HĐLĐ-ABC"
      let m = t.match(/^(\s*Số\s*:\s*)([^/]*?)\s*\/\s*(\d{4}|[.…_]+)\s*\/\s*(H[ĐD][A-ZĐa-zđ]*)\s*-\s*(.+?)\s*$/u);
      if (m && !hasPH) {
        const i1 = m[1].length; add(i1, i1 + m[2].length, 'stt', m[2], true);
        const i2 = t.indexOf(m[3], i1 + m[2].length); add(i2, i2 + m[3].length, 'nam_ky', m[3]);
        const i3 = t.lastIndexOf(m[5]); add(i3, i3 + m[5].length, 'ma_cong_ty', m[5]);
        if (!samples._prefix) samples._prefix = m[4];
      }
      // "ngày 25 tháng 10 năm 2023" (ngày ký)
      for (const d of t.matchAll(/(?<!sinh\s)(?<!cấp\s)ngày\s+(\d{1,2}|[.…_]+)\s+tháng\s+(\d{1,2}|[.…_]+)\s+năm\s+(\d{4}|[.…_]+)/giu)) {
        if (/(sinh|cấp)\s*$/iu.test(t.slice(0, d.index))) continue;
        let p = d.index + d[0].indexOf(d[1], 5); add(p, p + d[1].length, 'ngay_ky_ngay', d[1]);
        p = d.index + d[0].lastIndexOf(d[2], d[0].indexOf('năm')); add(p, p + d[2].length, 'ngay_ky_thang', d[2]);
        p = d.index + d[0].lastIndexOf(d[3]); add(p, p + d[3].length, 'ngay_ky_nam', d[3]);
      }
      // từ ngày … đến (hết) ngày …
      for (const d of t.matchAll(new RegExp(`(từ ngày|kể từ ngày)\\s*(${DATE})`, 'giu'))) { const p = d.index + d[0].lastIndexOf(d[2]); add(p, p + d[2].length, 'tu_ngay', d[2]); }
      for (const d of t.matchAll(new RegExp(`(đến hết ngày|đến ngày|tới ngày)\\s*(${DATE})`, 'giu'))) {
        const p = d.index + d[0].lastIndexOf(d[2]); add(p, p + d[2].length, /½|một nửa|\(1\/2\)|\s1\/2\s/.test(t) ? 'ngay_nua_thu_viec' : 'den_ngay', d[2]);
      }
      // lương: "Lương cơ bản: 7.000.000 vnd/tháng (Bảy triệu đồng/tháng)" / "(Bằng chữ: …)"
      m = t.match(/(lương cơ bản|mức lương[^:]*|lương chính|tiền lương)\s*:\s*([\d.,]{4,}|[.…_]{3,})/iu);
      if (m) {
        const p = m.index + m[0].lastIndexOf(m[2]); add(p, p + m[2].length, 'luong_co_ban', m[2]);
        const w = t.slice(p).match(/\((?:bằng chữ\s*:\s*)?([^()]*?)(\s*\/\s*tháng)?\s*\)/iu);
        if (w && w[1].trim()) { const q = p + w.index + w[0].indexOf(w[1]); add(q, q + w[1].length, 'luong_bang_chu', w[1]); }
      }
      // nhãn: giá trị (đến nhãn kế tiếp)
      const labs = [...t.matchAll(LV_RE)].map((x) => ({ label: x[2], at: x.index + x[1].length, after: x.index + x[0].length }));
      labs.forEach((l, i) => {
        const key = labelKey(l.label, side);
        if (!key) return;
        if (key === 'ho_ten' && side === 'A') return;
        const end0 = i + 1 < labs.length ? labs[i + 1].at : t.length;
        let a = l.after; while (a < end0 && /\s/.test(t[a])) a++;
        let b = end0; while (b > a && /[\s,;]/.test(t[b - 1])) b--;
        let val = t.slice(a, b);
        const cut = val.search(/,\s*(từ|kể từ|đến)\s+ngày/iu);
        if (cut >= 0) { b = a + cut; val = t.slice(a, b); }
        if (!val) {
          if (key === 'luong_co_ban' && !hasPH) spans.push({ start: a, end: a, text: '{{luong_co_ban}} đồng/tháng (Bằng chữ: {{luong_bang_chu}})' });
          else if (key === 'phu_cap' && !hasPH) spans.push({ start: a, end: a, text: '{{phu_cap}}' });
          return;
        }
        if (hasPH && !FILLER.test(val)) return;      // đoạn đã có trường trộn thư: chỉ thay chỗ "……"
        if (/\{\{|«/.test(val)) return;
        if (key === 'ho_ten' && /^(ông|bà)$/iu.test(l.label.trim())) spans.push({ start: l.at, end: l.at + l.label.length, text: '{{ong_ba}}' });
        let vb = b; if (!FILLER.test(val) && /\.$/.test(val) && key !== 'ma_cong_ty') vb = b - 1;
        add(a, vb, key, t.slice(a, vb));
      });
      return spans;
    });
    zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  }
  // lượt 2: các chỗ khác lặp lại cùng giá trị (tên công ty ở đầu trang, tên ký ở cuối…)
  const rep = [];
  for (const [k, v] of Object.entries(samples)) {
    if (!['cong_ty', 'ho_ten', 'nguoi_dai_dien'].includes(k) || !v || v.length < 5) continue;
    rep.push([v, k]); rep.push([v.toUpperCase(), ['cong_ty', 'ho_ten', 'nguoi_dai_dien'].includes(k) ? `${k}_in_hoa` : k]);
    if (k === 'cong_ty') rep.push([v.toUpperCase(), 'cong_ty_in_hoa']);
  }
  rep.sort((a, b) => b[0].length - a[0].length);
  if (rep.length) {
    for (const e of parts) {
      const xml = eachParagraph(e.getData().toString('utf8'), (t) => {
        const spans = [];
        for (const [v, k] of rep) {
          let i = t.indexOf(v);
          while (i >= 0) {
            const inPH = (t.lastIndexOf('{{', i) > t.lastIndexOf('}}', i));
            if (!inPH && !spans.some((s) => i < s.end && i + v.length > s.start)) spans.push({ start: i, end: i + v.length, text: `{{${k}}}` });
            i = t.indexOf(v, i + v.length);
          }
        }
        return spans;
      });
      zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
    }
  }
  const out = zip.toBuffer();
  return { buffer: out, fields: docxFields(out), samples };
}

/** .doc (Word cũ) -> .docx: dùng LibreOffice nếu có, không thì Microsoft Word trên Windows */
async function docToDocx(buf) {
  const os = require('os'); const fs = require('fs'); const path = require('path'); const { execFile } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc2docx-'));
  const src = path.join(dir, 'in.doc'); const dst = path.join(dir, 'in.docx');
  fs.writeFileSync(src, buf);
  const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 90000, windowsHide: true }, (err) => ok(!err)));
  try {
    const sofs = process.platform === 'win32'
      ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe', 'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe', 'soffice']
      : ['soffice', 'libreoffice'];
    for (const s of sofs) {
      if (fs.existsSync(dst)) break;
      await run(s, ['--headless', '--convert-to', 'docx', '--outdir', dir, src]);
    }
    if (!fs.existsSync(dst) && process.platform === 'win32') {
      const ps = `$w = New-Object -ComObject Word.Application; $w.Visible = $false; $d = $w.Documents.Open('${src}', $false, $true); $d.SaveAs2('${dst}', 16); $d.Close(); $w.Quit()`;
      await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps]);
    }
    if (!fs.existsSync(dst)) throw Object.assign(new Error('Không chuyển được file .doc: anh mở file bằng Word → Lưu thành (Save As) .docx rồi tải lại'), { status: 400 });
    return fs.readFileSync(dst);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* ---------- Excel ---------- */
async function xlsxFields(buf) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const keys = new Set();
  wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => { const t = cellStr(c); for (const m of t.matchAll(PH)) keys.add(keyOf(m[1] || m[2])); })));
  return [...keys];
}
function cellStr(c) {
  const v = c.value;
  if (v && typeof v === 'object' && v.richText) return v.richText.map((x) => x.text).join('');
  return typeof v === 'string' ? v : '';
}
async function fillXlsx(buf, values) {
  const v = expandValues(values);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => {
    const t = cellStr(c);
    if (!t || !PH.test(t)) { PH.lastIndex = 0; return; }
    PH.lastIndex = 0;
    const out = t.replace(PH, (_, a, b) => { const val = v[keyOf(a || b)]; return val == null || val === '' ? '…………' : String(val); });
    c.value = out;
  })));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { eachParagraph, mergeNames, hasMergeFields, mergeDocx, FIELDS, fillDocx, docxFields, autoTemplateDocx, docToDocx, fillXlsx, xlsxFields, moneyWords, expandValues, nrm, stripMergeFields };
