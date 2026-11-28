/** Dùng chung cho các module con của routes/payables: thư viện, kiểm tra dữ liệu, phạm vi, hàm tiện ích */
const { z } = require('zod');
const { query, tx } = require('../../db');
const { requireAuth, requireRole } = require('../../lib/auth');
const { ah, validate, httpError } = require('../../lib/util');
const { today, addDays } = require('../../lib/period');
const { parseInvoiceXml, extractXmlFiles, importInvoice } = require('../../lib/einvoice');
const { syncGmail, isConfigured, refetchFiles, saveInvoiceFiles } = require('../../lib/gmailSync');
const { getSettings, clearSettingsCache, notify } = require('../../lib/util');
const { detectTemplate, fillTemplate, FIELD_LABEL } = require('../../lib/dnttTemplate');
const { extractFromText, ocrImage, pdfText } = require('../../lib/textExtract');
const { parseInvoiceText, docxText } = require('../../lib/pdfInvoice');
const { can: canPerm } = require('../../lib/perm');
const canEdit = (req, res, next) => (req.user.role === 'admin' || canPerm(req.user, 'payables', 'edit')
  ? next() : res.status(403).json({ error: 'Bạn không có quyền sửa công nợ' }));
/** Điều kiện phạm vi công ty cho bảng payables (alias p) */
/** Phạm vi xem công nợ: mặc định CHỈ khoản của chính mình (owner_id); admin bật "Tất cả mọi người" (header X-Pay-All: 1) thì theo phạm vi công ty như cũ */
function scope(user, params) {
  if (!user._payAll) { params.push(user.id); return `p.owner_id = $${params.length}`; }
  const sc = canPerm(user, 'payables', 'view');
  if (sc !== 'group') {
    params.push([user.company_id, ...(user.scope_company_ids || [])].filter(Boolean));
    return `p.company_id = ANY($${params.length}::int[])`;
  }
  return 'TRUE';
}
/** NCC riêng từng người (admin "Tất cả mọi người" thấy hết) */
function supScope(user, params, alias = 's') {
  if (user._payAll) return 'TRUE';
  params.push(user.id); return `${alias}.owner_id = $${params.length}`;
}
async function ownSupplier(user, id, c = { query }) {
  const params = [id];
  const s = (await c.query(`SELECT s.* FROM suppliers s WHERE s.id = $1 AND ${supScope(user, params)}`, params)).rows[0];
  if (!s) throw httpError(404, 'Không tìm thấy nhà cung cấp');
  return s;
}
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = dateStr.optional().nullable().or(z.literal('')).transform((v) => v || null);
const money = z.coerce.number().int('số tiền phải là số nguyên (VNĐ)').positive('phải lớn hơn 0').max(1e15);
const { uniqueSupplierCode } = require('../../lib/supplierCode');
const { logPayable } = require('../../lib/payableLog');
const who = (req) => req.user.full_name;
/* ======================= NHẬP HÓA ĐƠN ĐIỆN TỬ ======================= */
const dueDays = async () => parseInt((await getSettings()).payable_due_days || '30', 10);
/** Trạng thái kết nối Gmail */
/** Thông báo cho người quản lý công nợ khi có hóa đơn / NCC mới */
async function alertNew(req, r, what) {
  if (!r.created.length && !r.new_suppliers.length) return;
  const users = [req.user.id]; // công nợ riêng từng người: chỉ báo cho chính người đồng bộ / nhập
  const msg = `${what}: ${r.created.length} hóa đơn mới (${Number(r.total_amount || 0).toLocaleString('vi-VN')} đ)${r.new_suppliers.length ? `, ${r.new_suppliers.length} NCC mới: ${r.new_suppliers.slice(0, 3).join(', ')}${r.new_suppliers.length > 3 ? '…' : ''}` : ''}`;
  await notify(users, msg, '/payables?tab=log');
}
const LIST_SQL = (where) => `
  SELECT p.*, (p.amount - p.paid_amount) AS remaining,
         s.name AS supplier_name, s.code AS supplier_code, s.tax_code AS supplier_tax_code,
         s.bank_account AS supplier_bank_account, s.bank_name AS supplier_bank_name,
         c.name AS company_name, c.address AS company_address, d.name AS department_name,
         (SELECT full_name FROM users ou WHERE ou.id = p.owner_id) AS owner_name,
         (p.due_date < CURRENT_DATE AND p.status IN ('unpaid','partial')) AS is_overdue,
         CASE WHEN p.status IN ('unpaid','partial') AND p.due_date IS NOT NULL THEN CURRENT_DATE - p.due_date END AS days_overdue,
         (SELECT COALESCE(json_agg(json_build_object('id', a.id, 'name', a.file_name, 'mime', a.mime) ORDER BY a.id), '[]')
            FROM payable_attachments a WHERE a.payable_id = p.id) AS files
    FROM payables p
    JOIN suppliers s ON s.id = p.supplier_id
    JOIN companies c ON c.id = p.company_id
    LEFT JOIN departments d ON d.id = p.department_id
   WHERE ${where}`;
async function loadPayable(user, id) {
  const params = [id];
  const { rows } = await query(`${LIST_SQL(`p.id = $1 AND ${scope(user, params)}`)}`, params);
  if (!rows[0]) throw httpError(404, 'Không tìm thấy khoản công nợ');
  return rows[0];
}

module.exports = {
  z,
  query,
  tx,
  requireAuth,
  requireRole,
  ah,
  validate,
  httpError,
  today,
  addDays,
  parseInvoiceXml,
  extractXmlFiles,
  importInvoice,
  syncGmail,
  isConfigured,
  refetchFiles,
  saveInvoiceFiles,
  getSettings,
  clearSettingsCache,
  notify,
  detectTemplate,
  fillTemplate,
  FIELD_LABEL,
  extractFromText,
  ocrImage,
  pdfText,
  parseInvoiceText,
  docxText,
  canPerm,
  canEdit,
  scope,
  supScope,
  ownSupplier,
  dateStr,
  optDate,
  money,
  uniqueSupplierCode,
  logPayable,
  who,
  dueDays,
  alertNew,
  LIST_SQL,
  loadPayable,
};
