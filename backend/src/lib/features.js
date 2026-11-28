/**
 * Bật / tắt ứng dụng và tính năng con trên toàn hệ thống (Quản trị → Cấu hình → Ứng dụng & tính năng).
 * Tắt = ẩn khỏi menu với mọi người (kể cả admin) + chặn API; dữ liệu giữ nguyên, bật lại dùng như cũ.
 * Lưu ở settings.features_off = JSON mảng mã tính năng.
 * api: tiền tố đường dẫn API (chuỗi) hoặc RegExp; ui: đường dẫn trang ('/x' khớp /x và /x/...; '/x?view=a' khớp đúng tham số; '=/' khớp đúng '/').
 */
const { getSettings } = require('./util');

const FEATURES = [
  { code: 'feed', name: 'Bảng tin nội bộ', desc: 'Trang chủ kiểu mạng xã hội nội bộ', api: ['/api/feed'], ui: ['=/'] },
  { code: 'chat', name: 'Tin nhắn', desc: 'Chat nội bộ 1-1 và nhóm', api: ['/api/chat'], ui: ['/chat'] },
  { code: 'report', name: 'Báo cáo công việc', desc: 'Báo cáo ngày / tuần / tháng, báo cáo phòng ban, mẫu báo cáo',
    api: ['/api/reports', '/api/report-forms', '/api/dept-reports'], ui: ['/my-reports', '/reports', '/submission', '/dept-reports', '/report-forms'] },
  { code: 'work', name: 'Công việc & dự án (Work+)', desc: 'Công việc, dự án, việc lặp lại, khối lượng công việc',
    api: ['/api/tasks', '/api/projects', '/api/workload', '/api/work', '/api/workplus', '/api/workflows', '/api/biz-contracts', '/api/fin-reports'],
    ui: ['/workplus', '/tasks', '/projects', '/workload', '/work'] },
  { code: 'wa', parent: 'work', name: 'WhatsApp', desc: 'WhatsApp nhắc tôi, WhatsApp nhóm, nhập đoạn chat, webhook',
    api: ['/api/workplus/wa'], ui: ['/workplus?view=whatsapp', '/workplus?view=wa-group'] },
  { code: 'workflow', parent: 'work', name: 'Quy trình', desc: 'Quy trình nhiều bước (kiểu Base Workflow)', api: ['/api/workflows'], ui: ['/workplus?view=flow'] },
  { code: 'biz_contract', parent: 'work', name: 'Hợp đồng mua / bán', desc: 'Soạn, góp ý, trình duyệt hợp đồng mua bán', api: ['/api/biz-contracts'], ui: ['/workplus?view=contracts'] },
  { code: 'fin_report', parent: 'work', name: 'Báo cáo tài chính', desc: 'Nộp báo cáo, dashboard tài chính', api: ['/api/fin-reports'], ui: ['/workplus?view=finance'] },
  { code: 'hrm', name: 'Nhân sự (HRM)', desc: 'Hồ sơ, hợp đồng lao động, nghỉ phép, chấm công…', api: ['/api/hrm'], ui: ['/hrm'] },
  { code: 'hrm_payroll', parent: 'hrm', name: 'Bảng lương', desc: 'Tính lương, phiếu lương', api: ['/api/hrm/payroll'], ui: ['/hrm/payroll'] },
  { code: 'hrm_contract_batch', parent: 'hrm', name: 'Tạo hợp đồng hàng loạt', desc: 'Tạo HĐ từ mẫu Word / Excel', api: ['/api/hrm/contract-gen'], ui: ['/hrm/contracts/batch'] },
  { code: 'hrm_reports', parent: 'hrm', name: 'Báo cáo nhân sự', desc: 'Dashboard báo cáo nhân sự', api: ['/api/hrm/dash'], ui: ['/hrm/reports'] },
  { code: 'office', name: 'Office (Văn thư)', desc: 'Công văn đi / đến, thông báo, quyết định, kho mẫu', api: ['/api/office'], ui: ['/office'] },
  { code: 'office_nd30', parent: 'office', name: 'Soạn văn bản chuẩn NĐ 30', desc: 'Soạn Quyết định / Công văn / Thông báo đúng thể thức', api: ['/api/office/nd30'], ui: [] },
  { code: 'office_publish', parent: 'office', name: 'Ban hành lên Bảng tin', desc: 'Đề nghị và duyệt đăng văn bản lên Bảng tin',
    api: [/^\/api\/office\/docs\/\d+\/publish/, '/api/office/publish-queue'], ui: [] },
  { code: 'asset', name: 'Tài sản', desc: 'Quản lý tài sản, cho mượn – trả, kiểm kê', api: ['/api/assets'], ui: ['/assets'] },
  { code: 'sales', name: 'Bán hàng', desc: 'Bảng kê hóa đơn bán hàng, tổng hợp theo khách', api: ['/api/sales'], ui: ['/sales'] },
  { code: 'payables', name: 'Công nợ phải trả', desc: 'Công nợ NCC, đề nghị thanh toán, nhà cung cấp',
    api: ['/api/payables', '/api/ai-tools'], ui: ['/payables', '/suppliers', '/dntt-templates', '/ai-tools'] },
  { code: 'payables_gmail', parent: 'payables', name: 'Đồng bộ hóa đơn từ Gmail', desc: 'Lấy hóa đơn điện tử từ hộp thư Gmail', api: ['/api/payables/gmail'], ui: [] },
  { code: 'ai_tools', parent: 'payables', name: 'Theo dõi tài khoản AI', desc: 'Tài khoản, hóa đơn, bảng kê chi phí công cụ AI', api: ['/api/ai-tools'], ui: ['/ai-tools'] },
  { code: 'ai_ask', name: 'Nút "Hỏi AI"', desc: 'Hỏi AI trong Công nợ, Báo cáo tài chính, Bán hàng (không ảnh hưởng AI đọc chứng từ)',
    api: [/^\/api\/[a-z-]+\/ai-ask(\/|$)/], ui: [] },
];
const BY = Object.fromEntries(FEATURES.map((f) => [f.code, f]));

function offList(settings) {
  try { const a = JSON.parse(settings.features_off || '[]'); return Array.isArray(a) ? a.filter((c) => BY[c]) : []; } catch { return []; }
}
/** Mã đang tắt, gồm cả tính năng con của ứng dụng bị tắt */
function effectiveOff(settings) {
  const off = new Set(offList(settings));
  for (const f of FEATURES) if (f.parent && off.has(f.parent)) off.add(f.code);
  return [...off];
}
async function getOff() { return effectiveOff(await getSettings()); }
async function isOff(code) { return (await getOff()).includes(code); }

const matchApi = (p, path) => (p instanceof RegExp ? p.test(path) : path === p || path.startsWith(p + '/'));
const ALWAYS = ['/api/auth', '/api/features'];

/** Middleware chặn API của tính năng đang tắt */
async function featureGate(req, res, next) {
  try {
    const path = req.originalUrl.split('?')[0];
    if (ALWAYS.some((p) => matchApi(p, path))) return next();
    const off = await getOff();
    if (!off.length) return next();
    const hit = FEATURES.find((f) => off.includes(f.code) && f.api.some((p) => matchApi(p, path)));
    if (!hit) return next();
    return res.status(403).json({ error: `Tính năng "${hit.name}" đang tắt (Quản trị → Cấu hình → Ứng dụng & tính năng)`, feature_off: hit.code });
  } catch (e) { return next(e); }
}

/** Danh mục gửi trình duyệt (RegExp không cần) */
const catalog = () => FEATURES.map(({ code, parent, name, desc, ui }) => ({ code, parent: parent || null, name, desc, ui }));

/** Gửi kèm /auth/me: mã đang tắt + đường dẫn trang của chúng để ẩn menu / chặn trang */
async function forUser() {
  const off = await getOff();
  return { features_off: off, features_off_ui: FEATURES.filter((f) => off.includes(f.code) && f.ui.length).map((f) => ({ code: f.code, name: f.name, ui: f.ui })) };
}

module.exports = { forUser, FEATURES, offList, effectiveOff, getOff, isOff, featureGate, catalog };
