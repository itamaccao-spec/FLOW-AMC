/**
 * Đồng bộ nhân sự Fastwork HRM <-> AMACCAO
 *  - FIELDS: danh sách trường giống y Fastwork (tên cột Excel "Xuất dữ liệu" + form hồ sơ), ánh xạ sang bảng users / employee_profiles
 *  - parseSheet: đọc file Excel/CSV xuất từ Fastwork (tự dò dòng tiêu đề, chấp nhận tên cột gần đúng)
 */
const XLSX = require('xlsx');

// [khóa, tiêu đề Fastwork, kiểu, nơi lưu ('u' = users, 'p' = employee_profiles, 'x' = xử lý riêng), các tên khác]
const FIELDS = [
  ['employee_code', 'Mã nhân viên', 'text', 'u', ['mã nv', 'ma nhan vien']],
  ['full_name', 'Tên nhân viên', 'text', 'u', ['họ tên', 'họ và tên', 'tên']],
  ['profile_kind', 'Loại hồ sơ nhân viên', 'text', 'x', ['loại hồ sơ', 'trạng thái hồ sơ', 'trạng thái']],
  ['has_extra_info', 'Có bổ sung thông tin', 'text', 'p', []],
  ['hire_date', 'Ngày bắt đầu làm việc', 'date', 'p', ['ngày vào làm']],
  ['resign_date', 'Ngày kết thúc làm việc', 'date', 'p', ['ngày nghỉ việc']],
  ['probation_start', 'Ngày bắt đầu thử việc', 'date', 'p', []],
  ['probation_period', 'Thời gian thử việc', 'text', 'p', []],
  ['probation_end', 'Ngày kết thúc thử việc', 'date', 'p', []],
  ['apprentice_start', 'Ngày bắt đầu học việc', 'date', 'p', []],
  ['apprentice_period', 'Thời gian học việc', 'text', 'p', []],
  ['apprentice_end', 'Ngày kết thúc học việc', 'date', 'p', []],
  ['gender', 'Giới tính', 'gender', 'p', []],
  ['birth_date', 'Ngày sinh', 'date', 'p', []],
  ['marital_status', 'Tình trạng hôn nhân', 'text', 'p', []],
  ['personal_tax_code', 'MST Cá nhân', 'text', 'p', ['mã số thuế cá nhân', 'mst']],
  ['phone', 'Số điện thoại', 'text', 'u', ['điện thoại']],
  ['work_phone', 'Điện thoại công việc', 'text', 'p', []],
  ['personal_email', 'Email cá nhân', 'text', 'p', ['email']],
  ['email', 'Email công việc', 'text', 'u', []],
  ['company_name', 'Công ty', 'text', 'x', ['tên công ty', 'công ty/đơn vị', 'pháp nhân', 'đơn vị công tác', 'tên đơn vị', 'company']],
  ['source_department', 'Phòng ban', 'text', 'x', ['phòng/ban', 'bộ phận làm việc']],
  ['branch', 'Chi nhánh/Bộ phận', 'text', 'p', ['chi nhánh', 'bộ phận']],
  ['unit_tree', 'Cây đơn vị', 'text', 'p', []],
  ['position', 'Vị trí công việc', 'text', 'u', ['chức danh', 'chức vụ']],
  ['concurrent_positions', 'Kiêm nhiệm vị trí', 'text', 'p', []],
  ['work_location', 'Địa bàn làm việc', 'text', 'p', []],
  ['hometown', 'Quê quán', 'text', 'p', []],
  ['ethnicity', 'Dân tộc', 'text', 'p', []],
  ['religion', 'Tôn giáo', 'text', 'p', []],
  ['id_number', 'Số CMND', 'text', 'p', ['số cmnd/cccd', 'số cccd', 'cmnd/cccd', 'cccd']],
  ['id_issue_date', 'Ngày cấp CMND', 'date', 'p', ['ngày cấp cmnd/cccd', 'ngày cấp']],
  ['id_expiry_date', 'Ngày hết hạn CMND/CCCD', 'date', 'p', ['ngày hết hạn cmnd']],
  ['id_issue_place', 'Nơi cấp CMND', 'text', 'p', ['nơi cấp cmnd/cccd', 'nơi cấp']],
  ['permanent_address', 'Địa chỉ thường trú', 'text', 'p', []],
  ['current_address', 'Địa chỉ tạm trú', 'text', 'p', ['chỗ ở hiện tại']],
  ['bank_name', 'Ngân hàng', 'text', 'p', []],
  ['bank_account', 'STK Ngân hàng', 'text', 'p', ['số tài khoản', 'stk']],
  ['pay_via_bank', 'Trả lương qua ngân hàng', 'bool', 'p', []],
  ['bank_salary', 'Lương trả qua ngân hàng', 'money', 'p', []],
  ['annual_leave_days', 'Số ngày phép năm', 'number', 'p', []],
  ['education_level', 'Trình độ đào tạo', 'text', 'p', ['trình độ']],
  ['training_certificates', 'Chứng chỉ bồi dưỡng', 'text', 'p', []],
  ['political_theory', 'Lý luận chính trị', 'text', 'p', []],
  ['social_insurance_no', 'Số sổ BHXH', 'text', 'p', []],
  ['health_insurance_no', 'Số thẻ BHYT', 'text', 'p', []],
  ['synology_account', 'Tài khoản Synology', 'text', 'p', []],
  ['documents_note', 'Hồ sơ', 'text', 'p', []],
  ['source_created_at', 'Ngày tạo', 'text', 'p', []],
  ['source_updated_at', 'Ngày cập nhật', 'text', 'p', []],
];

// Loại hồ sơ Fastwork -> trạng thái / loại hình bên AMACCAO
const KIND_MAP = {
  'chinh thuc': { work_status: 'working', employment_type: 'fulltime' },
  'dang thu viec': { work_status: 'probation', employment_type: 'probation' },
  'thu viec': { work_status: 'probation', employment_type: 'probation' },
  'hoc viec': { work_status: 'probation', employment_type: 'intern' },
  'dang hoc viec': { work_status: 'probation', employment_type: 'intern' },
  'nghi viec': { work_status: 'resigned' },
  'het han hop dong': { work_status: 'working' },
  'nghi thai san': { work_status: 'maternity' },
  'nhan vien ngoai': { work_status: 'working', employment_type: 'collaborator' },
};
const KIND_LABEL = { working: 'Chính thức', probation: 'Đang thử việc', resigned: 'Nghỉ việc', maternity: 'Nghỉ thai sản', suspended: 'Chính thức' };

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd')
  .toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim();

const HEADER_INDEX = new Map();
for (const [key, label, , , aliases] of FIELDS) {
  for (const h of [label, ...aliases]) if (!HEADER_INDEX.has(norm(h))) HEADER_INDEX.set(norm(h), key);
}
// một số tên cột form Fastwork khác với tên cột xuất
HEADER_INDEX.set(norm('Họ tên'), 'full_name');
HEADER_INDEX.set(norm('Email'), 'personal_email');

function okDate(y, m, d) {
  const Y = +y; const M = +m; const D = +d;
  if (!(Y >= 1900 && Y <= 2100 && M >= 1 && M <= 12 && D >= 1)) return null;
  if (D > new Date(Y, M, 0).getDate()) return null;
  return `${Y}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;
}
function toDate(v) { const r = toDate0(v); if (!r) return null; const [y, m, d] = r.split('-'); return okDate(y, m, d); }
function toDate0(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'number' && v > 1000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}
function convert(type, v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') v = v.trim();
  if (v === '') return null;
  switch (type) {
    case 'date': return toDate(v);
    case 'gender': { const n = norm(v); return n.startsWith('nam') || n === 'male' ? 'male' : n.startsWith('nu') || n === 'female' ? 'female' : n ? 'other' : null; }
    case 'bool': { const n = norm(v); return ['co', 'x', '1', 'true', 'yes', 'da'].includes(n) ? true : ['khong', '0', 'false', 'no'].includes(n) ? false : null; }
    case 'money': case 'number': { const n = Number(String(v).replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; }
    default: return String(v).replace(/\s+/g, ' ').slice(0, 2000);
  }
}

/** Đọc file → { headers: [{col, key}], rows: [{key: value}] , unknown: [tên cột không nhận ra] } */
function parseSheet(buf, extra = []) {
  // extra: trường tùy chỉnh [{key: 'custom.xxx', label, type}]
  const IDX = new Map(HEADER_INDEX);
  extra.forEach((f) => IDX.set(norm(f.label), f.key));
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const hi = aoa.slice(0, 20).findIndex((r) => (r || []).some((c) => ['employee_code', 'full_name'].includes(IDX.get(norm(c)))) &&
      (r || []).filter((c) => IDX.has(norm(c))).length >= 2);
    if (hi < 0) continue;
    const head = aoa[hi].map((c) => (c == null ? '' : String(c).trim()));
    const keys = head.map((h) => IDX.get(norm(h)) || null);
    const typeOf = Object.fromEntries([...FIELDS.map((f) => [f[0], f[2]]), ...extra.map((f) => [f.key, f.type === 'date' ? 'date' : ['number', 'integer'].includes(f.type) ? 'number' : 'text'])]);
    const rows = [];
    for (const r of aoa.slice(hi + 1)) {
      const o = {};
      keys.forEach((k, i) => { if (k && o[k] == null) o[k] = convert(typeOf[k], r[i]); });
      if (!o.employee_code && !o.full_name) continue;
      if (o.employee_code) o.employee_code = String(o.employee_code).trim().slice(0, 30);
      rows.push(o);
    }
    return { sheet: name, headers: head.filter(Boolean), matched: head.filter((h, i) => h && keys[i]), unknown: head.filter((h, i) => h && !keys[i]), rows };
  }
  throw Object.assign(new Error('Không tìm thấy dòng tiêu đề có cột "Mã nhân viên" / "Tên nhân viên" trong file'), { status: 400 });
}

function kindToStatus(kind) {
  return KIND_MAP[norm(kind)] || null;
}

module.exports = { FIELDS, KIND_MAP, KIND_LABEL, parseSheet, kindToStatus, norm, toDate, convert };
