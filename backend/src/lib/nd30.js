/**
 * Soạn văn bản hành chính theo thể thức Nghị định 30/2020/NĐ-CP (Phụ lục I):
 *  - normalize(text): đọc nội dung thô (dán / file Word) → các thành phần thể thức (spec)
 *  - check(spec): liệt kê lỗi / lưu ý thể thức
 *  - buildDocx(spec): xuất file Word .docx đúng thể thức (A4, lề 20-20-30-15 mm, Times New Roman 14…)
 *
 * spec = { kind: 'decision'|'outgoing'|'notice', parent_org, org, number, symbol, place, date (YYYY-MM-DD),
 *          subject, authority, bases[], proposal, articles[], greeting[], body[], recipients[],
 *          sign_mode ('', 'KT.', 'TM.', 'TL.', 'TUQ.', 'Q.'), sign_authority, signer_title, signer_name }
 */
const AdmZip = require('adm-zip');

const KIND_NAME = { decision: 'QUYẾT ĐỊNH', notice: 'THÔNG BÁO', outgoing: '' };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const isUpper = (s) => /[A-ZĐÀ-Ỹ]/.test(s) && s === s.toUpperCase();

/* ---------------- làm sạch câu chữ ---------------- */
function clean(s) {
  return String(s ?? '')
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1') // bỏ dấu cách trước dấu câu
    .replace(/([(])\s+/g, '$1')
    .replace(/([,;:])(?=[^\s\d/\-)])/g, '$1 ') // thêm dấu cách sau dấu câu
    .replace(/\s*-\s*(?=CP\b|BTC\b|BNV\b)/g, '-')
    .replace(/\bquyết định này\b/g, 'Quyết định này')
    .replace(/\bthông báo này\b/g, 'Thông báo này')
    .replace(/\bđiều (\d+)\b/g, 'Điều $1')
    .trim();
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const endWith = (s, p) => { const t = String(s || '').trim().replace(/[.;,:]+$/, ''); return t ? t + p : t; };
const finalize = (s) => { const t = String(s || '').trim().replace(/\.\/\.$/, '').replace(/[.;,:]+$/, ''); return t ? `${t}./.` : t; };
const pad2 = (n) => String(n).padStart(2, '0');
/** "Hà Nội, ngày 05 tháng 3 năm 2026" – ngày < 10 và tháng 1, 2 thêm số 0 */
function dateLine(place, date) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : new Date().toISOString().slice(0, 10);
  const [y, m, dd] = d.split('-').map(Number);
  return `${place || 'Hà Nội'}, ngày ${pad2(dd)} tháng ${m <= 2 ? pad2(m) : m} năm ${y}`;
}

/* ---------------- chuẩn hóa nội dung thô ---------------- */
function normalize(text, hint = {}) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const spec = { kind: hint.kind || 'decision', parent_org: hint.parent_org || '', org: hint.org || '', number: hint.number || '', symbol: hint.symbol || '',
    place: hint.place || 'Hà Nội', date: hint.date || new Date().toISOString().slice(0, 10), subject: '', authority: '', bases: [], proposal: '',
    articles: [], greeting: [], body: [], recipients: [], sign_mode: '', sign_authority: '', signer_title: '', signer_name: '' };
  const n0 = norm(lines.join(' '));
  if (/(^| )quyet dinh( |:|$)/.test(n0) && /dieu 1/.test(n0)) spec.kind = 'decision';
  else if (/^thong bao$/m.test(lines.map(norm).join('\n'))) spec.kind = 'notice';
  else if (/kinh gui/.test(n0)) spec.kind = 'outgoing';

  let mode = 'head'; const headUpper = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; const n = norm(l);
    if (/^cong hoa xa hoi chu nghia viet nam/.test(n) || /^doc lap\s*-?\s*tu do/.test(n) || /^[-_=.]{3,}$/.test(l)) continue;
    let m;
    if ((m = l.match(/^Số\s*:?\s*([^\s/]*)\s*\/\s*(.+)$/i)) && mode !== 'sign') { spec.number = m[1].replace(/\.+/g, '') || spec.number; spec.symbol = m[2].trim(); continue; }
    if ((m = l.match(/^(.+?),\s*ngày\s*(\d{1,2}|\.+)\s*tháng\s*(\d{1,2}|\.+)\s*năm\s*(\d{4})/i))) {
      spec.place = m[1].trim();
      if (/^\d/.test(m[2]) && /^\d/.test(m[3])) spec.date = `${m[4]}-${pad2(m[3])}-${pad2(m[2])}`;
      continue;
    }
    if (/^v\/v\b/i.test(l)) { spec.subject = l.replace(/^v\/v\.?\s*/i, '').trim(); continue; }
    if (mode === 'head') {
      if (n === 'quyet dinh' || n === 'thong bao') { spec.kind = n === 'thong bao' ? 'notice' : 'decision'; mode = 'title'; continue; }
      if (/^kinh gui/.test(n)) { mode = 'greet'; const r = l.replace(/^kính gửi\s*:?\s*/i, '').trim(); if (r) spec.greeting.push(r); continue; }
      if (isUpper(l) && !/^(can cu|dieu \d)/.test(n)) { headUpper.push(l); continue; }
    }
    if (mode === 'title') {
      if (/^ve\b|^ve viec\b/.test(n) && !spec.subject) { spec.subject = l; continue; }
      if (isUpper(l) && !/^(can cu|quyet dinh)/.test(n)) { spec.authority = l; mode = 'pre'; continue; }
      mode = 'pre';
    }
    if (/^noi nhan/.test(n)) { mode = 'recv'; const r = l.replace(/^nơi nhận\s*:?\s*/i, '').trim(); if (r) spec.recipients.push(r); continue; }
    if (mode === 'recv') {
      if ((m = l.match(/^(KT|TM|TL|TUQ|Q)\.\s*(.+)$/i))) { spec.sign_mode = `${m[1].toUpperCase()}.`; spec.sign_authority = m[2].toUpperCase(); mode = 'sign'; continue; }
      if (/^[-+•]/.test(l) || /^luu\b/.test(n) || !isUpper(l)) { spec.recipients.push(l); continue; }
      mode = 'sign';
    }
    if ((m = l.match(/^(KT|TM|TL|TUQ|Q)\.\s*(.+)$/i)) && isUpper(l)) { spec.sign_mode = `${m[1].toUpperCase()}.`; spec.sign_authority = m[2].toUpperCase(); mode = 'sign'; continue; }
    if (mode === 'sign') {
      if (isUpper(l) && !spec.signer_title) { spec.signer_title = l; continue; }
      if (!/[.;:]$/.test(l) && l.split(' ').length <= 6 && /^[A-ZĐÀ-Ỹ]/.test(l)) { spec.signer_name = l; continue; }
      continue;
    }
    if (mode === 'greet') { if (/^[-+•]/.test(l) || (!/[.]$/.test(l) && l.length < 120 && spec.greeting.length < 15 && !/^(can cu|dieu)/.test(n) && /;$|^-/.test(l))) { spec.greeting.push(l); continue; } mode = 'pre'; }
    if (/^can cu\b/.test(n)) { spec.bases.push(l); continue; }
    if (/^(theo|xet) de nghi\b/.test(n)) { spec.proposal = l; continue; }
    if (/^quyet dinh\s*:?$/.test(n) || /^thong bao\s*:?$/.test(n)) { spec.kind = /^thong/.test(n) ? 'notice' : 'decision'; continue; }
    if ((m = l.match(/^Điều\s*(\d+)\s*[.:)-]?\s*(.*)$/i))) { spec.articles.push(m[2] || ''); mode = 'art'; continue; }
    if (mode === 'art' && spec.articles.length) { spec.articles[spec.articles.length - 1] += `\n${l}`; continue; }
    // dòng chữ in hoa cuối văn bản (chức vụ người ký) khi không có "Nơi nhận"
    if (isUpper(l) && i > lines.length - 4 && l.split(' ').length <= 8) { spec.signer_title = l; mode = 'sign'; continue; }
    spec.body.push(l);
  }
  // tên cơ quan: dòng in hoa đầu văn bản (dòng trên cùng là cơ quan chủ quản nếu có 2 dòng)
  const orgs = headUpper.filter((h) => !/^(quyet dinh|thong bao|cong van)$/.test(norm(h)));
  if (orgs.length >= 2) { spec.parent_org = spec.parent_org || orgs[0]; spec.org = spec.org || orgs[1]; } else if (orgs.length === 1) spec.org = spec.org || orgs[0];
  if (spec.kind === 'decision' && !spec.authority && orgs.length > 2) spec.authority = orgs[orgs.length - 1];
  return tidy(spec);
}

/** Chuẩn hóa dấu câu / viết hoa của spec (dùng cả cho dữ liệu nhập từ form) */
function tidy(spec0) {
  const s = { ...spec0 };
  const list = (a) => (Array.isArray(a) ? a : String(a || '').split('\n')).map(clean).filter(Boolean);
  s.parent_org = clean(s.parent_org).toUpperCase(); s.org = clean(s.org).toUpperCase();
  s.authority = clean(s.authority).toUpperCase();
  s.subject = cap(clean(s.subject).replace(/^v\/v\.?\s*/i, '').replace(/[.;]+$/, ''));
  if (s.kind === 'decision' && s.subject && !/^về(\s|$)/i.test(s.subject)) s.subject = `Về việc ${s.subject.charAt(0).toLowerCase()}${s.subject.slice(1)}`;
  s.symbol = clean(s.symbol).replace(/^\//, '').toUpperCase().replace(/\s+/g, '');
  s.number = String(s.number || '').replace(/[^\d]/g, '');
  // căn cứ: mỗi căn cứ 1 dòng, kết thúc ";" – căn cứ cuối kết thúc "." nếu không có dòng "Theo đề nghị"
  s.bases = list(s.bases).map((b) => cap(b));
  s.proposal = cap(clean(s.proposal));
  s.bases = s.bases.map((b, i) => endWith(b, i === s.bases.length - 1 && !s.proposal ? '.' : ';'));
  if (s.proposal) s.proposal = endWith(s.proposal, '.');
  s.articles = (s.articles || []).map((a) => String(a || '').split('\n').map(clean).filter(Boolean).map(cap).join('\n')).filter(Boolean);
  s.body = list(s.body).map(cap);
  s.greeting = list(s.greeting).map((g) => g.replace(/^[-+•]\s*/, ''));
  s.greeting = s.greeting.map((g, i) => (s.greeting.length > 1 ? endWith(g, i === s.greeting.length - 1 ? '.' : ';') : endWith(g, '.')));
  // nội dung kết thúc bằng "./."
  if (s.kind === 'decision' && s.articles.length) {
    const i = s.articles.length - 1; const parts = s.articles[i].split('\n'); parts[parts.length - 1] = finalize(parts[parts.length - 1]); s.articles[i] = parts.join('\n');
  } else if (s.body.length) s.body[s.body.length - 1] = finalize(s.body[s.body.length - 1]);
  // nơi nhận: "- Tên;" … dòng cuối "- Lưu: VT, …."
  let rc = list(s.recipients).map((r) => r.replace(/^[-+•]\s*/, '').replace(/[.;,]+$/, ''));
  const luu = rc.filter((r) => /^lưu\b/i.test(r)); rc = rc.filter((r) => !/^lưu\b/i.test(r));
  rc.push(luu[0] ? luu[0].replace(/^lưu\s*:?\s*/i, 'Lưu: ') : 'Lưu: VT');
  s.recipients = rc.map((r, i) => `- ${cap(r)}${i === rc.length - 1 ? '.' : ';'}`);
  s.sign_mode = ['KT.', 'TM.', 'TL.', 'TUQ.', 'Q.'].includes(s.sign_mode) ? s.sign_mode : '';
  s.sign_authority = clean(s.sign_authority).toUpperCase(); s.signer_title = clean(s.signer_title).toUpperCase();
  s.signer_name = clean(s.signer_name).replace(/[.;,]+$/, '');
  s.place = cap(clean(s.place)) || 'Hà Nội';
  return s;
}

/* ---------------- kiểm tra thể thức ---------------- */
function check(spec) {
  const s = spec; const out = [];
  const err = (t) => out.push({ lvl: 'error', text: t }); const warn = (t) => out.push({ lvl: 'warn', text: t });
  if (!s.org) err('Thiếu tên cơ quan, tổ chức ban hành văn bản (ô số 2).');
  if (!s.number) warn('Chưa có số văn bản – văn thư cấp số khi ban hành (để trống sẽ in "Số:      /…").');
  if (!s.symbol) err('Thiếu ký hiệu văn bản (vd QĐ-AMACCAO).');
  else if (s.kind === 'decision' && !/QĐ/.test(s.symbol)) warn('Ký hiệu Quyết định nên có chữ viết tắt tên loại "QĐ" (vd 12/QĐ-AMACCAO).');
  else if (s.kind === 'notice' && !/TB/.test(s.symbol)) warn('Ký hiệu Thông báo nên có chữ viết tắt tên loại "TB" (vd 12/TB-AMACCAO).');
  else if (s.kind === 'outgoing' && /^(QĐ|TB)-/.test(s.symbol)) warn('Công văn không ghi tên loại trong ký hiệu (vd 12/AMACCAO-VP).');
  if (!s.subject) err(s.kind === 'outgoing' ? 'Thiếu trích yếu "V/v …" của công văn.' : 'Thiếu trích yếu nội dung (vd "Về việc …").');
  else if (s.subject.length > 200) warn('Trích yếu quá dài – nên ngắn gọn, khái quát nội dung chính.');
  if (s.kind === 'decision') {
    if (!s.authority) err('Thiếu thẩm quyền ban hành (vd "TỔNG GIÁM ĐỐC CÔNG TY …") dưới trích yếu.');
    if (!s.bases.length) err('Quyết định cần có căn cứ ban hành ("Căn cứ …").');
    if (!s.articles.length) err('Quyết định cần có các Điều (Điều 1, Điều 2…).');
    else if (!/(chịu trách nhiệm thi hành|có hiệu lực)/i.test(s.articles.join(' '))) warn('Nên có Điều quy định hiệu lực và trách nhiệm thi hành ("… chịu trách nhiệm thi hành Quyết định này").');
  }
  if (s.kind === 'outgoing' && !s.greeting.length) err('Công văn cần có "Kính gửi".');
  if (s.kind !== 'decision' && !s.body.length) err('Chưa có nội dung văn bản.');
  if (!s.recipients.length || s.recipients.length < 2) warn('Nơi nhận mới chỉ có "Lưu" – thêm nơi nhận văn bản.');
  if (!s.signer_title && !s.sign_authority) err('Thiếu chức vụ / quyền hạn của người ký.');
  if (!s.signer_name) err('Thiếu họ tên người ký.');
  if (s.sign_mode === 'KT.' && !s.sign_authority) err('Ký thay (KT.) cần ghi chức vụ người đứng đầu, vd "KT. TỔNG GIÁM ĐỐC".');
  const text = [...s.articles, ...s.body, ...s.bases].join('\n');
  const caps = [...new Set((text.match(/\b[A-ZĐÀ-Ỹ]{2,}(?:\s+[A-ZĐÀ-Ỹ]{2,}){2,}\b/g) || []))];
  if (caps.length) warn(`Nội dung có cụm từ viết hoa toàn bộ (${caps.slice(0, 3).join(', ')}…) – chỉ viết hoa theo quy tắc Phụ lục II NĐ 30.`);
  if (/\s{2,}/.test(text)) warn('Có dấu cách thừa trong nội dung.');
  if (/!{1,}/.test(text)) warn('Văn bản hành chính không nên dùng dấu chấm than.');
  return out;
}

/* ---------------- xuất Word (.docx) ---------------- */
const X = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TW = (mm) => Math.round((mm / 25.4) * 1440);
function run(text, o = {}) {
  const pr = [o.b ? '<w:b/>' : '', o.i ? '<w:i/>' : '', o.sz ? `<w:sz w:val="${o.sz * 2}"/><w:szCs w:val="${o.sz * 2}"/>` : '', o.caps ? '<w:caps/>' : ''].join('');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${X(text)}</w:t></w:r>`;
}
function para(runs, o = {}) {
  const ppr = [
    o.align ? `<w:jc w:val="${o.align}"/>` : '',
    `<w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 0}" w:line="${o.line ?? 276}" w:lineRule="auto"/>`,
    (o.first || o.left || o.right) ? `<w:ind w:left="${o.left || 0}" w:right="${o.right || 0}" w:firstLine="${o.first || 0}"/>` : '',
    o.line2 ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="000000"/></w:pBdr>' : '',
    o.keep ? '<w:keepNext/>' : '',
  ].join('');
  const r = Array.isArray(runs) ? runs.join('') : runs;
  return `<w:p><w:pPr>${ppr}${o.sz ? `<w:rPr><w:sz w:val="${o.sz * 2}"/></w:rPr>` : ''}</w:pPr>${r}</w:p>`;
}
/** đường kẻ ngang nét liền (dùng viền dưới của 1 đoạn rỗng, thu hẹp bằng thụt lề) */
const rule = (cellW, len) => para('', { align: 'center', left: Math.round((cellW - len) / 2), right: Math.round((cellW - len) / 2), line2: true, sz: 2, line: 240 });
function cell(w, content) {
  return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${content || para('')}</w:tc>`;
}
function table(widths, rows) {
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const none = '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>${none}<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.map((r) => `<w:tr>${r.map((c, i) => cell(widths[i], c)).join('')}</w:tr>`).join('')}</w:tbl>`;
}

function buildDocx(spec0) {
  const s = tidy(spec0);
  const W = 11906 - TW(30) - TW(15); // bề rộng vùng in
  const L = Math.round(W * 0.4); const R = W - L;
  const BODY = { align: 'both', first: TW(10), after: 120, line: 288 };
  const P = [];
  // ---- ô 1-4: tên cơ quan | quốc hiệu tiêu ngữ; số ký hiệu | địa danh ngày tháng ----
  const left = [
    ...(s.parent_org ? [para(run(s.parent_org, { sz: 12 }), { align: 'center', line: 240 })] : []),
    para(run(s.org || 'TÊN CƠ QUAN, TỔ CHỨC', { sz: 12, b: true }), { align: 'center', line: 240 }),
    rule(L, Math.round(L * 0.4)),
  ].join('');
  const right = [
    para(run('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { sz: 12, b: true }), { align: 'center', line: 240 }),
    para(run('Độc lập - Tự do - Hạnh phúc', { sz: 13, b: true }), { align: 'center', line: 240 }),
    rule(R, TW(58)),
  ].join('');
  const no = `Số: ${s.number || '      '}/${s.symbol || '…'}`;
  const left2 = para(run(no, { sz: 13 }), { align: 'center', before: 80, line: 240 })
    + (s.kind === 'outgoing' && s.subject ? para(run(`V/v ${s.subject.charAt(0).toLowerCase()}${s.subject.slice(1)}`, { sz: 12 }), { align: 'center', before: 60, line: 240 }) : '');
  const right2 = para(run(dateLine(s.place, s.date), { sz: 14, i: true }), { align: 'center', before: 80, line: 240 });
  P.push(table([L, R], [[left, right], [left2, right2]]));
  // ---- ô 5: tên loại và trích yếu ----
  if (s.kind !== 'outgoing') {
    P.push(para(run(KIND_NAME[s.kind], { sz: 14, b: true }), { align: 'center', before: 360, line: 240 }));
    if (s.subject) P.push(para(run(s.subject, { sz: 14, b: true }), { align: 'center', line: 276 }));
    P.push(rule(W, Math.round(W * 0.3)));
  }
  // ---- nội dung ----
  if (s.kind === 'decision') {
    if (s.authority) P.push(para(run(s.authority, { sz: 14, b: true }), { align: 'center', before: 240, after: 240, line: 276 }));
    s.bases.forEach((b) => P.push(para(run(b, { sz: 14, i: true }), { ...BODY })));
    if (s.proposal) P.push(para(run(s.proposal, { sz: 14, i: true }), { ...BODY }));
    P.push(para(run('QUYẾT ĐỊNH:', { sz: 14, b: true }), { align: 'center', before: 120, after: 240 }));
    s.articles.forEach((a, i) => a.split('\n').forEach((line, j) => P.push(para(j === 0 ? [run(`Điều ${i + 1}. `, { sz: 14, b: true }), run(line, { sz: 14 })] : run(line, { sz: 14 }), { ...BODY }))));
  } else {
    if (s.kind === 'outgoing' && s.greeting.length) {
      if (s.greeting.length === 1) P.push(para(run(`Kính gửi: ${s.greeting[0]}`, { sz: 14 }), { align: 'center', before: 360, after: 240 }));
      else {
        P.push(para(run('Kính gửi:', { sz: 14 }), { left: TW(25), before: 360, after: 0 }));
        s.greeting.forEach((g) => P.push(para(run(`- ${g}`, { sz: 14 }), { left: TW(45), after: 0 })));
        P.push(para('', { after: 120 }));
      }
    } else P.push(para('', { after: 120 }));
    s.body.forEach((b) => P.push(para(run(b, { sz: 14 }), { ...BODY })));
  }
  // ---- nơi nhận | chữ ký ----
  const recv = [para(run('Nơi nhận:', { sz: 12, b: true, i: true }), { line: 240 }),
    ...s.recipients.map((r) => para(run(r, { sz: 11 }), { line: 240 }))].join('');
  const signLines = [];
  if (s.sign_mode) signLines.push(`${s.sign_mode} ${s.sign_authority}`.trim());
  if (s.signer_title) signLines.push(s.signer_title);
  const sign = [...signLines.map((t) => para(run(t, { sz: 14, b: true }), { align: 'center', line: 240 })),
    para('', { line: 240 }), para('', { line: 240 }), para('', { line: 240 }), para('', { line: 240 }),
    para(run(s.signer_name || '', { sz: 14, b: true }), { align: 'center', line: 240 })].join('');
  P.push(para('', { after: 120 }));
  P.push(table([Math.round(W * 0.45), W - Math.round(W * 0.45)], [[recv, sign]]));

  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:pgSz w:w="11906" w:h="16838"/>
    <w:pgMar w:top="${TW(20)}" w:right="${TW(15)}" w:bottom="${TW(20)}" w:left="${TW(30)}" w:header="${TW(10)}" w:footer="${TW(10)}" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${P.join('')}${sect}</w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  // số trang: từ trang 2, giữa lề trên
  const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${NS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:fldSimple w:instr="PAGE"><w:r><w:rPr><w:sz w:val="28"/></w:rPr><w:t>2</w:t></w:r></w:fldSimple></w:p></w:hdr>`;
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>`));
  zip.addFile('_rels/.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`));
  zip.addFile('word/document.xml', Buffer.from(doc));
  zip.addFile('word/styles.xml', Buffer.from(styles));
  zip.addFile('word/header1.xml', Buffer.from(header));
  return zip.toBuffer();
}

/** Lấy chữ từ file Word (.docx): mỗi đoạn 1 dòng */
function docxText(buf) {
  const zip = new AdmZip(buf);
  const xml = zip.readAsText('word/document.xml');
  if (!xml) throw new Error('File Word không hợp lệ');
  return xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

module.exports = { normalize, tidy, check, buildDocx, docxText, dateLine };
