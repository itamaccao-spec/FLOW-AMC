/** Ứng dụng / tính năng đang tắt toàn hệ thống (Quản trị → Cấu hình → Ứng dụng & tính năng) */
export const isOn = (user, code) => !(user?.features_off || []).includes(code);

/** Khớp 1 đường dẫn trang với mẫu: '=/' đúng '/', '/x?view=a' đúng tham số, '/x' khớp /x và /x/... */
export function uiMatch(pat, pathname, search = '') {
  if (pat.startsWith('=')) return pathname === pat.slice(1);
  const [p, q] = pat.split('?');
  if (!(pathname === p || pathname.startsWith(p + '/'))) return false;
  if (!q) return true;
  const cur = new URLSearchParams(search);
  return [...new URLSearchParams(q)].every(([k, v]) => cur.get(k) === v);
}

/** Tính năng đang tắt chặn trang này (null nếu không) */
export function blockedBy(user, pathname, search) {
  return (user?.features_off_ui || []).find((f) => f.ui.some((u) => uiMatch(u, pathname, search))) || null;
}
