/**
 * Đọc HÓA ĐƠN ĐIỆN TỬ dạng PDF (bản thể hiện) và file Word (.docx).
 * Trả về cùng cấu trúc với parseInvoiceXml() để dùng chung importInvoice() -> tự tạo nhà cung cấp, công ty, khoản nợ.
 */
const AdmZip = require('adm-zip');

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const low = (s) => strip(s).toLowerCase();
const money = (s) => {
  const m = /(\d{1,3}(?:[.,]\d{3})+|\d{4,})/.exec(String(s || ''));
  return m ? parseInt(m[1].replace(/[.,]/g, ''), 10) : null;
};

/* ---------- "Ba triệu sáu trăm ngàn đồng" -> 3600000 ---------- */
const DIG = { khong: 0, mot: 1, mo: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10, linh: 0, le: 0 };
function wordsToNumber(text) {
  const w = low(text).replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
  let total = 0, group = 0, cur = 0, any = false;
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    if (t === 'muoi' || t === 'muoi') { cur = (cur || 1) * 10; any = true; continue; }
    if (t === 'tram') { cur = (cur || 1) * 100; group += cur; cur = 0; any = true; continue; }
    if (t === 'nghin' || t === 'ngan') { group += cur; total += (group || 1) * 1000; group = 0; cur = 0; any = true; continue; }
    if (t === 'trieu') { group += cur; total += (group || 1) * 1e6; group = 0; cur = 0; any = true; continue; }
    if (t === 'ty') { group += cur; total = (total + (group || 1)) * 1e9; group = 0; cur = 0; any = true; continue; }
    if (t in DIG) {
      const d = DIG[t];
      if (cur >= 10 && cur % 10 === 0) cur += d; else cur = cur * 1 + d;
      any = true;
      continue;
    }
    if (t === 'dong' || t === 'chan' || t === 'vnd') break;
  }
  const n = total + group + cur;
  return any && n > 0 ? n : null;
}

/* ---------- Tách nhãn/giá trị ---------- */
const LABEL_WORDS = /(don vi ban|ten nguoi ban|nguoi ban|seller|ma so thue|tax code|dia chi|address|dien thoai|tel|fax|website|email|so tai khoan|bank account|ngan hang|bank name|ho ten nguoi mua|ten don vi|ten nguoi mua|buyer|hinh thuc thanh toan|payment|ghi chu|ma so dvqhns|so dinh danh|ma khach hang|dong tien|ky hieu|serial|so\s*\(no|^so$)/;
const isLabel = (line) => {
  const i = line.indexOf(':');
  return i > 0 && i < 70 && LABEL_WORDS.test(low(line.slice(0, i)).replace(/\s+/g, ' ').trim());
};

/** Lấy giá trị của nhãn đầu tiên khớp `re` trong khoảng dòng [from, to) */
function valueOf(lines, re, from = 0, to = lines.length) {
  let found = null;
  for (let i = from; i < to; i++) {
    const L = low(lines[i]);
    const m = re.exec(L);
    if (!m) continue;
    const colon = lines[i].indexOf(':', m.index);
    if (colon < 0) continue;
    let rest = lines[i].slice(colon + 1).trim();
    // "Số tài khoản:Ngân hàng:" -> phần sau là một nhãn khác => giá trị rỗng
    if (rest && isLabel(rest)) { found = ''; continue; }
    if (rest) return rest;
    const next = lines[i + 1];
    if (next !== undefined && !isLabel(next) && i + 1 < to) return next.trim();
    found = '';
  }
  return found;
}

function parseInvoiceText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const joined = lines.join('\n');
  const L = low(joined);

  const sIdx = lines.findIndex((x) => /^(don vi ban hang|ten nguoi ban|nguoi ban hang|ten don vi ban|seller)/.test(low(x)));
  let bIdx = lines.findIndex((x, i) => i > sIdx && /^(ho ten nguoi mua|ten don vi|ten nguoi mua|nguoi mua hang|don vi mua|buyer)/.test(low(x)));
  if (bIdx < 0) bIdx = lines.length;
  const tIdx = lines.findIndex((x, i) => i > bIdx && /^(stt|hinh thuc thanh toan)/.test(low(x)));
  const bEnd = tIdx > 0 ? tIdx : Math.min(bIdx + 12, lines.length);

  const seller = {
    name: sIdx >= 0 ? valueOf(lines, /(don vi ban hang|ten nguoi ban|nguoi ban hang|ten don vi ban|seller)/, sIdx, sIdx + 2) : null,
    tax_code: (valueOf(lines, /(ma so thue|tax code)/, Math.max(sIdx, 0), bIdx) || '').replace(/[^\d-]/g, ''),
    address: valueOf(lines, /(dia chi|address)/, Math.max(sIdx, 0), bIdx) || '',
    bank_account: (valueOf(lines, /(so tai khoan|bank account)/, Math.max(sIdx, 0), bIdx) || '').replace(/[^\d]/g, ''),
    bank_name: valueOf(lines, /(ngan hang|bank name)/, Math.max(sIdx, 0), bIdx) || '',
    phone: '', email: '',
  };
  const buyerName = valueOf(lines, /(ten don vi|ten nguoi mua|don vi mua|buyer)/, bIdx, bEnd)
    || valueOf(lines, /(ho ten nguoi mua)/, bIdx, bEnd);
  const buyer = {
    name: buyerName || '',
    tax_code: (valueOf(lines, /(ma so thue|tax code)/, bIdx, bEnd) || '').replace(/[^\d-]/g, ''),
    address: valueOf(lines, /(dia chi|address)/, bIdx, bEnd) || '',
  };

  // Ký hiệu & số
  const series = (/\b([1-6][CK]\d{2}[A-Z]{2,4})\b/.exec(joined) || [])[1] || '';
  const flat = joined.replace(/\n/g, ' ');
  const numM = /(?:^|\s)S[ốo]\s*(?:\(No\.?\))?\s*:\s*0*(\d{1,8})\b/i.exec(flat) || /\bNo\.?\s*:\s*0*(\d{1,8})\b/i.exec(flat);
  const number = numM ? numM[1] : '';

  // Ngày lập
  const dm = /ngay\s*(?:\(date\))?\s*(\d{1,2})\s*thang\s*(?:\(month\))?\s*(\d{1,2})\s*nam\s*(?:\(year\))?\s*(\d{4})/.exec(L.replace(/\n/g, ' '));
  const date = dm ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : '';

  // Tổng tiền: từ "Số tiền viết bằng chữ" (chính xác nhất) đối chiếu với số trong văn bản
  const wordsLine = lines.find((x) => /so tien (viet )?bang chu|in words/.test(low(x)));
  const fromWords = wordsLine ? wordsToNumber(wordsLine.slice(wordsLine.indexOf(':') + 1)) : null;
  const nums = [...joined.matchAll(/\d{1,3}(?:[.,]\d{3})+/g)].map((m) => parseInt(m[0].replace(/[.,]/g, ''), 10));
  let total = null;
  const tLine = lines.findIndex((x) => /tong cong tien thanh toan|tong tien thanh toan|total payment|tong cong thanh toan/.test(low(x)));
  if (tLine >= 0) total = money(lines[tLine].slice(lines[tLine].lastIndexOf(':') + 1)) || money(lines[tLine + 1]);
  if (fromWords && nums.includes(fromWords)) total = fromWords;
  if (!total) total = fromWords || (nums.length ? Math.max(...nums) : null);
  const vatLine = lines.find((x) => /tien thue gtgt|vat amount|tong tien thue/.test(low(x)));
  const vat = vatLine ? money(vatLine.slice(vatLine.lastIndexOf(':') + 1)) : null;

  // Hàng hóa: dòng đầu tiên của bảng (bắt đầu bằng "1" + chữ)
  const items = [];
  const hIdx = lines.findIndex((x) => /ten hang hoa/.test(low(x)));
  if (hIdx >= 0) {
    for (let i = hIdx + 1; i < Math.min(hIdx + 30, lines.length); i++) {
      const m = /^1\s*([A-ZÀ-Ỹa-zà-ỹĐđ].{3,}?)(?:\s*(?:Gói|Cái|Bộ|Chiếc|Thuê bao|Tháng|Lần|Kg|Hộp|Thùng|Người|Năm|Ngày|Gio|Giờ|Mét)(?=\d|\s|$)|\s*\d[\d.,]{2,}|$)/.exec(lines[i]);
      if (m && !/^\d+$/.test(m[1])) {
        let name = m[1].trim();
        // tên hàng xuống dòng (Viettel): ghép các dòng chữ tiếp theo
        for (let k = i + 1; k < Math.min(i + 4, lines.length) && !/^\d/.test(lines[k]) && /[a-zà-ỹ]/i.test(lines[k]) && !/cong tien|tong/.test(low(lines[k])); k++) name += ` ${lines[k]}`;
        items.push({ name: name.replace(/\s+/g, ' ').slice(0, 300), kind: '1' });
        break;
      }
    }
  }
  if (!items.length) {
    const t = lines.findIndex((x) => /^1\s*$/.test(x));
    if (t >= 0 && lines[t + 1] && /[a-z]/i.test(lines[t + 1])) {
      let name = lines[t + 1];
      for (let k = t + 2; k < Math.min(t + 8, lines.length); k++) {
        const x = lines[k];
        const rest = x.replace(/^(G[óo]i|C[áa]i|B[ộo]|Chi[ếe]c|Thu[êe] bao|Th[áa]ng|L[ầa]n|Kg|H[ộo]p|Th[ùu]ng|M[ée]t)/i, '');
        if (/^[\d.,%\s]+$/.test(rest) || /c[ộo]ng ti[ềe]n|t[ổo]ng/i.test(x)) break;
        name += ` ${x}`;
      }
      items.push({ name: name.replace(/\s+/g, ' ').slice(0, 300), kind: '1' });
    }
  }

  const lookup = (/(?:ma tra cuu|lookup code|ma so bi mat|ma cua co quan thue)[^:]*:\s*([A-Z0-9]{6,40})/i.exec(strip(flat)) || [])[1] || null;

  return {
    type: (/hoa don gia tri gia tang/.test(L) ? 'Hóa đơn giá trị gia tăng' : /hoa don ban hang/.test(L) ? 'Hóa đơn bán hàng' : 'Hóa đơn'),
    form: series.charAt(0), series, number, date, currency: 'VND', rate: 1, is_related: false, related_note: null,
    seller, buyer, items, subtotal: null, vat, total, paid_on_invoice: false, lookup_code: lookup,
  };
}

/** Văn bản trong file Word .docx */
function docxText(buffer) {
  const zip = new AdmZip(buffer);
  const xml = zip.readAsText('word/document.xml', 'utf8');
  if (!xml) throw new Error('Không đọc được file Word');
  return xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

module.exports = { parseInvoiceText, wordsToNumber, docxText };
