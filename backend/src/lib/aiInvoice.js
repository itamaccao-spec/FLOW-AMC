/**
 * Đọc hóa đơn / biên lai mua công cụ AI (Claude, ChatGPT, Gemini, DeepSeek, Cursor…) từ văn bản PDF / email,
 * và xuất "Bảng kê các công cụ AI đã mua" theo đúng mẫu Excel (backend/data/mau-bang-ke-ai.xlsx).
 */
const path = require('path');
const ExcelJS = require('exceljs');

/* ---------------- nhận diện nhà cung cấp ---------------- */
const VENDORS = [
  { re: /anthropic|claude/i, tool: 'Claude', vendor: 'Anthropic, PBC', tax_mode: 'gross', tax_rate: 0.1 },
  { re: /openai|chatgpt/i, tool: 'ChatGPT', vendor: 'OpenAI OpCo, LLC', tax_mode: 'net', tax_rate: 0.1 },
  { re: /deepseek/i, tool: 'DeepSeek', vendor: 'DeepSeek', tax_mode: 'net', tax_rate: 0.06 },
  { re: /gemini|google one|google ai|google play|google digital/i, tool: 'Gemini', vendor: 'Google Digital Inc., qua Google Play', tax_mode: 'gross', tax_rate: 0.1 },
  { re: /cursor|anysphere/i, tool: 'Cursor', vendor: 'Anysphere, Inc.', tax_mode: 'net', tax_rate: 0 },
  { re: /perplexity/i, tool: 'Perplexity', vendor: 'Perplexity AI, Inc.', tax_mode: 'net', tax_rate: 0 },
  { re: /midjourney/i, tool: 'Midjourney', vendor: 'Midjourney Inc.', tax_mode: 'net', tax_rate: 0 },
  { re: /github copilot|github, inc/i, tool: 'GitHub Copilot', vendor: 'GitHub, Inc.', tax_mode: 'net', tax_rate: 0 },
  { re: /\bx\.ai\b|xai|grok/i, tool: 'Grok', vendor: 'X.AI LLC', tax_mode: 'net', tax_rate: 0 },
  { re: /microsoft|copilot pro/i, tool: 'Microsoft Copilot', vendor: 'Microsoft', tax_mode: 'net', tax_rate: 0.1 },
  { re: /canva/i, tool: 'Canva', vendor: 'Canva Pty Ltd', tax_mode: 'net', tax_rate: 0.1 },
  { re: /elevenlabs/i, tool: 'ElevenLabs', vendor: 'Eleven Labs Inc.', tax_mode: 'net', tax_rate: 0 },
  { re: /manus/i, tool: 'Manus', vendor: 'Manus', tax_mode: 'net', tax_rate: 0 },
];
const vendorOf = (text) => VENDORS.find((v) => v.re.test(text)) || null;

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
/** Ngày: "November 4, 2026" | "Nov 4, 2026" | "4 Nov 2026" | "04/11/2026" | "2026-11-04" | "4 thg 11, 2026" */
function parseDateAny(s) {
  if (!s) return null;
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].slice(0, 3).toLowerCase()])}-${pad(m[2])}`;
  m = /(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/.exec(s);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].slice(0, 3).toLowerCase()])}-${pad(m[1])}`;
  m = /(\d{1,2})\s*(?:thg|tháng)\s*(\d{1,2}),?\s*(\d{4})/i.exec(s);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = /(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}
/** Số tiền theo tiền tệ: USD "1,234.56" ; VND "475.000" / "475,000" */
function money(s, cur) {
  if (s == null) return null;
  let t = String(s).replace(/[^\d.,-]/g, '');
  if (!t) return null;
  if (cur === 'VND') return Number(t.replace(/[.,]/g, '')) || 0;
  if (/,\d{2}$/.test(t) && !/\.\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); // 1.234,56
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
const AMT = String.raw`(?:US\$|\$|₫|VND|USD|đ)?\s*(-?[\d][\d.,]*)\s*(?:₫|VND|USD|đ)?`;
/** Số tiền trên dòng bắt đầu bằng nhãn: lấy số CUỐI dòng (dòng thuế có thể ghi "10% on $166.67  $16.67") */
function find(text, labels) {
  const lines = text.split('\n');
  for (const l of labels) {
    const re = new RegExp(`^\\s*${l}\\b`, 'i');
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      let nums = lines[i].match(/-?\d[\d.,]*\d|\d/g) || [];
      nums = nums.filter((x) => !/^\d{1,2}$/.test(x) || /[$₫]/.test(lines[i]));
      const pct = (lines[i].match(/\d+(?:[.,]\d+)?\s*%/g) || []).map((x) => x.replace(/\s*%/, ''));
      nums = nums.filter((x) => !pct.includes(x));
      if (nums.length) return nums[nums.length - 1];
      const nx = (lines[i + 1] || '').match(/-?\d[\d.,]*\d/g); // số ở dòng dưới
      if (nx) return nx[nx.length - 1];
    }
  }
  return null;
}

/**
 * Đọc văn bản hóa đơn AI -> các trường của bảng kê.
 * @returns {{tool, vendor, plan, doc_no, pay_date, period_from, period_to, currency, qty, unit_price, tax_rate, tax_mode, tax, total, account_email, card, confidence}}
 */
function parseAiInvoice(text0, hint = {}) {
  const text = String(text0 || '').replace(/\r/g, '').replace(/[ \t ]+/g, ' ');
  const v = vendorOf(`${hint.from || ''} ${hint.subject || ''} ${text}`) || { tool: '', vendor: '', tax_mode: 'net', tax_rate: 0 };
  const currency = /₫|\bVND\b|VNĐ|\bđồng\b/i.test(text) && !/\$\s*\d/.test(text) ? 'VND' : /€/.test(text) ? 'EUR' : 'USD';
  const inv = /(?:invoice (?:number|no\.?|#)|số hóa đơn|mã hóa đơn)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,})/i.exec(text)?.[1];
  const rec = /(?:receipt (?:number|no\.?|#)|số biên lai)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,})/i.exec(text)?.[1];
  const ord = /(?:order (?:number|no\.?|id|#)|mã đơn hàng|số đơn hàng)\s*[:#]?\s*([A-Z0-9][A-Z0-9.\-]{5,})/i.exec(text)?.[1];
  const doc_no = [inv && `HĐ ${inv}`, rec && `BL ${rec}`, !inv && !rec && ord && `Đơn hàng ${ord}`].filter(Boolean).join('\n') || null;
  const dl = /(?:date paid|paid on|payment date|date of issue|invoice date|order date|date|ngày thanh toán|ngày đặt hàng|ngày)\s*[:]?\s*([^\n]{6,40})/i.exec(text);
  const pay_date = parseDateAny(dl?.[1]) || parseDateAny(text) || hint.date || null;
  // kỳ sử dụng: "Nov 4 – Dec 4, 2026" / "Nov 4, 2026 - Dec 4, 2026"
  let period_from = null; let period_to = null;
  const pm = /([A-Z][a-z]{2,8}\.? \d{1,2})(?:, (\d{4}))?\s*[–—-]\s*([A-Z][a-z]{2,8}\.? \d{1,2}),? (\d{4})/.exec(text);
  if (pm) { period_to = parseDateAny(`${pm[3]} ${pm[4]}`); period_from = parseDateAny(`${pm[1]} ${pm[2] || pm[4]}`); if (period_from > period_to) period_from = parseDateAny(`${pm[1]} ${Number(pm[4]) - 1}`); }
  const subtotal = money(find(text, ['subtotal', 'sub-total', 'tạm tính', 'thành tiền trước thuế', 'cộng tiền hàng']), currency);
  const totalS = money(find(text, ['amount paid', 'total paid', 'total due', 'total', 'tổng cộng', 'tổng thanh toán', 'tổng']), currency);
  const taxLine = /(?:tax|vat|gst|thuế(?: gtgt)?)[^\n]{0,60}?\(?\s*(\d{1,2}(?:[.,]\d+)?)\s*%/i.exec(text);
  const tax_rate = taxLine ? Number(taxLine[1].replace(',', '.')) / 100 : v.tax_rate;
  const taxAmt = money(find(text, ['(?:tax|vat|gst|thuế gtgt|thuế|tiền thuế)']), currency);
  // số lượng & đơn giá
  let qty = Number(/(?:\bqty\b|quantity|số lượng|sl)\s*[:]?\s*(\d{1,4})/i.exec(text)?.[1]) || 0;
  if (!qty) { const xm = /(\d{1,4})\s*[×x]\s*(?:US\$|\$|₫)?\s*[\d.,]+/.exec(text); if (xm) qty = Number(xm[1]); }
  if (!qty) { const sm = /(\d{1,4})\s*(?:seats?|chỗ|tài khoản|members?)/i.exec(text); if (sm) qty = Number(sm[1]); }
  qty = qty || 1;
  let total = totalS; let tax = taxAmt; let sub = subtotal;
  if (sub == null && total != null && tax != null) sub = +(total - tax).toFixed(2);
  if (sub == null && total != null) sub = v.tax_mode === 'gross' ? +(total * (1 - tax_rate)).toFixed(2) : +(total / (1 + tax_rate)).toFixed(2);
  if (tax == null && sub != null) tax = calcTax(sub, tax_rate, v.tax_mode, currency);
  if (total == null && sub != null) total = +(sub + tax).toFixed(2);
  const unit_price = sub != null ? +(sub / qty).toFixed(currency === 'VND' ? 0 : 2) : 0;
  // gói dịch vụ
  const planM = /((?:Claude|ChatGPT|Google AI|Gemini|Cursor|Perplexity|Copilot|Midjourney|SuperGrok|Grok)[^\n]{0,60}?(?:Team|Pro|Plus|Max|Business|Enterprise|Premium|Ultra|Standard|Basic|Advanced)[^\n]{0,30})|((?:Team|Pro|Plus|Max|Business|Premium|Ultra) (?:plan|seat|subscription)[^\n]{0,40})/i.exec(text);
  const plan = (planM?.[1] || planM?.[2] || (/api|token|credit|top.?up|nạp/i.test(text) ? 'API tokens (nạp trước)' : '')).trim().replace(/\s+/g, ' ').slice(0, 200) || null;
  const emails = (text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).filter((e) => !/anthropic|openai|google|deepseek|stripe|noreply|no-reply|support|billing|receipt|invoice|cursor|perplexity|github|microsoft/i.test(e));
  const card = /(?:visa|mastercard|master card|amex|jcb)[^\d\n]{0,20}(\d{4})/i.exec(text);
  const found = [doc_no, pay_date, total].filter((x) => x != null).length + (v.tool ? 1 : 0);
  return {
    tool: v.tool || null, vendor: v.vendor || null, plan, doc_no, pay_date, period_from, period_to, currency, qty, unit_price,
    tax_rate, tax_mode: v.tax_mode, tax: tax ?? 0, total: total ?? 0, account_email: emails[0] || hint.to || null,
    card: card ? `${/master/i.test(card[0]) ? 'Mastercard' : card[0].split(/\s/)[0]} ${card[1]}` : null,
    confidence: found >= 4 ? 'high' : found >= 2 ? 'medium' : 'low',
  };
}

/** Tiền thuế theo cách tính của mẫu: gross = giá/(1-t)×t ; net = giá×t */
function calcTax(sub, rate, mode, currency) {
  const r = Number(rate) || 0;
  const t = mode === 'gross' && r < 1 ? (sub * r) / (1 - r) : sub * r;
  return currency === 'VND' ? Math.round(t) : Math.round(t * 100) / 100;
}

/* ---------------- xuất bảng kê theo mẫu ---------------- */
const TPL = path.join(__dirname, '../../data/mau-bang-ke-ai.xlsx');
const copyStyle = (from, to) => { to.style = JSON.parse(JSON.stringify(from.style || {})); };

/**
 * @param o { company:{name,tax_code}, place, date, periodText, rate, rows:[{tool, vendor, plan, doc_no, pay_date, currency, qty, unit_price, tax_rate, tax_mode, note}], words }
 */
async function buildBangKe(o) {
  const src = new ExcelJS.Workbook();
  await src.xlsx.readFile(TPL);
  const s = src.worksheets[0];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Bang_ke', { pageSetup: { ...s.pageSetup, paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, views: s.views });
  ws.pageSetup.margins = s.pageSetup.margins;
  for (let c = 1; c <= 14; c++) ws.getColumn(c).width = s.getColumn(c).width;
  const n = Math.max(1, o.rows.length);
  const shift = n - 5; // mẫu có 5 dòng dữ liệu (11–15)
  const mapRow = (r) => (r <= 15 ? r : r + shift);
  const head = (r) => { const sr = s.getRow(r); const dr = ws.getRow(r); dr.height = sr.height; for (let c = 1; c <= 14; c++) copyStyle(sr.getCell(c), dr.getCell(c)); };
  // phần đầu (1–10) và phần cuối (16–21)
  for (let r = 1; r <= 10; r++) { head(r); for (let c = 1; c <= 14; c++) { const v = s.getRow(r).getCell(c).value; if (v != null) ws.getRow(r).getCell(c).value = v; } }
  for (let r = 16; r <= 21; r++) { const sr = s.getRow(r); const dr = ws.getRow(mapRow(r)); dr.height = sr.height; for (let c = 1; c <= 14; c++) copyStyle(sr.getCell(c), dr.getCell(c)); }
  for (const rg of s.model.merges || []) {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(rg); if (!m) continue;
    const r1 = +m[2]; const r2 = +m[4];
    if (r1 >= 11 && r1 <= 15) continue;
    ws.mergeCells(`${m[1]}${mapRow(r1)}:${m[3]}${mapRow(r2)}`);
  }
  // nội dung đầu trang
  const company = o.company || {};
  ws.getCell('A1').value = String(company.name || '').toUpperCase().replace(/^CÔNG TY CỔ PHẦN\s+/, 'CÔNG TY CỔ PHẦN\n');
  ws.getCell('A2').value = company.tax_code ? `MST: ${company.tax_code}` : '';
  const d = o.date ? new Date(`${o.date}T00:00:00`) : new Date();
  ws.getCell('I3').value = `${o.place || 'Hà Nội'}, ngày ${pad(d.getDate())} tháng ${pad(d.getMonth() + 1)} năm ${d.getFullYear()}`;
  ws.getCell('A6').value = o.periodText || '';
  ws.getCell('D8').value = Number(o.rate) || 26500;
  // dòng dữ liệu theo kiểu dòng 11 của mẫu
  const st = s.getRow(11);
  const first = 11; const last = first + n - 1;
  o.rows.forEach((x, i) => {
    const r = first + i; const row = ws.getRow(r); row.height = st.height;
    for (let c = 1; c <= 14; c++) copyStyle(st.getCell(c), row.getCell(c));
    const dec = x.currency === 'VND' ? 0 : 2;
    const taxF = x.tax_mode === 'gross' ? `ROUND(I${r}*J${r}/(1-J${r}),${dec})` : `ROUND(I${r}*J${r},${dec})`;
    row.getCell(1).value = i + 1;
    row.getCell(2).value = [x.tool, x.vendor && x.vendor !== x.tool ? `(${x.vendor})` : ''].filter(Boolean).join(' ');
    row.getCell(3).value = x.plan || '';
    row.getCell(4).value = x.doc_no || '';
    row.getCell(5).value = x.pay_date ? x.pay_date.split('-').reverse().join('/') : '';
    row.getCell(6).value = x.currency;
    row.getCell(7).value = Number(x.qty) || 1;
    row.getCell(8).value = Number(x.unit_price) || 0;
    row.getCell(9).value = { formula: `G${r}*H${r}` };
    row.getCell(10).value = Number(x.tax_rate) || 0;
    row.getCell(11).value = { formula: taxF };
    row.getCell(12).value = { formula: `I${r}+K${r}` };
    row.getCell(13).value = { formula: `IF(F${r}="USD",ROUND(L${r}*$D$8,0),ROUND(L${r},0))` };
    row.getCell(14).value = x.note || '';
    // dòng VNĐ: không có số lẻ (giống mẫu)
    for (const c of [8, 9, 11, 12]) row.getCell(c).numFmt = x.currency === 'VND' ? '#,##0' : '#,##0.00';
  });
  const tr = mapRow(16);
  ws.getCell(`A${tr}`).value = 'TỔNG CỘNG (VNĐ)';
  ws.getCell(`G${tr}`).value = { formula: `SUM(G${first}:G${last})` };
  ws.getCell(`M${tr}`).value = { formula: `SUM(M${first}:M${last})` };
  ws.getCell(`N${tr}`).value = { formula: `TEXT(SUMIF(F${first}:F${last},"USD",L${first}:L${last}),"#,##0.00")&" USD + "&TEXT(SUMIF(F${first}:F${last},"VND",L${first}:L${last}),"#,##0")&" VNĐ"` };
  ws.getCell(`A${mapRow(17)}`).value = `Bằng chữ: ${o.words || ''}`;
  ws.getCell(`A${mapRow(18)}`).value = `Ghi chú: Các khoản USD quy đổi theo tỷ giá tham khảo tại ô D8, chưa gồm phí giao dịch ngoại tệ của ngân hàng. Dòng "Bằng chữ" cần cập nhật lại khi thay đổi số liệu. Chứng từ kèm theo: ${pad(o.docs ?? o.rows.length)} hóa đơn/biên lai.`;
  ws.getCell(`A${mapRow(20)}`).value = 'BAN LÃNH ĐẠO'; ws.getCell(`J${mapRow(20)}`).value = 'NGƯỜI LẬP';
  ws.getCell(`A${mapRow(21)}`).value = '(Ký, ghi rõ họ tên)'; ws.getCell(`J${mapRow(21)}`).value = '(Ký, ghi rõ họ tên)';
  wb.calcProperties = { fullCalcOnLoad: true };
  return wb;
}

/** Tổng VNĐ của 1 dòng (giống công thức cột M) */
function vndOf(x, rate) {
  const sub = (Number(x.qty) || 0) * (Number(x.unit_price) || 0);
  const t = calcTax(sub, x.tax_rate, x.tax_mode, x.currency);
  const tot = sub + t;
  return x.currency === 'VND' ? Math.round(tot) : Math.round(Math.round(tot * 100) / 100 * (Number(rate) || 26500));
}

/** Đọc file Excel đúng mẫu bảng kê -> các dòng */
async function readBangKe(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const rate = Number(ws.getCell('D8').value?.result ?? ws.getCell('D8').value) || null;
  let hr = 0;
  ws.eachRow((row, r) => { if (!hr && /công cụ/i.test(row.getCell(2).text) && /gói/i.test(row.getCell(3).text)) hr = r; });
  if (!hr) throw Object.assign(new Error('Không thấy dòng tiêu đề "Công cụ / Nhà cung cấp – Gói dịch vụ" – dùng đúng mẫu bảng kê'), { status: 400 });
  const out = [];
  for (let r = hr + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const val = (c) => { const v = row.getCell(c).value; return v?.result ?? (v?.richText ? v.richText.map((t) => t.text).join('') : v); };
    if (/tổng cộng/i.test(String(row.getCell(1).text))) break;
    const tool = String(val(2) || '').trim();
    if (!tool) continue;
    const m = /^(.*?)\s*\((.*)\)\s*$/.exec(tool);
    const v = vendorOf(tool);
    const cur = String(val(6) || 'USD').toUpperCase().includes('VN') ? 'VND' : 'USD';
    const pd = val(5);
    const k = row.getCell(11).value;
    const mode = /\/\(1-/.test(k?.formula || '') ? 'gross' : 'net';
    out.push({
      tool: v?.tool || (m ? m[1] : tool), vendor: m ? m[2] : (v?.vendor || null), plan: String(val(3) || '').trim() || null, doc_no: String(val(4) || '').trim() || null,
      pay_date: pd instanceof Date ? pd.toISOString().slice(0, 10) : parseDateAny(String(pd || '')), currency: cur,
      qty: Number(val(7)) || 1, unit_price: Number(val(8)) || 0, tax_rate: Number(val(10)) || 0, tax_mode: mode, note: String(val(14) || '').trim() || null, rate,
    });
  }
  return out;
}


/**
 * Đọc hóa đơn bằng AI (các khóa ở Quản trị → Kết nối AI, theo thứ tự ưu tiên).
 * input: { text } (chữ đã trích từ PDF/email) hoặc { data, mime } (ảnh / PDF scan). base: kết quả đọc bằng quy tắc (bổ sung chỗ AI để trống).
 */
async function aiParseInvoice(input, base = {}, opts = {}) {
  const AI = require('./ai');
  const prompt = `Đây là hóa đơn / biên lai mua công cụ AI (Claude, ChatGPT, Gemini, DeepSeek, Cursor…).
Đọc và trả về DUY NHẤT một JSON:
{"tool": "tên công cụ ngắn (Claude | ChatGPT | Gemini | DeepSeek | Cursor | Perplexity | …)",
 "vendor": "tên pháp nhân bán (VD Anthropic, PBC | OpenAI OpCo, LLC | Google Digital Inc.)",
 "plan": "gói dịch vụ, có số chỗ nếu có (VD Team plan – Standard (6 tài khoản), ChatGPT Plus, API tokens (nạp trước))",
 "invoice_no": "số hóa đơn (Invoice number) hoặc null", "receipt_no": "số biên lai (Receipt number) / mã đơn hàng hoặc null",
 "pay_date": "ngày thanh toán YYYY-MM-DD", "period_from": "YYYY-MM-DD hoặc null", "period_to": "YYYY-MM-DD hoặc null",
 "currency": "USD | VND | EUR", "qty": số lượng (chỗ / tài khoản, mặc định 1),
 "unit_price": đơn giá 1 đơn vị TRƯỚC thuế (số), "tax_rate": thuế suất dạng thập phân (VD 0.1) hoặc 0,
 "tax": tiền thuế (số) hoặc 0, "total": tổng tiền đã thanh toán (số),
 "account_email": "email tài khoản người mua (không phải email của hãng) hoặc null",
 "card": "loại thẻ + 4 số cuối nếu có (VD Visa 1234) hoặc null"}
${input.text ? `\nNội dung hóa đơn:\n"""\n${String(input.text).slice(0, 15000)}\n"""` : ''}`;
  const parts = input.text ? [{ text: prompt }] : [{ inline_data: { mime_type: input.mime, data: input.data } }, { text: prompt }];
  const r = await AI.generate(parts, { purpose: 'ai-invoice', userId: opts.userId, timeoutMs: 60000 });
  let j;
  try { j = JSON.parse((r.text.match(/\{[\s\S]*\}/) || [r.text])[0]); } catch { throw new Error('AI trả kết quả không đọc được'); }
  const s = (v) => (v == null || v === 'null' || v === '' ? null : String(v).trim());
  const n = (v) => (v == null || v === '' || Number.isNaN(Number(String(v).replace(/,/g, ''))) ? null : Number(String(v).replace(/,/g, '')));
  const d = (v) => (s(v) ? parseDateAny(s(v)) : null);
  const v = vendorOf(`${s(j.tool) || ''} ${s(j.vendor) || ''}`) || vendorOf(base.tool || '') || {};
  const currency = ['USD', 'VND', 'EUR'].includes(String(j.currency).toUpperCase()) ? String(j.currency).toUpperCase() : base.currency || 'USD';
  const qty = n(j.qty) > 0 ? n(j.qty) : base.qty || 1;
  const unit = n(j.unit_price) ?? base.unit_price ?? 0;
  let rate = n(j.tax_rate); if (rate != null && rate >= 1) rate /= 100;
  rate = rate ?? base.tax_rate ?? v.tax_rate ?? 0;
  const tax = n(j.tax); const total = n(j.total);
  // cách tính thuế: chọn cách khớp với tiền thuế / tổng trên hóa đơn; không có thì theo hãng
  const sub = qty * unit;
  let mode = v.tax_mode || base.tax_mode || 'net';
  const near = (a, b) => a != null && b != null && Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.003);
  const ok = (m) => { const t = calcTax(sub, rate, m, currency); return near(t, tax) || near(sub + t, total); };
  if (rate && (tax != null || total != null)) { if (ok('net') && !ok(mode)) mode = 'net'; else if (ok('gross') && !ok(mode)) mode = 'gross'; }
  const doc = [s(j.invoice_no) && `HĐ ${s(j.invoice_no)}`, s(j.receipt_no) && `BL ${s(j.receipt_no)}`].filter(Boolean).join('\n') || base.doc_no || null;
  const checked = total != null ? near(sub + calcTax(sub, rate, mode, currency), total) : false;
  return {
    ...base, tool: s(j.tool) || v.tool || base.tool || null, vendor: s(j.vendor) || v.vendor || base.vendor || null, plan: s(j.plan) || base.plan || null, doc_no: doc,
    pay_date: d(j.pay_date) || base.pay_date || null, period_from: d(j.period_from) || base.period_from || null, period_to: d(j.period_to) || base.period_to || null,
    currency, qty, unit_price: unit, tax_rate: rate, tax_mode: mode,
    account_email: s(j.account_email) || base.account_email || null, card: s(j.card) || base.card || null,
    confidence: checked ? 'high' : total != null ? 'medium' : 'low', ai: r.key_name, ai_model: r.model,
  };
}

module.exports = { aiParseInvoice, parseAiInvoice, calcTax, buildBangKe, vndOf, readBangKe, vendorOf, VENDORS, parseDateAny };
