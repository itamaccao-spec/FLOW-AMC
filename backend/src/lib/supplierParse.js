/**
 * Tách thông tin nhà cung cấp từ đoạn văn bản dán vào (email, Zalo, Word, Excel, chữ ký email…)
 *  - Dạng "Nhãn: giá trị" / "Nhãn<Tab>giá trị" / nhãn ở dòng trên, giá trị ở dòng dưới
 *  - Dạng bảng copy từ Excel (dòng tiêu đề + dòng giá trị, cách nhau Tab)
 *  - Không có nhãn: tự nhận MST, email, SĐT, STK, ngân hàng, tên "Công ty …"
 */
const { extractFromText } = require('./textExtract');

const low = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

// thứ tự quan trọng: nhãn cụ thể trước nhãn chung
const LABELS = [
  ['bank_account', /^(so\s*tai\s*khoan|so\s*tk|stk|tai\s*khoan\s*so|tk\s*so|account\s*(no|number)?|a\/c|so\s*tai\s*khoan\s*ngan\s*hang|tai\s*khoan(\s*ngan\s*hang)?)\b/],
  ['account_holder', /^(chu\s*tai\s*khoan|ten\s*tai\s*khoan|ten\s*tk|chu\s*tk|nguoi\s*thu\s*huong|don\s*vi\s*thu\s*huong|account\s*name|beneficiary)\b/],
  ['bank_name', /^(tai\s*ngan\s*hang|ngan\s*hang|ten\s*ngan\s*hang|mo\s*tai|bank(\s*name)?|nh)\b/],
  ['tax_code', /^(ma\s*so\s*thue|mst|ma\s*so\s*doanh\s*nghiep|msdn|tax\s*(code|id)|ma\s*thue)\b/],
  ['contact_name', /^(nguoi\s*lien\s*he|lien\s*he|nguoi\s*dai\s*dien|dai\s*dien|contact(\s*person)?|nguoi\s*phu\s*trach|ho\s*ten|ho\s*va\s*ten)\b/],
  ['email', /^(e-?mail|mail|thu\s*dien\s*tu)\b/],
  ['phone', /^(dien\s*thoai|so\s*dien\s*thoai|sdt|dt|tel|phone|hotline|di\s*dong|mobile|zalo)\b/],
  ['address', /^(dia\s*chi(\s*tru\s*so|\s*xuat\s*hoa\s*don|\s*dkkd)?|tru\s*so(\s*chinh)?|address|dc)\b/],
  ['code', /^(ma\s*ncc|ma\s*nha\s*cung\s*cap|ma\s*khach\s*hang|ma\s*kh|supplier\s*code)\b/],
  ['name', /^(ten\s*cong\s*ty|ten\s*doanh\s*nghiep|ten\s*don\s*vi|ten\s*ncc|ten\s*nha\s*cung\s*cap|nha\s*cung\s*cap|don\s*vi\s*ban(\s*hang)?|ben\s*ban|nguoi\s*ban(\s*hang)?|cong\s*ty|don\s*vi|company(\s*name)?|ten\s*khach\s*hang|ten)\b/],
];
const labelOf = (s, strict = false) => {
  const l = low(s).replace(/^[\s\-•*·+>\d.)]+/, '').trim();
  for (const [k, re] of LABELS) {
    const m = re.exec(l);
    if (m && (!strict || l.replace(/[^a-z0-9]/g, '').length - m[0].replace(/[^a-z0-9]/g, '').length <= 4)) return { key: k, len: m[0].length };
  }
  return null;
};
const PHONE_RE = /(?<![\d])(?:\+84|0)(?:[\s.]?\d){9,10}(?![\d])/;
const looksPhone = (v) => { const d = String(v).replace(/[\s.()-]/g, '').replace(/^\+84/, '0'); return /^(0[35789]\d{8}|02\d{9}|1[89]00\d{4,6})$/.test(d); };
const clean = (v) => String(v || '').replace(/^[\s:：\-–=|]+/, '').replace(/\s+/g, ' ').replace(/[;,.\s]+$/, '').trim();

/** Cắt phần nhãn (giữ dấu tiếng Việt của giá trị) */
function splitLabel(line) {
  const m = /^\s*[-•*·+>]?\s*([^:：\t]{1,45}?)\s*(?:[:：\t]|\s-\s|\s=\s)\s*(.*)$/.exec(line);
  if (m) {
    const lb = labelOf(m[1]);
    if (lb && low(m[1]).replace(/[^a-z]/g, '').length <= 30) return { key: lb.key, value: m[2] };
  }
  // "MST 0101234567" (không có dấu :)
  const lb = labelOf(line);
  if (lb && ['tax_code', 'bank_account', 'phone', 'email'].includes(lb.key)) {
    const rest = line.replace(/^\s*[-•*·+>]?\s*/, '');
    const n = low(rest);
    // map độ dài nhãn chuẩn hóa về chuỗi gốc (cùng số ký tự vì NFD + bỏ dấu giữ nguyên số ký tự cơ sở)
    return { key: lb.key, value: rest.slice(lb.len), approx: n.length === rest.length };
  }
  if (lb && !/[:：\t]/.test(line) && low(line).replace(/[^a-z ]/g, '').trim().length <= lb.len + 1) return { key: lb.key, value: '' }; // nhãn đứng một mình
  return null;
}

function normalize(out) {
  if (out.tax_code) { const m = /\d{10}(?:-\d{3})?/.exec(out.tax_code.replace(/[\s.]/g, '')); out.tax_code = m ? m[0] : null; }
  if (out.bank_account) {
    const v = out.bank_account;
    const m = /\d[\d\s.-]{4,24}\d/.exec(v);
    if (m && !out.bank_name) {
      const rest = clean(v.slice(m.index + m[0].length).replace(/^\s*(t[aạ]i|-|–|,)\s*/i, ''));
      if (rest.length > 2) out.bank_name = rest;
    }
    out.bank_account = m ? m[0].replace(/[\s.-]/g, '') : null;
  }
  if (out.bank_name) out.bank_name = clean(out.bank_name.replace(/^t[aạ]i\s*/i, '')).slice(0, 255);
  if (out.email) { const m = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(out.email); out.email = m ? m[0].toLowerCase() : null; }
  if (out.phone) {
    const m = /(\+?84|0)[\d\s.()-]{8,14}\d/.exec(out.phone);
    out.phone = m ? m[0].replace(/[\s.()-]/g, '').replace(/^\+?84/, '0') : clean(out.phone).slice(0, 50);
  }
  for (const k of ['name', 'address', 'contact_name', 'account_holder', 'code']) if (out[k]) out[k] = clean(out[k]).slice(0, 255);
  if (out.name) out.name = out.name.replace(/\s*[-–(]?\s*(mst|ma so thue)\b.*$/i, '');
  Object.keys(out).forEach((k) => { if (!out[k]) delete out[k]; });
  return out;
}

function parseSupplierText(text) {
  const raw = String(text || '').replace(/\r/g, '').replace(/ /g, ' ');
  const lines = raw.split('\n').map((s) => s.replace(/\s+$/, '')).filter((s) => s.trim());
  const out = {};
  const put = (k, v) => { if (v && v.trim() && !out[k]) out[k] = v.trim(); };

  // 1. Bảng Excel: dòng tiêu đề có nhiều cột là nhãn, dòng sau là giá trị
  for (let i = 0; i < lines.length - 1; i++) {
    const head = lines[i].split('\t');
    if (head.length < 2) continue;
    const keys = head.map((h) => labelOf(h, true)?.key || null);
    const nonEmpty = head.filter((h) => h.trim()).length;
    if (keys.filter(Boolean).length < 2 || keys.filter(Boolean).length < nonEmpty - 1) continue;
    const vals = lines[i + 1].split('\t');
    keys.forEach((k, j) => k && put(k, vals[j] || ''));
    lines.splice(i, 2); i--;
  }

  // 2. Nhãn: giá trị / nhãn dòng trên – giá trị dòng dưới
  for (let i = 0; i < lines.length; i++) {
    const s = splitLabel(lines[i]);
    if (!s) continue;
    let v = s.value;
    if (!clean(v) && i + 1 < lines.length && !splitLabel(lines[i + 1])) { v = lines[i + 1]; i++; }
    // một dòng có nhiều cặp: "MST: 0101 - ĐT: 0903…"
    const parts = v.split(/\s+[-–|;]\s+|\s{3,}|\t/);
    put(s.key, parts[0]);
    parts.slice(1).forEach((p) => { const q = splitLabel(p); if (q) put(q.key, q.value); else if (looksPhone(p)) put('phone', p); });
  }

  // 3. Không nhãn: tự nhận dạng
  if (!out.email) { const m = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(raw); if (m) out.email = m[0]; }
  if (!out.tax_code) { const m = /(?<![\d])(\d{10}(?:-\d{3})?)(?![\d])/.exec(raw.replace(/(\d)[ .](?=\d{3}\b)/g, '$1')); if (m && !/^0[35789]\d{8}$/.test(m[1])) out.tax_code = m[1]; }
  if (!out.phone) {
    for (const m of raw.matchAll(new RegExp(PHONE_RE.source, 'g'))) { if (looksPhone(m[0])) { out.phone = m[0]; break; } }
  }
  if (!out.name) {
    const l = lines.find((x) => /^\s*(c[ôo]ng\s*ty|cty|ctcp|doanh\s*nghi[ệe]p|h[ộo]\s*kinh\s*doanh|chi\s*nh[áa]nh)\b/i.test(x));
    if (l) out.name = l;
  }
  const ex = extractFromText(raw);
  if (!out.bank_account && ex.bank_account) out.bank_account = ex.bank_account;
  if (!out.bank_name && ex.bank_name) out.bank_name = ex.bank_name;
  if (!out.name && ex.seller_name) out.name = ex.seller_name;
  if (out.account_holder && !out.name && /c[ôo]ng\s*ty|cty/i.test(out.account_holder)) out.name = out.account_holder;
  normalize(out);
  return out;
}

module.exports = { parseSupplierText };
