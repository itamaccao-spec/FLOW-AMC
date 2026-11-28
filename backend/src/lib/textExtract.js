/**
 * Trích thông tin thanh toán từ VĂN BẢN TỰ DO:
 *  - nội dung anh tự gõ / dán từ email, Zalo
 *  - chữ đọc được từ ảnh chụp (OCR) hoặc từ file PDF
 * Ví dụ: "An Phát đề nghị thanh toán HĐ 33689 ngày 11/8/2025, số tiền 6.890.000đ,
 *         STK 1220413217 BIDV Hà Thành, cho Indochina Build"
 */
const path = require('path');

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const low = (s) => strip(s).toLowerCase();

const BANKS = [
  ['vietcombank', 'Vietcombank'], ['vcb', 'Vietcombank'], ['ngoai thuong', 'Vietcombank'], ['bidv', 'BIDV'], ['dau tu va phat trien', 'BIDV'],
  ['vietinbank', 'VietinBank'], ['cong thuong', 'VietinBank'], ['agribank', 'Agribank'], ['nong nghiep', 'Agribank'],
  ['techcombank', 'Techcombank'], ['tcb', 'Techcombank'], ['mbbank', 'MB'], ['mb bank', 'MB'], ['quan doi', 'MB'], ['acb', 'ACB'], ['a chau', 'ACB'],
  ['vpbank', 'VPBank'], ['viet nam thinh vuong', 'VPBank'], ['sacombank', 'Sacombank'], ['sai gon thuong tin', 'Sacombank'], ['tpbank', 'TPBank'], ['tien phong', 'TPBank'],
  ['vib', 'VIB'], ['quoc te', 'VIB'], ['shb', 'SHB'], ['sai gon - ha noi', 'SHB'], ['hdbank', 'HDBank'], ['ocb', 'OCB'], ['phuong dong', 'OCB'],
  ['msb', 'MSB'], ['hang hai', 'MSB'], ['seabank', 'SeABank'], ['dong nam a', 'SeABank'], ['eximbank', 'Eximbank'], ['lpbank', 'LPBank'],
  ['lienvietpostbank', 'LPBank'], ['buu dien lien viet', 'LPBank'], ['ncb', 'NCB'], ['quoc dan', 'NCB'], ['abbank', 'ABBank'], ['an binh', 'ABBank'],
  ['bac a', 'Bac A Bank'], ['nam a', 'Nam A Bank'], ['kienlongbank', 'KienlongBank'], ['pvcombank', 'PVcomBank'], ['scb', 'SCB'], ['baovietbank', 'BaoViet Bank'],
  ['shinhan', 'Shinhan Bank'], ['woori', 'Woori Bank'], ['cake', 'CAKE'], ['timo', 'Timo'],
];

/** "6.890.000" | "6,890,000" | "6890000" | "6.890.000đ" | "6,89 triệu" -> 6890000 */
function parseMoney(s) {
  const t = low(s).replace(/\s+/g, ' ').trim();
  const m = /(\d+(?:[.,]\d+)?)\s*(ty|trieu|tr\b|nghin|ngan|k\b)/.exec(t);
  if (m) {
    const n = parseFloat(m[1].replace(',', '.'));
    const mul = { ty: 1e9, trieu: 1e6, tr: 1e6, nghin: 1e3, ngan: 1e3, k: 1e3 }[m[2].trim()];
    return Math.round(n * mul);
  }
  const d = /(\d{1,3}(?:[.,\s]\d{3})+|\d{4,})/.exec(t);
  if (!d) return null;
  return parseInt(d[1].replace(/[.,\s]/g, ''), 10) || null;
}

const parseDate = (s) => {
  const m = /(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})/.exec(s || '')
    || /ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/.exec(low(s));
  if (!m) return null;
  const [d, mo, y] = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Lấy giá trị sau nhãn trên cùng dòng: "Số tài khoản: 1220413217" */
function after(lines, re) {
  for (const line of lines) {
    const l = low(line);
    const m = re.exec(l);
    if (!m) continue;
    let rest = line.slice(m.index + m[0].length).replace(/^[\s:.\-–=]+/, '').trim();
    if (rest) return rest;
  }
  return null;
}

const companyRe = /((?:c[ôo]ng\s*ty|cty|chi\s*nh[áa]nh|nh[àa]\s*m[áa]y|doanh\s*nghi[ệe]p|h[ộo]\s*kinh\s*doanh)[^\n,;:()]{4,120})/gi;
const cleanCompany = (s) => s.replace(/\s+(xin|tr[âa]n trọng|k[íi]nh|đ[ềe] ngh[ịi]|vừa|gửi|mst|m[ãa] s[ốo]).*$/i, '').replace(/[.\s]+$/, '').trim();

/**
 * @param {string} text
 * @param {object} ctx  { companies:[{id,name,tax_code}], suppliers:[{id,name,tax_code,bank_account}] }
 */
function extractFromText(text, ctx = {}) {
  const raw = String(text || '').replace(/\r/g, '');
  const lines = raw.split('\n').map((x) => x.trim()).filter(Boolean);
  const L = low(raw);
  const out = {};

  // MST (10 hoặc 10-3 số) – lấy tất cả để còn phân biệt bên mua/bên bán
  const taxes = [...raw.matchAll(/(?:m[ãa]\s*s[ốo]\s*thu[ếe]|mst|tax\s*code)\s*[:.]?\s*(\d[\d\s]{8,12}\d(?:-\d{3})?)/gi)].map((m) => m[1].replace(/\s/g, ''));

  // Số hóa đơn
  const inv = /(?:h[oó][aá]\s*[đd][ơo]n|h[đd]|invoice)\s*(?:gtgt|vat|[đd]i[ệe]n\s*t[ửu])?\s*(?:s[ốo]|no\.?|#)?\s*[:.]?\s*(?:s[ốo]\s*[:.]?\s*)?(\d{1,8})\b/i.exec(raw);
  if (inv) out.invoice_no = inv[1].replace(/^0+(?=\d)/, '');
  const series = /(?:k[ýy]\s*hi[ệe]u|serial)\s*[:.]?\s*([0-9]?[A-Z]\d{2}[A-Z]{2,4})/i.exec(raw);
  if (series) out.invoice_series = series[1].toUpperCase();

  // Ngày: ưu tiên ngày đứng gần chữ "hóa đơn"/"ngày"
  const dateNear = inv ? parseDate(raw.slice(inv.index, inv.index + 80)) : null;
  out.invoice_date = dateNear || parseDate(raw);

  // Số tiền: sau các nhãn tiền; nếu không có lấy số tiền lớn nhất có dạng tiền
  const moneyLabels = /(t[ổo]ng\s*(c[ộo]ng\s*)?ti[ềe]n\s*thanh\s*to[áa]n|t[ổo]ng\s*thanh\s*to[áa]n|s[ốo]\s*ti[ềe]n\s*(đ[ềe]\s*ngh[ịi]|thanh\s*to[áa]n|c[ầa]n\s*thanh\s*to[áa]n)?|th[àa]nh\s*ti[ềe]n|c[ộo]ng\s*ti[ềe]n|t[ổo]ng\s*ti[ềe]n|total|amount)\s*[:.]?/i;
  for (const line of lines) {
    const m = moneyLabels.exec(line);
    if (!m) continue;
    const v = parseMoney(line.slice(m.index + m[0].length));
    if (v && v >= 1000 && !(out.amount && out.amount > v && /t[ổo]ng/i.test(m[0]) === false)) {
      if (!out.amount || /t[ổo]ng/i.test(m[0])) out.amount = v;
    }
  }
  if (!out.amount) {
    const cands = [...raw.matchAll(/(\d{1,3}(?:[.,]\d{3}){1,4})\s*(?:đ|đồng|vnd|vnđ|d\b)?/gi)].map((m) => parseMoney(m[1])).filter((v) => v >= 10000);
    if (cands.length) out.amount = Math.max(...cands);
  }

  // Tài khoản ngân hàng
  const acc = /(?:s[ốo]\s*t[àa]i\s*kho[ảa]n|stk|s[ốo]\s*tk|account\s*(?:no|number)?|tk)\s*[:.]?\s*(\d[\d\s.-]{5,22}\d)/i.exec(raw);
  if (acc) out.bank_account = acc[1].replace(/[\s.-]/g, '');
  let bankLine = after(lines, /(?:t[aạ]i\s*)?(?:ng[âa]n\s*h[àa]ng|\bnh\b)\s*[:.]?/);
  for (const [k, name] of BANKS) {
    const re = new RegExp(`\\b${k}\\b`);
    if (re.test(L)) {
      // Tìm chi nhánh trên dòng gốc (giữ nguyên dấu tiếng Việt)
      let branch = null;
      const line = lines.find((ln) => re.test(low(ln)));
      if (line) {
        const map = [];
        let n = '';
        [...line].forEach((ch, i) => { const c = low(ch); for (const x of c) { n += x; map.push(i); } });
        const br = new RegExp(`${k}.{0,60}?(?:chi\\s*nhanh|\\bcn\\b)\\s*[:.]?\\s*([a-z ]{3,30}[a-z])`).exec(n);
        if (br) {
          const st = br.index + br[0].length - br[1].length;
          branch = [...line].slice(map[st], map[st + br[1].length - 1] + 1).join('').trim();
        }
      }
      out.bank_name = bankLine && low(bankLine).includes(k) ? bankLine.replace(/\s+/g, ' ').slice(0, 120) : (branch ? `${name} - CN ${branch}` : name);
      break;
    }
  }
  if (!out.bank_name && bankLine) out.bank_name = bankLine.slice(0, 120);
  if (out.bank_name) out.bank_name = out.bank_name.replace(/^t[aạ]i\s*(ng[âa]n\s*h[àa]ng|nh)\s*:?\s*/i, '').replace(/[.\s]+$/, '').trim();

  // Người thụ hưởng / người bán
  const ben = after(lines, /chuyen\s*(?:tien\s*)?cho(?:\s*don\s*vi)?|(?:ng[ưu][ờo]i|[đd][ơo]n\s*v[ịi])\s*th[ụu]\s*h[ưu][ởo]ng|t[êe]n\s*t[àa]i\s*kho[ảa]n|ch[ủu]\s*t[àa]i\s*kho[ảa]n|b[êe]n\s*b[áa]n|đ[ơo]n\s*v[ịi]\s*b[áa]n|ng[ưu][ờo]i\s*b[áa]n|seller/);
  if (ben) out.seller_name = cleanCompany(ben);
  const buyer = after(lines, /k[íi]nh\s*g[ửu]i|b[êe]n\s*mua|ng[ưu][ờo]i\s*mua|đ[ơo]n\s*v[ịi]\s*mua|t[êe]n\s*đ[ơo]n\s*v[ịi]|buyer/);
  if (buyer) out.buyer_name = cleanCompany(buyer).replace(/^(qu[ýy]\s*)/i, '');

  // Nội dung
  const content = after(lines, /n[ộo]i\s*dung(\s*thanh\s*to[áa]n)?|di[ễe]n\s*gi[ảa]i/);
  if (content) out.content = content.slice(0, 300);

  // --- Khớp với danh mục: MST / số TK / tên công ty xuất hiện trong văn bản ---
  const T = low(raw).replace(/\s+/g, ' ');
  const T2 = T.replace(/ /g, '');
  const nameIn = (name) => {
    const n = low(name).replace(/cong ty (co phan|cp|tnhh( mot thanh vien| mtv)?)|ctcp|cty|tnhh/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    return n.length >= 6 && (T.includes(n) || T2.includes(n.replace(/ /g, '')));
  };
  // Khớp tên tắt: cụm 2 từ "đặc trưng" của tên (bỏ các từ chung như thương mại, dịch vụ, Việt Nam...) có trong văn bản
  const GENERIC = new Set(['cong', 'ty', 'co', 'phan', 'tnhh', 'cp', 'ctcp', 'cty', 'mot', 'thanh', 'vien', 'mtv', 'thuong', 'mai', 'dich', 'vu',
    'viet', 'nam', 'xay', 'dung', 'dau', 'tu', 'phat', 'trien', 'san', 'xuat', 'va', 'tap', 'doan', 'chi', 'nhanh', 'ha', 'noi', 'tp', 'hcm']);
  const shortHit = (name) => {
    const w = low(name).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
    let best = 0;
    for (let i = 0; i < w.length - 1; i++) {
      const a = w[i]; const b = w[i + 1];
      if (GENERIC.has(a) && GENERIC.has(b)) continue;
      if ((a + b).length < 6) continue;
      const re = new RegExp(`\\b${a}\\s*${b}\\b`);
      if (re.test(T)) best = Math.max(best, (a + b).length);
    }
    return best;
  };
  const bestShort = (list) => {
    const scored = list.map((x) => [x, shortHit(x.name)]).filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1]);
    return scored.length && (scored.length === 1 || scored[0][1] > scored[1][1]) ? scored[0][0] : null;
  };
  const companies = ctx.companies || [];
  const suppliers = ctx.suppliers || [];
  out.company = companies.find((c) => c.tax_code && taxes.includes(c.tax_code))
    || (out.buyer_name && companies.find((c) => nameIn(c.name) && low(out.buyer_name).includes(low(c.name).split(' ').slice(-2).join(' '))))
    || companies.find((c) => nameIn(c.name)) || bestShort(companies) || null;
  out.supplier = suppliers.find((s) => s.tax_code && taxes.includes(s.tax_code))
    || suppliers.find((s) => out.bank_account && (s.bank_account || '').replace(/\s/g, '') === out.bank_account)
    || suppliers.find((s) => nameIn(s.name)) || bestShort(suppliers) || null;
  const sellerTax = taxes.find((t) => t !== out.company?.tax_code);
  if (sellerTax) out.seller_tax_code = sellerTax;
  if (out.company && !out.buyer_tax_code) out.buyer_tax_code = out.company.tax_code;
  if (!out.seller_name) {
    if (out.supplier) out.seller_name = out.supplier.name;
    else {
      const comps = [...raw.matchAll(companyRe)].map((m) => cleanCompany(m[1])).filter((n) => !out.company || !nameIn(n) || !low(n).includes(low(out.company.name).slice(-10)));
      const notBuyer = comps.find((n) => !companies.some((c) => low(n).includes(low(c.name).replace(/cong ty (co phan|cp) /, '').slice(0, 15))));
      if (notBuyer) out.seller_name = notBuyer;
    }
  }
  return out;
}

/* ---------- OCR ảnh (tiếng Việt), chạy hoàn toàn trên máy ---------- */
let workerPromise = null;
async function getWorker() {
  if (!workerPromise) {
    const { createWorker } = require('tesseract.js');
    workerPromise = createWorker(['vie', 'eng'], 1, {
      langPath: path.join(__dirname, '..', '..', 'data', 'tessdata'),
      cachePath: path.join(__dirname, '..', '..', 'data', 'tessdata'),
      gzip: false,
      logger: () => {},
    });
  }
  return workerPromise;
}
let idleTimer = null;
async function terminateOcr() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (workerPromise) { const w = await workerPromise; workerPromise = null; await w.terminate(); }
}
async function ocrImage(buffer) {
  const w = await getWorker();
  if (idleTimer) clearTimeout(idleTimer);
  try {
    const { data } = await w.recognize(buffer);
    return data.text || '';
  } finally {
    // Giải phóng bộ nhớ khi không dùng 3 phút
    idleTimer = setTimeout(() => { terminateOcr().catch(() => {}); }, 3 * 60 * 1000);
    idleTimer.unref();
  }
}

/* ---------- PDF có lớp chữ ---------- */
async function pdfText(buffer) {
  const pdf = require('pdf-parse/lib/pdf-parse.js');
  const r = await pdf(buffer);
  return r.text || '';
}

module.exports = { extractFromText, ocrImage, pdfText, parseMoney, parseDate, terminateOcr };
