const BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'amc_report_token';

// Ghi nhớ đăng nhập chỉ kéo dài hạn phiên (30 ngày thay vì 12 giờ) – token luôn lưu localStorage để mở tab mới không phải đăng nhập lại
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

/** Công nợ: admin bật "Tất cả mọi người" (mặc định mỗi người chỉ thấy khoản của mình) */
export const payAll = () => localStorage.getItem('amc_pay_all') === '1';
const xh = () => ({ ...(payAll() ? { 'X-Pay-All': '1' } : {}), 'X-Page': encodeURIComponent(location.pathname + location.search).slice(0, 400) }); // trang đang xem (ai đang online)

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...xh(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/mfa') {
    setToken(null);
    if (!location.pathname.startsWith('/login')) location.href = '/login';
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error || `Lỗi ${res.status}`, res.status, data);
  return data;
}

/** Tạo query string, bỏ qua giá trị rỗng */
export const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o || {}).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && p.append(k, v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** Tải file (Excel) có kèm token */
export async function download(path, filename) {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${getToken()}`, ...xh() } });
  if (!res.ok) throw new ApiError('Không tải được file', res.status);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Gửi POST và tải file trả về (vd tạo ĐNTT) */
export async function downloadPost(path, body, fallbackName) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}`, ...xh() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
    throw new ApiError(data?.error || 'Không tạo được file', res.status);
  }
  const m = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = m ? m[1] : fallbackName;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Lấy file (ảnh, PDF...) có kèm token -> object URL để hiển thị */
export async function blobUrl(path) {
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${getToken()}`, ...xh() } });
  if (!res.ok) throw new ApiError('Không tải được file', res.status);
  return URL.createObjectURL(await res.blob());
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b || {}),
  put: (p, b) => request('PUT', p, b || {}),
  del: (p) => request('DELETE', p),
};
