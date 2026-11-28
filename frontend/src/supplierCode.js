/* Bản sao từ backend/src/lib/supplierCode.js */
const LEGAL = [
  'tổng công ty cổ phần', 'tổng công ty tnhh', 'tổng công ty', 'công ty cổ phần', 'công ty trách nhiệm hữu hạn', 'công ty tnhh', 'công ty cp', 'công ty', 'cong ty', 'cty cổ phần', 'cty tnhh', 'cty cp', 'cty', 'ctcp', 'ct cp',
  'doanh nghiệp tư nhân', 'dntn', 'hộ kinh doanh', 'hkd', 'chi nhánh', 'cn',
  'cổ phần', 'trách nhiệm hữu hạn', 'tnhh', 'cp',
  'một thành viên', '1 thành viên', 'hai thành viên trở lên', 'hai thành viên', 'mtv', '2tv',
  'joint stock company', 'company limited', 'co., ltd', 'co.,ltd', 'co. ltd', 'co ltd', 'ltd', 'jsc', 'corporation', 'corp',
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const START = new RegExp(`^\\s*(?:${LEGAL.map(esc).join('|')})(?=[\\s.,\\-–:]|$)[\\s.,\\-–:]*`, 'iu');
const END = new RegExp(`[\\s.,\\-–]+(?:${LEGAL.map(esc).join('|')})\\.?\\s*$`, 'iu');

export function supplierShortName(name) {
  let s = String(name || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 6; i++) {
    const t = s.replace(START, '').replace(END, '').trim();
    if (t === s || !t) break;
    s = t;
  }
  s = s.replace(/^["'“”(\s-]+|["'“”)\s-]+$/g, '').trim();
  return (s || String(name || '').trim()).slice(0, 100);
}

