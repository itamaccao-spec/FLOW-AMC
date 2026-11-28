/**
 * Mã nhà cung cấp = tên công ty bỏ phần loại hình doanh nghiệp
 *   "CTCP Việt Thái Dương"                    -> "Việt Thái Dương"
 *   "CÔNG TY TNHH MỘT THÀNH VIÊN HOÀNG LONG"  -> "HOÀNG LONG"
 */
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

function supplierShortName(name) {
  let s = String(name || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 6; i++) {
    const t = s.replace(START, '').replace(END, '').trim();
    if (t === s || !t) break;
    s = t;
  }
  s = s.replace(/^["'“”(\s-]+|["'“”)\s-]+$/g, '').trim();
  return (s || String(name || '').trim()).slice(0, 100);
}

/** Mã chưa trùng: thêm " 2", " 3"… nếu đã có */
async function uniqueSupplierCode(q, name, excludeId = null, ownerId = null) {
  const base = supplierShortName(name).slice(0, 95);
  for (let i = 1; i < 50; i++) {
    const code = i === 1 ? base : `${base} ${i}`;
    const { rows } = await q('SELECT id FROM suppliers WHERE lower(code) = lower($1) AND id <> COALESCE($2, 0) AND owner_id IS NOT DISTINCT FROM $3', [code, excludeId, ownerId]); // mã duy nhất trong NCC của từng người
    if (!rows[0]) return code;
  }
  return `${base} ${Date.now() % 100000}`;
}

module.exports = { supplierShortName, uniqueSupplierCode };
