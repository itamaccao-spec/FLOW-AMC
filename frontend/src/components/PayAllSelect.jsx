import { useAuth } from '../auth';
import { payAll } from '../api';

/** Admin: xem Công nợ / NCC / tài khoản AI "của tôi" hay "tất cả mọi người" (mặc định mỗi người chỉ thấy của mình) */
export default function PayAllSelect() {
  const { user } = useAuth();
  if (user?.role !== 'admin') return null;
  return (
    <select data-nosearch style={{ width: 'auto' }} value={payAll() ? '1' : ''} title="Mặc định mỗi người chỉ thấy dữ liệu do chính mình đồng bộ / nhập"
      onChange={(e) => { try { localStorage.setItem('amc_pay_all', e.target.value); } catch { /* bỏ qua */ } window.location.reload(); }}>
      <option value="">Dữ liệu của tôi</option><option value="1">Tất cả mọi người (quản trị)</option>
    </select>
  );
}
