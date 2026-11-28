/**
 * Định nghĩa các phân hệ HRM kiểu Base dùng chung bảng hr_records / hr_catalogs.
 * Mỗi phân hệ: nhãn, nhóm menu, danh mục đi kèm, trạng thái, các trường (lưu trong data JSONB
 * hoặc cột chuẩn: title, record_date, date_from, date_to, amount, catalog_id).
 *
 * Kiểu trường: text | textarea | number | money | date | select | user | catalog | bool | position | dept
 * col: cột chuẩn của bảng (title, record_date, date_from, date_to, amount, catalog_id) – còn lại lưu trong data
 * list: hiện ở danh sách
 */
const S = {
  approval: { pending: ['Chờ duyệt', 'amber'], approved: ['Đã duyệt', 'green'], rejected: ['Từ chối', 'red'] },
  active: { active: ['Đang áp dụng', 'green'], pending: ['Chờ xử lý', 'amber'], stopped: ['Đã dừng', 'gray'] },
  plan: { planned: ['Kế hoạch', 'gray'], doing: ['Đang thực hiện', 'blue'], done: ['Hoàn thành', 'green'], cancelled: ['Hủy', 'red'] },
  asset: { assigned: ['Đang giữ', 'blue'], returned: ['Đã thu hồi', 'green'], lost: ['Mất / hỏng', 'red'] },
  nomination: { nominated: ['Đề cử', 'amber'], approved: ['Đã trao', 'green'], rejected: ['Không duyệt', 'red'] },
  benefit: { registered: ['Đăng ký', 'amber'], approved: ['Đã duyệt', 'blue'], paid: ['Đã chi', 'green'], rejected: ['Từ chối', 'red'] },
  job: { available: ['Khả dụng', 'green'], unavailable: ['Không khả dụng', 'gray'] },
};

const MODULES = {
  /* ---------- Phát triển sự nghiệp ---------- */
  recruit: {
    label: 'Nhận tuyển', group: 'careers', catalog: 'recruit_policy', catalogLabel: 'Chính sách nhận tuyển', statuses: S.approval, defaultStatus: 'approved',
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày tiếp nhận', type: 'date', required: true, list: true },
      { key: 'office', label: 'Văn phòng', type: 'catalog', kind: 'office', list: true },
      { key: 'area', label: 'Khu vực / chuyên môn', type: 'catalog', kind: 'area' },
      { key: 'position', label: 'Vị trí công việc', type: 'catalog', kind: 'position', list: true },
      { key: 'amount', col: 'amount', label: 'Lương', type: 'money', list: true },
      { key: 'base_salary', label: 'Lương cơ bản', type: 'money' },
      { key: 'recruiter', label: 'Nhân sự tuyển dụng', type: 'user', list: true },
      { key: 'review', label: 'Đánh giá', type: 'textarea' },
    ],
  },
  career: {
    label: 'Sự nghiệp (thăng tiến, điều chuyển, tăng lương)', short: 'Sự nghiệp', group: 'careers', statuses: S.approval, defaultStatus: 'pending',
    fields: [
      { key: 'kind', label: 'Loại thay đổi', type: 'select', options: ['Thăng chức', 'Điều chuyển', 'Tăng lương', 'Bổ nhiệm', 'Miễn nhiệm', 'Giáng chức', 'Khác'], required: true, list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày hiệu lực', type: 'date', required: true, list: true },
      { key: 'decision_no', label: 'Số quyết định', type: 'text', list: true },
      { key: 'new_position', label: 'Chức danh mới', type: 'text', list: true },
      { key: 'new_department_id', label: 'Phòng ban mới', type: 'dept' },
      { key: 'old_salary', label: 'Lương cũ', type: 'money' },
      { key: 'amount', col: 'amount', label: 'Lương mới', type: 'money', list: true },
      { key: 'note', label: 'Lý do / ghi chú', type: 'textarea' },
    ],
  },
  devplan: {
    label: 'Kế hoạch phát triển', group: 'careers', statuses: S.plan, defaultStatus: 'planned',
    fields: [
      { key: 'title', col: 'title', label: 'Mục tiêu', type: 'text', required: true, list: true },
      { key: 'date_from', col: 'date_from', label: 'Từ ngày', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Đến ngày', type: 'date', list: true },
      { key: 'actions', label: 'Hành động / khóa đào tạo', type: 'textarea' },
      { key: 'result', label: 'Kết quả', type: 'textarea', list: true },
    ],
  },
  improvement: {
    label: 'Yêu cầu cải tiến', group: 'careers', statuses: S.plan, defaultStatus: 'planned',
    fields: [
      { key: 'title', col: 'title', label: 'Nội dung cần cải tiến', type: 'text', required: true, list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày yêu cầu', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Hạn hoàn thành', type: 'date', list: true },
      { key: 'detail', label: 'Chi tiết', type: 'textarea' },
      { key: 'result', label: 'Kết quả', type: 'textarea' },
    ],
  },
  termination: {
    label: 'Thôi việc', group: 'careers', catalog: 'termination_reason', catalogLabel: 'Lý do nghỉ việc', statuses: S.approval, defaultStatus: 'pending',
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày nộp đơn', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Ngày nghỉ việc', type: 'date', required: true, list: true },
      { key: 'decision_no', label: 'Số quyết định thôi việc', type: 'text', list: true },
      { key: 'handover', label: 'Bàn giao công việc / tài sản', type: 'textarea' },
      { key: 'note', label: 'Ghi chú', type: 'textarea' },
    ],
  },
  /* ---------- Bàn giao nghiệp vụ ---------- */
  jobfunction: {
    label: 'Bàn giao nghiệp vụ', group: 'jobfunctions', catalog: 'jobfunction', catalogLabel: 'Nghiệp vụ', catalogRequired: true, statuses: S.job, defaultStatus: 'available',
    fields: [
      { key: 'date_from', col: 'date_from', label: 'Ngày giao', type: 'date', list: true },
      { key: 'backup', label: 'Người dự phòng', type: 'user', list: true },
      { key: 'note', label: 'Ghi chú', type: 'textarea' },
    ],
  },
  /* ---------- Hồ sơ giấy tờ ---------- */
  document: {
    label: 'Giấy tờ nhân viên', group: 'documents', catalog: 'doc_type', catalogLabel: 'Loại giấy tờ', catalogRequired: true, files: true, expiring: true,
    fields: [
      { key: 'title', col: 'title', label: 'Số / tên giấy tờ', type: 'text', list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày cấp', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Ngày hết hạn', type: 'date', list: true },
      { key: 'issuer', label: 'Nơi cấp', type: 'text' },
      { key: 'original', label: 'Đã nộp bản gốc', type: 'bool', list: true },
    ],
  },
  /* ---------- Đề xuất cập nhật thông tin ---------- */
  update_request: {
    label: 'Đề xuất cập nhật thông tin', group: 'requests', statuses: S.approval, defaultStatus: 'pending', selfCreate: true,
    fields: [
      { key: 'title', col: 'title', label: 'Nội dung đề xuất', type: 'text', list: true },
      { key: 'changes', label: 'Thông tin thay đổi', type: 'changes', list: true },
      { key: 'note', label: 'Ghi chú', type: 'textarea' },
    ],
  },
  /* ---------- Chính sách ---------- */
  insurance: {
    label: 'Bảo hiểm', group: 'insurance', catalog: 'insurance_policy', catalogLabel: 'Chính sách bảo hiểm', catalogRequired: true, statuses: S.active, defaultStatus: 'active',
    fields: [
      { key: 'date_from', col: 'date_from', label: 'Tham gia từ', type: 'date', required: true, list: true },
      { key: 'date_to', col: 'date_to', label: 'Đến ngày', type: 'date', list: true },
      { key: 'amount', col: 'amount', label: 'Mức lương đóng BH', type: 'money', list: true },
      { key: 'book_no', label: 'Số sổ BHXH', type: 'text', list: true },
      { key: 'place', label: 'Nơi đăng ký', type: 'text' },
      { key: 'hospital', label: 'Nơi KCB ban đầu', type: 'text' },
    ],
  },
  tax: {
    label: 'Thuế TNCN', group: 'tax', catalog: 'tax_policy', catalogLabel: 'Chính sách thuế', catalogRequired: true, statuses: S.active, defaultStatus: 'active',
    fields: [
      { key: 'date_from', col: 'date_from', label: 'Áp dụng từ', type: 'date', required: true, list: true },
      { key: 'tax_code', label: 'Mã số thuế', type: 'text', list: true },
      { key: 'dependents', label: 'Số người phụ thuộc', type: 'number', list: true },
      { key: 'commit', label: 'Cam kết 08/CK-TNCN', type: 'bool' },
    ],
  },
  benefit: {
    label: 'Phúc lợi', group: 'benefits', catalog: 'benefit_type', catalogLabel: 'Loại phúc lợi', catalogRequired: true, statuses: S.benefit, defaultStatus: 'registered', selfCreate: true,
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày', type: 'date', required: true, list: true },
      { key: 'amount', col: 'amount', label: 'Số tiền', type: 'money', list: true },
      { key: 'note', label: 'Nội dung', type: 'textarea', list: true },
    ],
  },
  /* ---------- Quy định ---------- */
  violation: {
    label: 'Vi phạm quy định', group: 'workrules', catalog: 'workrule', catalogLabel: 'Quy định', catalogRequired: true, statuses: S.approval, defaultStatus: 'approved',
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày vi phạm', type: 'date', required: true, list: true },
      { key: 'level', label: 'Mức độ', type: 'select', options: ['Nhắc nhở', 'Nhẹ', 'Trung bình', 'Nặng'], list: true },
      { key: 'action', label: 'Hình thức xử lý', type: 'select', options: ['Nhắc nhở', 'Khiển trách', 'Kéo dài thời hạn nâng lương', 'Cách chức', 'Sa thải', 'Trừ thưởng / phạt tiền'], list: true },
      { key: 'amount', col: 'amount', label: 'Tiền phạt / trừ thưởng', type: 'money', list: true },
      { key: 'detail', label: 'Mô tả', type: 'textarea' },
    ],
  },
  asset: {
    label: 'Tài sản bàn giao', group: 'assets', catalog: 'asset_group', catalogLabel: 'Nhóm tài sản', statuses: S.asset, defaultStatus: 'assigned', files: true,
    fields: [
      { key: 'title', col: 'title', label: 'Tên tài sản', type: 'text', required: true, list: true },
      { key: 'asset_code', label: 'Mã tài sản / serial', type: 'text', list: true },
      { key: 'date_from', col: 'date_from', label: 'Ngày bàn giao', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Ngày thu hồi', type: 'date', list: true },
      { key: 'amount', col: 'amount', label: 'Giá trị', type: 'money' },
      { key: 'condition', label: 'Tình trạng khi giao', type: 'text' },
    ],
  },
  /* ---------- Thành tựu, ghi nhận ---------- */
  award: {
    label: 'Giải thưởng', group: 'merit', catalog: 'award', catalogLabel: 'Giải thưởng', catalogRequired: true, statuses: S.nomination, defaultStatus: 'nominated', points: true,
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày', type: 'date', required: true, list: true },
      { key: 'reason', label: 'Lý do đề cử', type: 'textarea', list: true },
      { key: 'amount', col: 'amount', label: 'Tiền thưởng', type: 'money', list: true },
      { key: 'decision_no', label: 'Số quyết định', type: 'text' },
    ],
  },
  cert: {
    label: 'Chứng chỉ', group: 'merit', catalog: 'cert', catalogLabel: 'Chứng chỉ', catalogRequired: true, files: true, expiring: true,
    fields: [
      { key: 'title', col: 'title', label: 'Số hiệu', type: 'text', list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày cấp', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Ngày hết hạn', type: 'date', list: true },
      { key: 'issuer', label: 'Đơn vị cấp', type: 'text', list: true },
    ],
  },
  milestone: {
    label: 'Cột mốc', group: 'merit', catalog: 'milestone', catalogLabel: 'Cột mốc', catalogRequired: true,
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày', type: 'date', required: true, list: true },
      { key: 'note', label: 'Ghi chú', type: 'textarea', list: true },
    ],
  },
  appreciation: {
    label: 'Ghi nhận', group: 'merit', catalog: 'appreciation_type', catalogLabel: 'Loại ghi nhận', catalogRequired: true, selfCreate: true, points: true, anyTarget: true,
    fields: [
      { key: 'record_date', col: 'record_date', label: 'Ngày', type: 'date', required: true, list: true },
      { key: 'message', label: 'Lời ghi nhận', type: 'textarea', required: true, list: true },
    ],
  },
  /* ---------- Trong hồ sơ nhân sự ---------- */
  education: {
    label: 'Học vấn', group: 'profile',
    fields: [
      { key: 'title', col: 'title', label: 'Trường / nơi đào tạo', type: 'text', required: true, list: true },
      { key: 'level', label: 'Trình độ', type: 'select', options: ['THPT', 'Trung cấp', 'Cao đẳng', 'Đại học', 'Thạc sĩ', 'Tiến sĩ', 'Chứng chỉ nghề', 'Khác'], list: true },
      { key: 'major', label: 'Chuyên ngành', type: 'text', list: true },
      { key: 'date_from', col: 'date_from', label: 'Từ', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Đến', type: 'date', list: true },
      { key: 'grade', label: 'Xếp loại', type: 'text' },
    ],
  },
  workhistory: {
    label: 'Lịch sử làm việc', group: 'profile',
    fields: [
      { key: 'title', col: 'title', label: 'Công ty', type: 'text', required: true, list: true },
      { key: 'position', label: 'Chức vụ', type: 'text', list: true },
      { key: 'date_from', col: 'date_from', label: 'Từ', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Đến', type: 'date', list: true },
      { key: 'detail', label: 'Mô tả công việc', type: 'textarea' },
    ],
  },
  family: {
    label: 'Gia đình, người phụ thuộc', group: 'profile',
    fields: [
      { key: 'title', col: 'title', label: 'Họ tên', type: 'text', required: true, list: true },
      { key: 'relation', label: 'Quan hệ', type: 'select', options: ['Bố', 'Mẹ', 'Vợ', 'Chồng', 'Con', 'Anh/chị/em', 'Khác'], list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày sinh', type: 'date', list: true },
      { key: 'job', label: 'Nghề nghiệp', type: 'text' },
      { key: 'phone', label: 'Điện thoại', type: 'text', list: true },
      { key: 'dependent', label: 'Người phụ thuộc (giảm trừ gia cảnh)', type: 'bool', list: true },
      { key: 'dep_tax_code', label: 'MST người phụ thuộc', type: 'text' },
      { key: 'date_from', col: 'date_from', label: 'Giảm trừ từ tháng', type: 'date' },
    ],
  },
  feedback: {
    label: 'Đánh giá & phản hồi', group: 'profile',
    fields: [
      { key: 'title', col: 'title', label: 'Kỳ đánh giá', type: 'text', required: true, list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày', type: 'date', list: true },
      { key: 'score', label: 'Điểm (1–5)', type: 'number', list: true },
      { key: 'rank', label: 'Xếp loại', type: 'select', options: ['Xuất sắc', 'Tốt', 'Đạt', 'Cần cải thiện', 'Không đạt'], list: true },
      { key: 'reviewer', label: 'Người đánh giá', type: 'user', list: true },
      { key: 'comment', label: 'Nhận xét', type: 'textarea' },
    ],
  },
  /* ---------- Bảng thông báo / văn bản công ty (không gắn nhân sự) ---------- */
  announcement: {
    label: 'Bảng thông báo & văn bản công ty', group: 'board', catalog: 'board', catalogLabel: 'Bảng / loại văn bản', noUser: true, files: true,
    fields: [
      { key: 'title', col: 'title', label: 'Tiêu đề', type: 'text', required: true, list: true },
      { key: 'record_date', col: 'record_date', label: 'Ngày ban hành', type: 'date', list: true },
      { key: 'date_to', col: 'date_to', label: 'Hiệu lực đến', type: 'date' },
      { key: 'content', label: 'Nội dung', type: 'textarea' },
    ],
  },
};

/** Danh mục cài đặt */
const CATALOGS = {
  office: { label: 'Văn phòng', fields: [{ key: 'address', label: 'Địa chỉ' }, { key: 'company', label: 'Thuộc công ty' }] },
  area: { label: 'Khu vực / Chuyên môn' },
  employee_type: { label: 'Phân loại nhân sự' },
  position: { label: 'Vị trí công việc', fields: [{ key: 'category', label: 'Phân loại (khối)' }, { key: 'salary_min', label: 'Lương từ', type: 'money' }, { key: 'salary_max', label: 'Lương đến', type: 'money' }, { key: 'description', label: 'Mô tả công việc', type: 'textarea' }] },
  jobfunction: { label: 'Nghiệp vụ được giao', fields: [{ key: 'description', label: 'Mô tả', type: 'textarea' }] },
  work_schedule: { label: 'Lịch làm việc', fields: [{ key: 'days', label: 'Ngày làm việc (vd T2–T7)' }, { key: 'shifts', label: 'Ca áp dụng' }] },
  shift: { label: 'Ca làm việc', fields: [{ key: 'start', label: 'Giờ vào', type: 'time' }, { key: 'end', label: 'Giờ ra', type: 'time' }, { key: 'work_value', label: 'Số công', type: 'number' }] },
  timesheet_code: { label: 'Mã chấm công (ký hiệu)', fields: [{ key: 'work_value', label: 'Số công', type: 'number' }, { key: 'paid', label: 'Có lương (1/0)', type: 'number' }] },
  doc_type: { label: 'Phân loại giấy tờ', fields: [{ key: 'required', label: 'Bắt buộc nộp (1/0)', type: 'number' }] },
  termination_reason: { label: 'Lý do nghỉ việc' },
  recruit_policy: { label: 'Chính sách nhận tuyển' },
  insurance_policy: { label: 'Chính sách bảo hiểm', fields: [{ key: 'based_on', label: 'Dựa trên' }, { key: 'employee_rate', label: 'NLĐ đóng (%)', type: 'number' }, { key: 'company_rate', label: 'Công ty đóng (%)', type: 'number' }] },
  tax_policy: { label: 'Chính sách thuế', fields: [{ key: 'method', label: 'Cách tính (progressive / flat)' }, { key: 'rate', label: 'Thuế suất cố định (%)', type: 'number' }] },
  benefit_type: { label: 'Loại phúc lợi', fields: [{ key: 'default_amount', label: 'Mức mặc định', type: 'money' }] },
  workrule: { label: 'Quy định làm việc', fields: [{ key: 'level', label: 'Mức độ' }, { key: 'description', label: 'Nội dung', type: 'textarea' }] },
  asset_group: { label: 'Nhóm tài sản (kể cả tài sản trí tuệ)' },
  award: { label: 'Giải thưởng', fields: [{ key: 'points', label: 'Điểm xếp hạng', type: 'number' }] },
  cert: { label: 'Chứng chỉ', fields: [{ key: 'months', label: 'Hiệu lực (tháng)', type: 'number' }] },
  milestone: { label: 'Cột mốc' },
  appreciation_type: { label: 'Loại ghi nhận', fields: [{ key: 'points', label: 'Điểm xếp hạng', type: 'number' }] },
  holiday: { label: 'Ngày lễ', fields: [{ key: 'date', label: 'Ngày', type: 'date' }, { key: 'days', label: 'Số ngày nghỉ', type: 'number' }] },
  board: { label: 'Bảng thông báo' },
  company_doc: { label: 'Loại văn bản công ty' },
};

module.exports = { MODULES, CATALOGS, STATUS_SETS: S };
