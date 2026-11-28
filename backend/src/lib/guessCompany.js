/**
 * Đoán mẫu ĐNTT thuộc công ty nào: dựa vào MST, tên công ty (bỏ "Công ty CP/TNHH…") và mã công ty
 * xuất hiện trong nội dung file hoặc tên file.
 */
const ExcelJS = require('exceljs');
const { norm, cellText } = require('./dnttTemplate');
const { supplierShortName } = require('./supplierCode');

async function workbookText(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const parts = [];
  wb.worksheets.forEach((ws) => {
    const maxR = Math.min(ws.rowCount || 60, 60);
    const maxC = Math.min(ws.columnCount || 20, 20);
    for (let r = 1; r <= maxR; r++) for (let c = 1; c <= maxC; c++) {
      const cell = ws.getCell(r, c);
      if (cell.isMerged && cell.master !== cell) continue;
      const t = cellText(cell);
      if (t) parts.push(t);
    }
    ws.headerFooter && parts.push(Object.values(ws.headerFooter).filter((x) => typeof x === 'string').join(' '));
  });
  return parts.join('\n');
}

/** companies: [{id, code, name, tax_code}] -> { company_id, reason } | null */
function guessCompany(text, fileName, companies) {
  const T = ` ${norm(text).replace(/[^a-z0-9]+/g, ' ')} `;
  const F = ` ${norm(fileName || '').replace(/\.xlsx?$/, '').replace(/[^a-z0-9]+/g, ' ')} `;
  const digits = String(text || '').replace(/[^\d]/g, ' ');
  let best = null;
  // từ "đặc trưng": chỉ xuất hiện trong tên 1 công ty (vd SERAPHIN, VONTA, GALAX)
  const coreOf = (c) => norm(supplierShortName(c.name)).replace(/[^a-z0-9]+/g, ' ').trim();
  const freq = {};
  companies.forEach((c) => new Set(coreOf(c).split(' ')).forEach((w) => { freq[w] = (freq[w] || 0) + 1; }));
  for (const c of companies) {
    let score = 0; let reason = '';
    const up = (sc, why) => { if (sc > score) { score = sc; reason = why; } };
    const core = coreOf(c);
    const w = core.split(' ');
    const Fn = F.replace(/ /g, '');
    // 1. Tên file (anh tự đặt) – ưu tiên cao nhất
    if (core.length >= 4 && (F.includes(` ${core} `) || Fn.includes(core.replace(/ /g, '')))) up(120 + Math.min(core.length, 19), `tên file có "${supplierShortName(c.name)}"`);
    const tail = w.slice(-2).join('');
    if (w.length >= 2 && tail.length >= 5 && Fn.includes(tail)) up(110, `tên file có "${w.slice(-2).join(' ')}"`);
    const uniq = w.filter((x) => x.length >= 5 && freq[x] === 1);
    const u = uniq.find((x) => F.includes(` ${x} `));
    if (u) up(105, `tên file có "${u}"`);
    const code = norm(c.code).replace(/[^a-z0-9]+/g, '');
    if (code.length >= 2 && F.includes(` ${code} `)) up(100 + code.length, `mã ${c.code} trong tên file`);
    // 2. Nội dung mẫu
    if (c.tax_code && digits.includes(String(c.tax_code).replace(/[^\d]/g, ''))) up(90, `MST ${c.tax_code} trong mẫu`);
    if (core.length >= 4 && T.includes(` ${core} `)) up(60 + Math.min(core.length, 19), `tên "${supplierShortName(c.name)}" trong mẫu`);
    if (score && (!best || score > best.score)) best = { company_id: c.id, company_name: c.name, score, reason };
  }
  return best;
}

module.exports = { workbookText, guessCompany };
