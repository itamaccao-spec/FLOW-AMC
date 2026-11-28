/**
 * Sửa trực tiếp giá trị một số ô trong file .xlsx mà KHÔNG mở/ghi lại toàn bộ workbook,
 * để giữ nguyên 100% mẫu gốc: logo, hình vẽ, ô tick (form control), định dạng, công thức các sheet khác...
 */
const AdmZip = require('adm-zip');

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const colNum = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const splitRef = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return { col: colNum(m[1]), row: parseInt(m[2], 10) }; };

/** Nội dung XML của 1 ô theo kiểu giá trị */
function cellXml(ref, styleAttr, value) {
  if (value === null || value === undefined || value === '') return `<c r="${ref}"${styleAttr}/>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`;
  const text = xmlEsc(value);
  const space = /^\s|\s$|\n/.test(String(value)) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t${space}>${text}</t></is></c>`;
}

function setCell(sheetXml, ref, value) {
  const re = new RegExp(`<c r="${ref}"(\\s[^>]*?)?(?:/>|>[\\s\\S]*?</c>)`);
  const m = re.exec(sheetXml);
  if (m) {
    const s = /\ss="(\d+)"/.exec(m[1] || '');
    return sheetXml.replace(re, cellXml(ref, s ? ` s="${s[1]}"` : '', value));
  }
  // Ô chưa tồn tại trong XML -> chèn vào đúng hàng / đúng thứ tự cột
  const { col, row } = splitRef(ref);
  const newCell = cellXml(ref, '', value);
  const rowRe = new RegExp(`<row r="${row}"(\\s[^>]*?)?(/>|>([\\s\\S]*?)</row>)`);
  const rm = rowRe.exec(sheetXml);
  if (rm) {
    if (rm[2] === '/>') return sheetXml.replace(rowRe, `<row r="${row}"${rm[1] || ''}>${newCell}</row>`);
    const cells = rm[3];
    let inserted = false;
    const out = cells.replace(/<c r="([A-Z]+)\d+"/g, (all, letters) => {
      if (!inserted && colNum(letters) > col) { inserted = true; return newCell + all; }
      return all;
    });
    return sheetXml.replace(rowRe, `<row r="${row}"${rm[1] || ''}>${inserted ? out : cells + newCell}</row>`);
  }
  // Hàng chưa có -> chèn hàng mới theo thứ tự
  const newRow = `<row r="${row}">${newCell}</row>`;
  let placed = false;
  let xml = sheetXml.replace(/<row r="(\d+)"/g, (all, r) => {
    if (!placed && parseInt(r, 10) > row) { placed = true; return newRow + all; }
    return all;
  });
  if (!placed) xml = xml.replace('</sheetData>', `${newRow}</sheetData>`).replace('<sheetData/>', `<sheetData>${newRow}</sheetData>`);
  return xml;
}

/* ===================== Bố cục in: vừa trang + chữ tiêu đề không đè logo ===================== */
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? m[1] : null; };
/** Chèn <mergeCells> đúng vị trí theo chuẩn (sau sheetProtection/autoFilter…, trước conditionalFormatting/pageMargins…) */
function insertMergeCells(sx, ref) {
  const tag = `<mergeCells count="1">${ref}</mergeCells>`;
  const after = /<(phoneticPr|conditionalFormatting|dataValidations|hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/.exec(sx);
  return after ? sx.slice(0, after.index) + tag + sx.slice(after.index) : sx.replace('</worksheet>', `${tag}</worksheet>`);
}

/** Gắn <alignment> vào 1 <xf>: đúng thứ tự con theo chuẩn OOXML (alignment → protection → extLst), sai thứ tự Excel báo "found a problem" */
function putAlign(x, na) {
  if (x.endsWith('/>')) return x.replace(/\/>$/, ` applyAlignment="1">${na}</xf>`);
  x = x.replace(/^(<xf\b[^>]*?)>/, '$1 applyAlignment="1">');
  const at = x.search(/<(protection|extLst)\b/);
  return at >= 0 ? `${x.slice(0, at)}${na}${x.slice(at)}` : x.replace('</xf>', `${na}</xf>`);
}

/** Ước lượng bề rộng chữ (px) theo cỡ chữ: chữ hoa rộng hơn chữ thường (Times New Roman / Arial) */
const estW = (txt, pt) => [...String(txt)].reduce((w, ch) => w + (ch === ' ' ? 0.27 : /[A-ZÀ-Ỹ0-9ĐÂĂÊÔƠƯ]/.test(ch) && ch === ch.toUpperCase() && ch !== ch.toLowerCase() ? 0.7 : /[0-9]/.test(ch) ? 0.5 : 0.47), 0) * pt / 0.75;
const colLetters = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/** Đặt in: khổ A4, vừa 1 trang theo chiều ngang (chiều dọc tự nhiên) */
function fitToPage(sx) {
  // <sheetPr> phải có <pageSetUpPr fitToPage="1"/>
  if (/<sheetPr\b[^>]*\/>/.test(sx)) sx = sx.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
  else if (/<sheetPr\b/.test(sx)) {
    sx = /<pageSetUpPr\b/.test(sx)
      ? sx.replace(/<pageSetUpPr\b([^>]*?)\/>/, (all, a) => `<pageSetUpPr${a.replace(/\s+fitToPage="[^"]*"/, '')} fitToPage="1"/>`)
      : sx.replace(/<\/sheetPr>/, '<pageSetUpPr fitToPage="1"/></sheetPr>');
  } else sx = sx.replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  const ps = (a) => `<pageSetup paperSize="9"${a.replace(/\s+(paperSize|scale|fitToWidth|fitToHeight)="[^"]*"/g, '')} fitToWidth="1" fitToHeight="0"`;
  if (/<pageSetup\b/.test(sx)) sx = sx.replace(/<pageSetup\b([^>]*?)(\/?>)/, (all, a, close) => `${ps(a)}${close}`);
  else {
    // pageSetup đứng sau pageMargins (hoặc printOptions)
    const tag = '<pageSetup paperSize="9" fitToWidth="1" fitToHeight="0" orientation="portrait"/>';
    if (/<pageMargins\b[^>]*\/>/.test(sx)) sx = sx.replace(/(<pageMargins\b[^>]*\/>)/, `$1${tag}`);
  }
  return sx;
}

/** Mẫu có ngắt trang thủ công: so chiều cao từng trang trước / sau khi điền, giảm "scale" in cho trang cao nhất vẫn vừa */
function keepPages(sx0, sx) {
  const dh = (x) => parseFloat(attr(/<sheetFormatPr\b[^>]*>/.exec(x)?.[0] || '', 'defaultRowHeight')) || 15;
  const heights = (x) => { const m = {}; for (const r of x.matchAll(/<row r="(\d+)"([^>]*)>/g)) { const h = attr(r[0], 'ht'); if (h) m[+r[1]] = parseFloat(h); if (attr(r[0], 'hidden') === '1') m[+r[1]] = 0; } return m; };
  const h0 = heights(sx0); const h1 = heights(sx); const d0 = dh(sx0); const d1 = dh(sx);
  const brks = [...sx.matchAll(/<brk\b[^>]*id="(\d+)"[^>]*man="1"/g)].map((m) => +m[1]).sort((a, b) => a - b);
  const lastRow = Math.max(0, ...[...sx.matchAll(/<row r="(\d+)"/g)].map((m) => +m[1]));
  const bounds = [0, ...brks, lastRow];
  let ratio = 1;
  for (let i = 0; i < bounds.length - 1; i++) {
    let a = 0; let b = 0;
    for (let r = bounds[i] + 1; r <= bounds[i + 1]; r++) { a += h0[r] ?? d0; b += h1[r] ?? d1; }
    if (a > 0 && b > a) ratio = Math.min(ratio, a / b);
  }
  if (ratio >= 1) return sx;
  const m = /<pageSetup\b([^>]*?)(\/?>)/.exec(sx);
  if (!m) return sx;
  const scale = parseInt(attr(m[0], 'scale') || '100', 10);
  const ns = Math.max(40, Math.floor(scale * ratio));
  return sx.replace(m[0], `<pageSetup${m[1].replace(/\s+scale="[^"]*"/, '')} scale="${ns}"${m[2]}`);
}

/**
 * Logo đặt ở góc trái hàng đầu thường đè lên tên / địa chỉ công ty khi nội dung dài (vùng gộp ô kéo hết chiều ngang).
 * Dời vùng gộp ô của các dòng tiêu đề sang bên phải logo, bật xuống dòng và tăng chiều cao hàng cho vừa chữ.
 */
function avoidLogo(zip, sheetPath, sx, refs) {
  const read = (p) => zip.getEntry(p) && zip.readAsText(p, 'utf8');
  const relsPath = sheetPath.replace(/worksheets\/([^/]+)$/, 'worksheets/_rels/$1.rels');
  const dm = /<drawing r:id="([^"]+)"/.exec(sx);
  const rels = read(relsPath);
  if (!dm || !rels) return { sx };
  const dt = new RegExp(`<Relationship\\b[^>]*Id="${dm[1]}"[^>]*Target="([^"]+)"`).exec(rels) || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${dm[1]}"`).exec(rels);
  if (!dt) return { sx };
  const drawing = read(`xl/${dt[1].replace(/^\.\.\//, '').replace(/^\/?xl\//, '')}`);
  if (!drawing) return { sx };

  // kích thước cột (px) & hàng (pt)
  const dw = parseFloat(attr(/<sheetFormatPr\b[^>]*>/.exec(sx)?.[0] || '', 'defaultColWidth')) || 9.140625;
  const dh = parseFloat(attr(/<sheetFormatPr\b[^>]*>/.exec(sx)?.[0] || '', 'defaultRowHeight')) || 15;
  const cols = [...sx.matchAll(/<col\b[^>]*\/>/g)].map((m) => ({ min: +attr(m[0], 'min'), max: +attr(m[0], 'max'), w: parseFloat(attr(m[0], 'width')), hidden: attr(m[0], 'hidden') === '1' }));
  const colPx = (c) => { const d = cols.find((x) => c >= x.min && c <= x.max); if (d?.hidden) return 0; return Math.round(((d ? d.w : dw) * 7) + 5); };
  const rowPt = (r) => { const m = new RegExp(`<row r="${r}"(\\s[^>]*)?>`).exec(sx); const h = m && attr(m[0], 'ht'); return h ? parseFloat(h) : dh; };
  const colX = (c) => { let x = 0; for (let i = 1; i < c; i++) x += colPx(i); return x; }; // mép trái cột c (px)
  const rowY = (r) => { let y = 0; for (let i = 1; i < r; i++) y += rowPt(i) / 0.75; return y; }; // mép trên hàng r (px)

  // ảnh (logo) neo ở vùng đầu trang, bên trái
  const pics = [];
  for (const m of drawing.matchAll(/<xdr:(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b[\s\S]*?<\/xdr:\1>/g)) {
    if (!/<xdr:pic\b/.test(m[0])) continue;
    const from = /<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>(-?\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(-?\d+)<\/xdr:rowOff><\/xdr:from>/.exec(m[0]);
    if (!from) continue;
    const x1 = colX(+from[1] + 1) + (+from[2]) / 9525; const y1 = rowY(+from[3] + 1) + (+from[4]) / 9525;
    let x2; let y2;
    const to = /<xdr:to><xdr:col>(\d+)<\/xdr:col><xdr:colOff>(-?\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(-?\d+)<\/xdr:rowOff><\/xdr:to>/.exec(m[0]);
    if (m[1] === 'twoCellAnchor' && to) { x2 = colX(+to[1] + 1) + (+to[2]) / 9525; y2 = rowY(+to[3] + 1) + (+to[4]) / 9525; } else {
      const ext = /<xdr:ext cx="(\d+)" cy="(\d+)"/.exec(m[0]); if (!ext) continue;
      x2 = x1 + (+ext[1]) / 9525; y2 = y1 + (+ext[2]) / 9525;
    }
    if (+from[3] <= 5 && x1 < 200) pics.push({ x1, y1, x2, y2 });
  }
  if (!pics.length) return { sx };

  let styles = read('xl/styles.xml');
  const xfBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
  const xfs = xfBlock ? [...xfBlock[1].matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]) : [];
  const fonts = [...(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] || '').matchAll(/<font\b[\s\S]*?<\/font>|<font\/>/g)].map((m) => m[0]);
  const added = [];
  const wrapStyle = (s) => { // bản sao kiểu ô có xuống dòng, căn giữa
    const base = xfs[s] || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    let x = base.replace(/<alignment\b[^>]*\/>/, '').replace(/\s+applyAlignment="[^"]*"/, '');
    const al = /<alignment\b[^>]*\/>/.exec(base)?.[0] || '<alignment/>';
    const na = al.replace(/\s+(wrapText|shrinkToFit|horizontal|indent)="[^"]*"/g, '').replace('<alignment', '<alignment horizontal="center" wrapText="1"');
    x = putAlign(x, na);
    added.push(x);
    return xfs.length + added.length - 1;
  };
  const fontPt = (s) => { const f = fonts[+attr(xfs[s] || '', 'fontId') || 0] || ''; return parseFloat(/<sz val="([\d.]+)"/.exec(f)?.[1]) || 11; };

  const merges = [...sx.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g)].map((m) => ({ ref: m[0], c1: colNum(m[1]), r1: +m[2], c2: colNum(m[3]), r2: +m[4] }));
  const textOf = (ref) => refs[ref];
  for (const ref of Object.keys(refs)) {
    const { col, row } = splitRef(ref);
    const mg = merges.find((g) => g.c1 === col && g.r1 === row && g.r2 === row);
    if (!mg) continue;
    const top = rowY(row); const bot = top + rowPt(row) / 0.75;
    const pic = pics.find((p) => p.y1 < bot - 2 && p.y2 > top + 2 && p.x1 <= colX(col) + 5);
    if (!pic) continue;
    const txt = String(textOf(ref) ?? '');
    const cm = new RegExp(`<c r="${ref}"(\\s[^>]*?)?(?:/>|>)`).exec(sx);
    const st = +(cm && attr(cm[0], 's')) || 0;
    const pt = fontPt(st);
    const fullW = colX(mg.c2 + 1) - colX(mg.c1);
    const textW = estW(txt, pt); // ước lượng (px)
    const al = /<alignment\b[^>]*\/>/.exec(xfs[st] || '')?.[0] || '';
    const hz = attr(al, 'horizontal') || 'general';
    const left = hz === 'center' || hz === 'centerContinuous' ? colX(mg.c1) + Math.max(0, (fullW - textW) / 2) : hz === 'right' ? colX(mg.c2 + 1) - textW : colX(mg.c1);
    if (left >= pic.x2 + 2) continue; // chữ không chạm logo
    // cột đầu tiên nằm hẳn bên phải logo
    let nc = mg.c1; while (nc <= mg.c2 && colX(nc) < pic.x2) nc++;
    if (nc > mg.c2 || (colX(mg.c2 + 1) - colX(nc)) < fullW * 0.4) continue;
    const newRef = `${colLetters(nc)}${row}`;
    const ns = wrapStyle(st);
    // chuyển nội dung sang ô mới, ô cũ để trống (giữ kiểu)
    sx = setCell(sx, ref, '');
    sx = setCell(sx, newRef, txt);
    sx = sx.replace(new RegExp(`<c r="${newRef}"(\\s[^>]*?)?(/>|>)`), (all, a = '', close) => `<c r="${newRef}"${a.replace(/\s+s="\d+"/, '')} s="${ns}"${close}`);
    sx = sx.replace(mg.ref, `<mergeCell ref="${newRef}:${colLetters(mg.c2)}${row}"/>`);
    // chiều cao hàng đủ cho số dòng chữ
    const w = colX(mg.c2 + 1) - colX(nc);
    const lines = Math.max(1, Math.ceil(textW / Math.max(40, w - 8)));
    const need = Math.ceil(lines * pt * 1.3 + 3);
    if (need > rowPt(row)) {
      sx = sx.replace(new RegExp(`<row r="${row}"(\\s[^>]*?)?(/?)>`), (all, a = '', close) =>
        `<row r="${row}"${a.replace(/\s+(ht|customHeight)="[^"]*"/g, '')} ht="${need}" customHeight="1"${close}>`);
    }
  }
  if (added.length) {
    styles = styles.replace(/<cellXfs\b([^>]*?)count="\d+"([^>]*)>([\s\S]*?)<\/cellXfs>/, (all, a, b, body) => `<cellXfs${a}count="${xfs.length + added.length}"${b}>${body}${added.join('')}</cellXfs>`);
    zip.updateFile('xl/styles.xml', Buffer.from(styles, 'utf8'));
  }
  return { sx };
}

/**
 * Chữ dài tràn ra ngoài khung in (vd "Ngân hàng: …", tên đơn vị thụ hưởng) → tự xuống dòng trong khung:
 * - ô đã gộp: bật wrapText, tăng chiều cao hàng;
 * - ô đơn: gộp sang các ô trống bên phải tới hết vùng in (lastCol) rồi wrapText.
 */
function wrapLong(zip, sx, edits, lastCol) {
  if (!lastCol) return sx;
  const read = (p) => zip.getEntry(p) && zip.readAsText(p, 'utf8');
  let styles = read('xl/styles.xml');
  if (!styles) return sx;
  const dw = parseFloat(attr(/<sheetFormatPr\b[^>]*>/.exec(sx)?.[0] || '', 'defaultColWidth')) || 9.140625;
  const dh = parseFloat(attr(/<sheetFormatPr\b[^>]*>/.exec(sx)?.[0] || '', 'defaultRowHeight')) || 15;
  const cols = [...sx.matchAll(/<col\b[^>]*\/>/g)].map((m) => ({ min: +attr(m[0], 'min'), max: +attr(m[0], 'max'), w: parseFloat(attr(m[0], 'width')), hidden: attr(m[0], 'hidden') === '1' }));
  const colPx = (c) => { const d = cols.find((x) => c >= x.min && c <= x.max); if (d?.hidden) return 0; return Math.round(((d ? d.w : dw) * 7) + 5); };
  const spanPx = (c1, c2) => { let w = 0; for (let c = c1; c <= c2; c++) w += colPx(c); return w; };
  const rowPt = (r) => { const m = new RegExp(`<row r="${r}"(\\s[^>]*)?>`).exec(sx); const h = m && attr(m[0], 'ht'); return h ? parseFloat(h) : dh; };
  const xfBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
  const xfs = xfBlock ? [...xfBlock[1].matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]) : [];
  const fonts = [...(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles)?.[1] || '').matchAll(/<font\b[\s\S]*?<\/font>|<font\/>/g)].map((m) => m[0]);
  const fontPt = (st) => { const f = fonts[+attr(xfs[st] || '', 'fontId') || 0] || ''; return parseFloat(/<sz val="([\d.]+)"/.exec(f)?.[1]) || 11; };
  const added = []; const cache = {};
  const wrapStyle = (st) => {
    if (cache[st] !== undefined) return cache[st];
    const base = xfs[st] || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    const al = /<alignment\b[^>]*\/>/.exec(base)?.[0];
    if (al && attr(al, 'wrapText') === '1') { cache[st] = st; return st; }
    const na = (al || '<alignment/>').replace(/\s+(wrapText|shrinkToFit|vertical)="[^"]*"/g, '').replace('<alignment', '<alignment vertical="top" wrapText="1"');
    let x = base.replace(/<alignment\b[^>]*\/>/, '').replace(/\s+applyAlignment="[^"]*"/, '');
    x = putAlign(x, na);
    added.push(x); cache[st] = xfs.length + added.length - 1; return cache[st];
  };
  const cellOf = (ref) => new RegExp(`<c r="${ref}"(\\s[^>]*?)?(/>|>([\\s\\S]*?)</c>)`).exec(sx);
  const isEmpty = (ref) => { const m = cellOf(ref); return !m || m[2] === '/>' || !/<v>|<t[ >]|<f[ >]/.test(m[3] || ''); };
  const merges = () => [...sx.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g)].map((m) => ({ c1: colNum(m[1]), r1: +m[2], c2: colNum(m[3]), r2: +m[4] }));
  const inMerge = (c, r) => merges().find((g) => c >= g.c1 && c <= g.c2 && r >= g.r1 && r <= g.r2);
  const rowNeed = {};
  for (const e of edits) {
    const txt = typeof e.value === 'string' ? e.value : '';
    if (!txt) continue;
    const { col, row } = splitRef(e.ref);
    if (col > lastCol) continue;
    const cm = cellOf(e.ref); const st = +(cm && attr(cm[0], 's')) || 0;
    const pt = fontPt(st);
    const textW = estW(txt, pt); // ước lượng độ rộng chữ (px)
    let mg = inMerge(col, row);
    if (mg && (mg.r1 !== mg.r2 || mg.c1 !== col)) continue; // ô gộp nhiều hàng / không phải ô đầu: giữ nguyên
    let c2 = mg ? mg.c2 : col;
    if (textW <= spanPx(col, Math.min(c2, lastCol)) - 6) continue; // vừa khung
    if (!mg) { // ô đơn: mở rộng sang các ô trống bên phải trong vùng in
      let c = col;
      while (c + 1 <= lastCol && isEmpty(`${colLetters(c + 1)}${row}`) && !inMerge(c + 1, row)) c++;
      c2 = c;
      if (c2 > col) {
        const ref = `<mergeCell ref="${e.ref}:${colLetters(c2)}${row}"/>`;
        sx = /<mergeCells\b/.test(sx)
          ? sx.replace(/<mergeCells\b([^>]*?)count="(\d+)"([^>]*)>/, (all, a, n, b) => `<mergeCells${a}count="${+n + 1}"${b}>${ref}`)
          : insertMergeCells(sx, ref);
      }
    } else if (c2 > lastCol) c2 = lastCol;
    const ns = wrapStyle(st);
    sx = sx.replace(new RegExp(`<c r="${e.ref}"(\\s[^>]*?)?(/>|>)`), (all, a = '', close) => `<c r="${e.ref}"${a.replace(/\s+s="\d+"/, '')} s="${ns}"${close}`);
    const lines = Math.max(1, Math.ceil(textW / Math.max(40, spanPx(col, c2) - 8)));
    rowNeed[row] = Math.max(rowNeed[row] || 0, Math.ceil(lines * pt * 1.35 + 4));
  }
  for (const [row, need] of Object.entries(rowNeed)) {
    if (need <= rowPt(row)) continue;
    const re = new RegExp(`<row r="${row}"(\\s[^>]*?)?(/?)>`);
    if (re.test(sx)) sx = sx.replace(re, (all, a = '', close) => `<row r="${row}"${a.replace(/\s+(ht|customHeight)="[^"]*"/g, '')} ht="${need}" customHeight="1"${close}>`);
  }
  if (added.length) {
    styles = styles.replace(/<cellXfs\b([^>]*?)count="\d+"([^>]*)>([\s\S]*?)<\/cellXfs>/, (all, a, b, body) => `<cellXfs${a}count="${xfs.length + added.length}"${b}>${body}${added.join('')}</cellXfs>`);
    zip.updateFile('xl/styles.xml', Buffer.from(styles, 'utf8'));
  }
  return sx;
}

/**
 * @param {Buffer} buffer   file .xlsx gốc
 * @param {string} sheetName
 * @param {Array<{ref:string, value:any}>} edits
 */
function patchXlsx(buffer, sheetName, edits, opts = {}) {
  const zip = new AdmZip(buffer);
  const read = (p) => zip.getEntry(p) && zip.readAsText(p, 'utf8');
  const write = (p, s) => zip.updateFile(p, Buffer.from(s, 'utf8'));
  let ssCache = null;
  const sharedStr = (i) => {
    if (!ssCache) ssCache = [...(read('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlUnesc([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
    return ssCache[i];
  };

  let wbXml = read('xl/workbook.xml');
  let relsXml = read('xl/_rels/workbook.xml.rels');
  const sheets = [...wbXml.matchAll(/<sheet\b[^>]*?name="([^"]*)"[^>]*?r:id="([^"]+)"[^>]*\/>/g)]
    .map((m) => ({ name: xmlUnesc(m[1]), rid: m[2] }));
  const idx = sheets.findIndex((s) => s.name === sheetName);
  if (idx < 0) throw new Error(`Không thấy sheet "${sheetName}" trong file mẫu`);
  const target = (rid) => {
    const m = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(relsXml)
      || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(relsXml);
    const t = m[1].replace(/^\/?xl\//, '').replace(/^\//, '');
    return `xl/${t}`;
  };

  // 1. Ghi giá trị các ô
  const path = target(sheets[idx].rid);
  let sx = read(path);
  const sx0 = sx;
  for (const e of edits) sx = setCell(sx, e.ref, e.value);
  if (opts.layout !== false) {
    // các ô văn bản ở vùng đầu trang (tên, địa chỉ công ty...) – kể cả ô có sẵn trong mẫu
    const head = {};
    for (const m of sx.matchAll(/<c r="([A-Z]+)([1-6])"(\s[^>]*?)?>([\s\S]*?)<\/c>/g)) {
      const t = /t="(\w+)"/.exec(m[3] || '')?.[1];
      let v = null;
      if (t === 'inlineStr') v = xmlUnesc((/<t[^>]*>([\s\S]*?)<\/t>/.exec(m[4]) || [])[1] || '');
      else if (t === 's') v = sharedStr(+(/<v>(\d+)<\/v>/.exec(m[4]) || [])[1]);
      if (v) head[`${m[1]}${m[2]}`] = v;
    }
    try { sx = avoidLogo(zip, path, sx, head).sx; } catch { /* mẫu lạ: giữ nguyên */ }
    // mẫu có ngắt trang thủ công (vd 2 trang trên 1 sheet): Excel bỏ qua ngắt trang khi bật "vừa trang" → giữ thiết lập in gốc
    const manualBreaks = /<rowBreaks\b[^>]*manualBreakCount="[1-9]/.test(sx);
    if (!manualBreaks) sx = fitToPage(sx);
    // Vùng in = khung biểu mẫu (bề ngang theo vùng gộp ô tiêu đề) – bỏ ghi chú / logo lẻ bên ngoài
    const areaM = new RegExp(`<definedName\\b[^>]*name="_xlnm\\.Print_Area"[^>]*localSheetId="${idx}"[^>]*>([^<]*)<|<definedName\\b[^>]*localSheetId="${idx}"[^>]*name="_xlnm\\.Print_Area"[^>]*>([^<]*)<`).exec(wbXml);
    const hasArea = !!areaM;
    const heads = [...sx.matchAll(/<mergeCell ref="[A-Z]+(\d+):([A-Z]+)(\d+)"\/>/g)].filter((m) => +m[1] <= 8);
    const areaCol = areaM && /:\$?([A-Z]+)\$?\d+\s*$/.exec(areaM[1] || areaM[2] || '');
    const printCol = areaCol ? colNum(areaCol[1]) : heads.length ? Math.max(...heads.map((m) => colNum(m[2]))) : 0;
    try { sx = wrapLong(zip, sx, edits, printCol); } catch { /* mẫu lạ: giữ nguyên */ }
    if (manualBreaks) sx = keepPages(sx0, sx); // chữ xuống dòng làm trang cao thêm → thu nhỏ tỷ lệ in để mỗi trang vẫn vừa 1 tờ
    if (!hasArea && heads.length) {
      const lastCol = printCol;
      let lastRow = 1;
      for (const m of sx.matchAll(/<c r="([A-Z]+)(\d+)"(\s[^>]*?)?>([\s\S]*?)<\/c>/g)) if (colNum(m[1]) <= lastCol && /<v>|<t[ >]/.test(m[4]) && +m[2] > lastRow) lastRow = +m[2];
      for (const m of sx.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g)) if (colNum(m[1]) <= lastCol && +m[4] > lastRow) lastRow = +m[4];
      const qn = `'${sheetName.replace(/'/g, "''")}'`;
      const dn = `<definedName name="_xlnm.Print_Area" localSheetId="${idx}">${xmlEsc(qn)}!$A$1:$${colLetters(lastCol)}$${lastRow + 1}</definedName>`;
      // dùng hàm thay thế: chuỗi vùng in có "$A$1" – nếu viết thẳng, "$1" bị hiểu là nhóm bắt → hỏng workbook.xml
      wbXml = /<definedNames>/.test(wbXml) ? wbXml.replace('</definedNames>', () => `${dn}</definedNames>`)
        : wbXml.replace(/(<\/sheets>(?:\s*<functionGroups[^>]*\/>)?(?:\s*<externalReferences>[\s\S]*?<\/externalReferences>)?)/, (all, g) => `${g}<definedNames>${dn}</definedNames>`);
    }
  }

  // 2. Chọn sheet này làm sheet đang mở
  for (let i = 0; i < sheets.length; i++) {
    const p = target(sheets[i].rid);
    let x = i === idx ? sx : read(p);
    if (!x) continue;
    x = x.replace(/(<sheetView\b[^>]*?)\s+tabSelected="[^"]*"/g, '$1');
    if (i === idx) x = x.replace(/<sheetView\b/, '<sheetView tabSelected="1"');
    if (i === idx) sx = x; else write(p, x);
  }
  write(path, sx);
  wbXml = /<workbookView\b[^>]*activeTab=/.test(wbXml)
    ? wbXml.replace(/(<workbookView\b[^>]*?)activeTab="\d+"/, `$1activeTab="${idx}"`)
    : wbXml.replace(/<workbookView\b/, `<workbookView activeTab="${idx}"`);
  // Sheet đang chọn phải nhìn thấy được và nằm trong vùng tab đầu
  wbXml = wbXml.replace(/(<workbookView\b[^>]*?)firstSheet="\d+"/, '$1firstSheet="0"');

  // 3. Buộc Excel tính lại công thức khi mở; bỏ calcChain cũ (tránh lỗi "repair")
  if (/<calcPr\b/.test(wbXml)) {
    wbXml = wbXml.replace(/<calcPr\b([^>]*?)(\/?)>/, (all, attrs, close) =>
      `<calcPr${attrs.replace(/\s+fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${close}>`);
  } else {
    wbXml = wbXml.replace(/(<\/sheets>(?:\s*<functionGroups[^>]*\/>)?(?:\s*<externalReferences>[\s\S]*?<\/externalReferences>)?(?:\s*<definedNames>[\s\S]*?<\/definedNames>)?)/,
      '$1<calcPr fullCalcOnLoad="1"/>');
  }
  write('xl/workbook.xml', wbXml);
  if (zip.getEntry('xl/calcChain.xml')) {
    zip.deleteFile('xl/calcChain.xml');
    relsXml = relsXml.replace(/<Relationship\b[^>]*Target="[^"]*calcChain\.xml"[^>]*\/>/g, '');
    write('xl/_rels/workbook.xml.rels', relsXml);
    const ct = read('[Content_Types].xml');
    write('[Content_Types].xml', ct.replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/g, ''));
  }
  return zip.toBuffer();
}

module.exports = { patchXlsx };
