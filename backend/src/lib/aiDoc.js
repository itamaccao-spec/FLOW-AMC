/**
 * Dùng AI (khóa ở Quản trị → Kết nối AI) để đọc chứng từ công nợ: hóa đơn PDF/ảnh không có XML,
 * phiếu đề nghị thanh toán của NCC, giấy tờ / ảnh thông tin nhà cung cấp.
 * Trả các trường giống bộ đọc theo quy tắc (FIELDS của payables) + thông tin liên hệ NCC.
 */
const AI = require('./ai');

const PROMPT = `Bạn là kế toán công nợ ở Việt Nam. Đọc chứng từ (hóa đơn GTGT, phiếu đề nghị thanh toán, báo giá, giấy đề nghị chuyển khoản,
thông tin công ty / chữ ký email / ảnh chụp danh thiếp, giấy phép kinh doanh…) và trả về DUY NHẤT một JSON (trường nào không có thì null, không đoán):
{"doc_type": "hoa_don | de_nghi_thanh_toan | thong_tin_ncc | khac",
 "seller_name": "tên đầy đủ bên bán / bên nhận tiền / nhà cung cấp",
 "seller_tax_code": "mã số thuế bên bán (chỉ chữ số và dấu -)",
 "seller_address": "địa chỉ bên bán", "seller_phone": "điện thoại", "seller_email": "email", "contact_name": "người liên hệ",
 "account_holder": "tên chủ tài khoản nhận tiền", "bank_account": "số tài khoản nhận tiền (chỉ chữ số)", "bank_name": "ngân hàng + chi nhánh",
 "buyer_name": "tên bên mua / bên thanh toán", "buyer_tax_code": "MST bên mua",
 "invoice_no": "số hóa đơn (chỉ số, bỏ số 0 đứng đầu không cần thiết)", "invoice_series": "ký hiệu hóa đơn (VD 1C25TAA)", "invoice_date": "YYYY-MM-DD",
 "amount": tổng số tiền phải thanh toán bằng VNĐ (số nguyên, đã gồm thuế),
 "content": "nội dung thanh toán ngắn gọn, bắt đầu bằng 'Thanh toán tiền …'"}`;

const s = (v) => (v == null || v === 'null' || String(v).trim() === '' ? null : String(v).trim());
const digits = (v) => (s(v) ? String(v).replace(/[^\d]/g, '') || null : null);
function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.round(v);
  const t = String(v).replace(/[^\d.,]/g, '');
  const n = Number(/,\d{3}(\D|$)|\.\d{3}(\D|$)/.test(t) ? t.replace(/[.,]/g, '') : t.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(s(v) || '') ? s(v) : (s(v) && /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.test(v) ? v.replace(/.*?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}).*/, (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`) : null));

/** input: { text } hoặc { data (base64), mime }. Trả { fields, ai, model } */
async function aiReadDoc(input, { userId = null, purpose = 'payables-doc' } = {}) {
  const parts = input.text
    ? [{ text: `${PROMPT}\n\nNội dung chứng từ:\n"""\n${String(input.text).slice(0, 20000)}\n"""` }]
    : [{ inline_data: { mime_type: input.mime, data: input.data } }, { text: PROMPT }];
  const r = await AI.generate(parts, { purpose, userId, timeoutMs: 60000 });
  let j;
  try { j = JSON.parse((r.text.match(/\{[\s\S]*\}/) || [r.text])[0]); } catch { throw new Error('AI trả kết quả không đọc được'); }
  const tax = s(j.seller_tax_code) ? String(j.seller_tax_code).replace(/[^\d-]/g, '') || null : null;
  const fields = {
    seller_name: s(j.seller_name), seller_tax_code: tax, seller_address: s(j.seller_address),
    seller_phone: s(j.seller_phone), seller_email: s(j.seller_email), contact_name: s(j.contact_name), account_holder: s(j.account_holder),
    bank_account: digits(j.bank_account), bank_name: s(j.bank_name),
    buyer_name: s(j.buyer_name), buyer_tax_code: s(j.buyer_tax_code) ? String(j.buyer_tax_code).replace(/[^\d-]/g, '') || null : null,
    invoice_no: s(j.invoice_no) ? String(j.invoice_no).replace(/^0+(?=\d)/, '').slice(0, 20) : null, invoice_series: s(j.invoice_series)?.slice(0, 20) || null,
    invoice_date: date(j.invoice_date), amount: num(j.amount), content: s(j.content)?.slice(0, 500) || null, doc_type: s(j.doc_type),
  };
  return { fields, ai: r.key_name, model: r.model };
}

/** Gộp: kết quả AI ưu tiên, quy tắc bù chỗ AI để trống; giữ các khóa khớp danh mục (company/supplier) của bộ đọc quy tắc */
function mergeFields(ai, rule = {}) {
  const out = { ...rule };
  for (const [k, v] of Object.entries(ai || {})) if (v != null && v !== '') out[k] = v;
  return out;
}

module.exports = { aiReadDoc, mergeFields };
