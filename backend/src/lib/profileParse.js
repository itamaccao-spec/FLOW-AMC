/**
 * Đọc hồ sơ nhân viên đã scan (sơ yếu lý lịch, CCCD, đơn xin việc, phiếu thông tin nhân sự…)
 * -> tự điền các trường hồ sơ. Văn bản lấy từ OCR (ảnh) / lớp chữ PDF / Word.
 */
const { toDate } = require('./fastwork');

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** Lấy giá trị sau nhãn (cùng dòng, sau dấu : hoặc khoảng trắng) – nhãn so khớp không dấu */
const STOP = ['gioi tinh', 'ngay sinh', 'sinh ngay', 'ngay cap', 'noi cap', 'ton giao', 'dan toc', 'quoc tich', 'email', 'e-mail', 'dien thoai', 'so dien thoai',
  'so cccd', 'so cmnd', 'tai ngan hang', 'chuc vu', 'chuc danh', 'ma so thue', 'tinh trang hon nhan', 'noi sinh', 'que quan', 'sex', 'date of birth', 'nationality'];
function cutStop(val) {
  const sv = strip(val);
  let pos = sv.length;
  for (const w of STOP) { const k = sv.indexOf(w, 1); if (k > 0 && k < pos && /[^a-z]/.test(sv[k - 1] || ' ')) pos = k; }
  return pos < sv.length ? sliceStripped(val, pos) : val;
}
function sliceStripped(raw, pos) { let out = ''; let k = 0; for (const ch of raw) { if (k >= pos) break; out += ch; k += strip(ch).length; } return out; }
function grab(lines, labels, { maxLen = 120, next = true } = {}) {
  const res = labels.map((l) => new RegExp(`(^|[^a-z])(${l})\\s*(\\([^)]*\\))?\\s*[:：.]?\\s*`, 'i'));
  for (const re of res) for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const s = strip(raw);
    {
      const m = s.match(re);
      if (!m) continue;
      // cắt đúng vị trí trên chuỗi gốc (độ dài không đổi sau khi bỏ dấu tổ hợp vì đã normalize NFD->bỏ dấu; dùng tỉ lệ ký tự)
      const idx = m.index + m[0].length;
      let val = cutAt(raw, s, idx).trim();
      val = val.replace(/^[:：.\-–\s/]+/, '').replace(/\s{2,}.*/, (x) => (x.length > 40 ? '' : x)).trim();
      // bỏ nhãn tiếng Anh song ngữ trên CCCD: "Full name:"
      val = val.replace(/^(full name|date of birth|sex|nationality|place of origin|place of residence|no\.?)\s*[:：]?\s*/i, '').trim();
      val = cutStop(val).replace(/[\s,;:–-]+$/, '').trim();
      if (!val && next && lines[i + 1]) val = lines[i + 1].replace(/^(full name|date of birth|sex|nationality|place of origin|place of residence)\s*[:：]?\s*/i, '').trim();
      if (val) return val.slice(0, maxLen);
    }
  }
  return null;
}
/** vị trí trong chuỗi gốc tương ứng vị trí idx trong chuỗi đã bỏ dấu */
function cutAt(raw, stripped, idx) {
  let out = ''; let k = 0;
  for (const ch of raw) {
    const len = strip(ch).length;
    if (k >= idx) out += ch;
    k += len;
  }
  return out;
}

const EDU = [['tien si', 'Tiến sĩ'], ['thac si', 'Thạc sĩ'], ['dai hoc', 'Đại học'], ['cu nhan', 'Đại học'], ['ky su', 'Đại học'], ['cao dang', 'Cao đẳng'],
  ['trung cap', 'Trung cấp'], ['so cap', 'Sơ cấp'], ['12/12', 'THPT'], ['thpt', 'THPT'], ['pho thong trung hoc', 'THPT']];

function parseProfileText(text) {
  const T = String(text || '').replace(/\r/g, '').replace(/[|]/g, ' ');
  const lines = T.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const S = strip(T);
  const f = {};
  const set = (k, v) => { if (v != null && v !== '' && f[k] == null) f[k] = v; };

  // --- Họ tên ---
  let name = grab(lines, ['ho va ten khai sinh', 'ho va ten', 'ho ten', 'ho, chu dem va ten', 'ten nhan vien', 'ten ung vien'], { maxLen: 60 });
  if (name) {
    name = name.split(/\s(?:nam|nu|gioi tinh|sinh ngay|ngay sinh)\b/i)[0].replace(/[^A-Za-zÀ-ỹĐđ\s]/g, '').replace(/\s+/g, ' ').trim();
    if (name.split(' ').length >= 2 && name.length <= 50) {
      // viết hoa kiểu tên riêng
      set('full_name', name.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()));
    }
  }
  // không có nhãn: lấy dòng VIẾT HOA 2–5 chữ trông giống họ tên (vd "DƯƠNG THỊ THU HIỀN")
  if (!f.full_name) {
    const BAD = /(cong hoa|doc lap|so yeu|ly lich|can cuoc|cong dan|hop dong|viet nam|tu do|hanh phuc|chu nghia|thong tin|bo cong an|cuc canh sat|cong ty|tap doan|phong|ban |giay|don xin|xac nhan|ho so)/;
    const SUR = /^(nguyen|tran|le|pham|hoang|huynh|phan|vu|vo|dang|bui|do|ho|ngo|duong|ly|dinh|trinh|mai|cao|lam|luong|ta|chu|kieu|ha|quach|tong|thai|doan|la|van|giang|luu|khuc|tang|nghiem|vuong|trieu|thach|hua|ong|lai|au|lo|mac|che|phung|kim|nong|son|bach|tieu|diep|quan|nham|dam|cu|an|ung|trac|tu)\s/;
    const cand = lines.slice(0, 60).map((l) => l.replace(/[^A-Za-zÀ-ỹĐđ\s]/g, ' ').replace(/\s+/g, ' ').trim())
      .find((l) => l.length >= 6 && l.length <= 40 && l === l.toUpperCase() && /^\S+( \S+){1,4}$/.test(l) && !BAD.test(strip(l)) && SUR.test(strip(l) + ' '));
    if (cand) set('full_name', cand.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()));
  }
  // --- CCCD ---
  const idLabel = grab(lines, ['so cccd', 'can cuoc cong dan', 'so dinh danh ca nhan', 'so dinh danh', 'cmnd/cccd', 'so cmnd', 'chung minh nhan dan', 'so/no'], { maxLen: 40, next: false });
  const idFrom = (s) => { const m = String(s || '').replace(/[\s.]/g, '').match(/(?<!\d)(\d{12}|\d{9})(?!\d)/); return m ? m[1] : null; };
  set('id_number', idFrom(idLabel) || (T.match(/(?<!\d)0\d{11}(?!\d)/) || [])[0] || null);

  // --- Ngày ---
  const dateIn = (s) => { const m = String(s || '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})/); return m ? toDate(`${m[1]}/${m[2]}/${m[3]}`) : null; };
  set('birth_date', dateIn(grab(lines, ['ngay, thang, nam sinh', 'ngay thang nam sinh', 'ngay sinh', 'sinh ngay', 'date of birth'], { maxLen: 40 })));
  set('id_issue_date', dateIn(grab(lines, ['ngay cap', 'cap ngay', 'date of issue'], { maxLen: 40 })));
  set('id_expiry_date', dateIn(grab(lines, ['co gia tri den', 'gia tri den', 'date of expiry'], { maxLen: 40 })));
  set('hire_date', dateIn(grab(lines, ['ngay vao lam', 'ngay bat dau lam viec', 'ngay tuyen dung', 'ngay nhan viec'], { maxLen: 40 })));

  // --- Giới tính ---
  const g = strip(grab(lines, ['gioi tinh', 'sex'], { maxLen: 20 }) || '');
  if (/^nu|\bnu\b|female/.test(g)) set('gender', 'female'); else if (/^nam|\bnam\b|male/.test(g)) set('gender', 'male');

  // --- Địa chỉ & thông tin cá nhân ---
  set('hometown', grab(lines, ['que quan', 'nguyen quan', 'place of origin'], { maxLen: 200 }));
  set('birth_place', grab(lines, ['noi sinh', 'noi dang ky khai sinh'], { maxLen: 200 }));
  set('permanent_address', grab(lines, ['noi thuong tru', 'dia chi thuong tru', 'ho khau thuong tru', 'thuong tru', 'place of residence', 'noi cu tru'], { maxLen: 300 }));
  set('current_address', grab(lines, ['cho o hien nay', 'cho o hien tai', 'dia chi tam tru', 'noi o hien nay', 'dia chi lien he', 'dia chi hien tai'], { maxLen: 300 }));
  set('id_issue_place', grab(lines, ['noi cap', 'cap tai'], { maxLen: 120, next: false }));
  set('ethnicity', (grab(lines, ['dan toc'], { maxLen: 30, next: false }) || '').split(/\s(?:ton giao|quoc tich)/i)[0] || null);
  set('religion', (grab(lines, ['ton giao'], { maxLen: 30, next: false }) || '').split(/\s(?:dan toc|quoc tich)/i)[0] || null);
  set('nationality', (grab(lines, ['quoc tich', 'nationality'], { maxLen: 30, next: false }) || '').split(/\s(?:dan toc|ton giao)/i)[0] || null);
  const mar = strip(grab(lines, ['tinh trang hon nhan', 'hon nhan'], { maxLen: 30, next: false }) || '');
  if (mar) set('marital_status', /ket hon|co gia dinh|da co/.test(mar) ? 'Đã kết hôn' : /ly hon/.test(mar) ? 'Đã ly hôn' : /doc than|chua/.test(mar) ? 'Độc thân' : null);

  // --- Liên hệ ---
  const phone = T.replace(/(\d)[ .](?=\d)/g, '$1').match(/(?<!\d)(?:\+?84|0)(?:3|5|7|8|9)\d{8}(?!\d)/);
  if (phone) set('phone', phone[0].replace(/^\+?84/, '0'));
  const email = T.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (email) set('personal_email', email[0]);

  // --- Học vấn ---
  const eduRaw = grab(lines, ['trinh do chuyen mon', 'trinh do dao tao', 'trinh do hoc van', 'trinh do van hoa', 'hoc van', 'bang cap', 'trinh do'], { maxLen: 120 });
  const eduS = strip(eduRaw || '') || S;
  const e = EDU.find(([k]) => strip(eduRaw || '').includes(k)) || (eduRaw ? null : EDU.find(([k]) => k.length > 4 && eduS.includes(k)));
  set('education_level', e ? e[1] : eduRaw);
  set('major', grab(lines, ['chuyen nganh dao tao', 'chuyen nganh', 'nganh hoc', 'nganh dao tao'], { maxLen: 120 }));
  set('school', grab(lines, ['truong dao tao', 'noi dao tao', 'ten truong', 'tot nghiep truong', 'truong'], { maxLen: 160, next: false }));
  set('political_theory', grab(lines, ['ly luan chinh tri'], { maxLen: 60, next: false }));

  // --- Thuế, BH, ngân hàng ---
  const tax = grab(lines, ['ma so thue ca nhan', 'ma so thue', 'mst'], { maxLen: 30, next: false });
  if (tax) set('personal_tax_code', (tax.replace(/\s/g, '').match(/\d{10}(-\d{3})?/) || [])[0] || null);
  const bh = grab(lines, ['so so bhxh', 'so so bao hiem xa hoi', 'ma so bhxh', 'so bhxh'], { maxLen: 30, next: false });
  if (bh) set('social_insurance_no', (bh.replace(/\s/g, '').match(/\d{10}/) || [])[0] || null);
  const stk = grab(lines, ['so tai khoan', 'stk'], { maxLen: 40, next: false });
  if (stk) set('bank_account', (stk.replace(/[\s.-]/g, '').match(/\d{6,20}/) || [])[0] || null);
  const bank = grab(lines, ['tai ngan hang', 'ngan hang'], { maxLen: 80, next: false });
  if (bank) set('bank_name', bank.replace(/^[:\s]+/, ''));

  // --- Công việc ---
  set('position', grab(lines, ['chuc danh', 'chuc vu', 'vi tri ung tuyen', 'vi tri cong viec', 'vi tri du tuyen', 'cong viec'], { maxLen: 80, next: false }));
  const dep = grab(lines, ['phong ban', 'bo phan cong tac', 'bo phan', 'phong/ban'], { maxLen: 80, next: false });
  if (dep && /^(phong|ban|bo phan|to |xuong|phan xuong|du an|nha may|van phong|chi nhanh|doi |trung tam|khoi)/.test(strip(dep))) set('department_name', dep);
  const comp = grab(lines, ['don vi cong tac', 'ten cong ty', 'cong ty', 'noi lam viec', 'don vi'], { maxLen: 160, next: false });
  if (comp) set('company_name', /^(cong ty|ctcp|cty|tap doan)/i.test(strip(comp)) || /cong ty|tap doan/i.test(strip(comp)) ? comp : comp);

  return f;
}

module.exports = { parseProfileText, strip };
