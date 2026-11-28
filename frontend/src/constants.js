export const REPORT_TYPES = { daily: 'Báo cáo ngày', weekly: 'Báo cáo tuần', monthly: 'Báo cáo tháng' };
export const REPORT_TYPE_SHORT = { daily: 'Ngày', weekly: 'Tuần', monthly: 'Tháng' };

export const REPORT_STATUS = {
  draft: { label: 'Nháp', color: 'gray' },
  submitted: { label: 'Chờ duyệt', color: 'amber' },
  approved: { label: 'Đã duyệt', color: 'green' },
  rejected: { label: 'Trả lại', color: 'red' },
};

export const TASK_STATUS = {
  todo: { label: 'Chưa làm', color: 'gray' },
  in_progress: { label: 'Đang làm', color: 'blue' },
  review: { label: 'Chờ nghiệm thu', color: 'amber' },
  done: { label: 'Hoàn thành', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'gray' },
  failed: { label: 'Thất bại', color: 'red' },
};

export const PRIORITY = {
  low: { label: 'Thấp', color: 'gray' },
  normal: { label: 'Bình thường', color: 'blue' },
  high: { label: 'Cao', color: 'amber' },
  urgent: { label: 'Khẩn cấp', color: 'red' },
};

export const DEPT_REPORT_STATUS = {
  draft: { label: 'Nháp', color: 'gray' },
  submitted: { label: 'Chờ Ban GĐ xem', color: 'amber' },
  acknowledged: { label: 'Ban GĐ đã cho ý kiến', color: 'green' },
};

export const ROLES = {
  employee: 'Nhân viên',
  manager: 'Trưởng phòng',
  company_director: 'Giám đốc công ty',
  group_director: 'Ban TGĐ Tập đoàn',
  admin: 'Quản trị hệ thống',
};

const pad = (n) => String(n).padStart(2, '0');
export const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const fmtDate = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
export const fmtDateTime = (s) =>
  s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
export const timeAgo = (s) => {
  const m = Math.floor((Date.now() - new Date(s)) / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ trước`;
  return `${Math.floor(h / 24)} ngày trước`;
};

/* ---------- Công nợ ---------- */
export const PAYABLE_STATUS = {
  unpaid: { label: 'Chưa trả', color: 'red' },
  partial: { label: 'Trả một phần', color: 'amber' },
  paid: { label: 'Đã trả đủ', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'gray' },
};
export const PAY_METHOD = { bank: 'Chuyển khoản', cash: 'Tiền mặt', offset: 'Bù trừ công nợ', other: 'Khác' };
export const PAYABLE_SOURCE = { manual: 'Nhập tay', xml: 'File XML', gmail: 'Gmail' };
/** 12500000 -> "12.500.000" */
export const money = (n) => (n === null || n === undefined || n === '' ? '' : Math.round(Number(n)).toLocaleString('vi-VN'));
/** 12500000 -> "12,5 tr" ; 1250000000 -> "1,25 tỷ" */
export const moneyShort = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
  return v.toLocaleString('vi-VN');
};
