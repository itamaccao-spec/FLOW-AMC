/**
 * Bộ khung dùng chung cho dashboard tương tác (trang chủ, nhân sự):
 * thẻ biểu đồ có nút phóng to, thanh chọn nhanh khoảng thời gian, dải "đang lọc".
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ResponsiveContainer } from 'recharts';
import { useAuth } from '../auth';
import { isOn, blockedBy } from '../features';
import { Modal } from './ui';
import I from './Icon';

/** Thẻ biểu đồ: render(h) vẽ biểu đồ theo chiều cao h; nút ⤢ mở to gấp đôi */
export function ZoomCard({ title, hint, extra, height = 260, render, children }) {
  const [big, setBig] = useState(false);
  const body = (h) => (render ? <ResponsiveContainer width="100%" height={h}>{render(h)}</ResponsiveContainer> : children);
  return (
    <div className="card dk-card" style={{ margin: 0 }}>
      <div className="dk-head">
        <h3>{title}{hint && <small className="muted"> · {hint}</small>}</h3>
        <span className="dk-tools">{extra}{render && <button type="button" className="icon-btn" title="Phóng to" onClick={() => setBig(true)}>⤢</button>}</span>
      </div>
      {body(height)}
      {big && (
        <Modal wide title={title} onClose={() => setBig(false)}>
          <div className="dk-zoom">{body(Math.min(Math.round(window.innerHeight * 0.62), Math.max(420, height * 2)))}</div>
        </Modal>
      )}
    </div>
  );
}

/** Chip chọn nhanh: items = [[key, nhãn]] */
export function Chips({ items, value, onPick }) {
  return <div className="fin-qr">{items.map(([k, l]) => <button key={k} type="button" className={value === k ? 'on' : ''} onClick={() => onPick(k)}>{l}</button>)}</div>;
}

/** Dải báo đang lọc chéo: list = [[nhãn, giá trị, () => bỏ]] */
export function FilterBar({ list }) {
  const on = list.filter(Boolean);
  if (!on.length) return null;
  return (
    <div className="fin-xf">
      <I n="zap" size={14} /> Đang lọc:
      {on.map(([l, v, clear]) => <span key={l} className="dk-tag">{l}: <b>{v}</b> <button type="button" title="Bỏ lọc" onClick={clear}>×</button></span>)}
      {on.length > 1 && <button type="button" className="link" onClick={() => on.forEach(([, , c]) => c())}>bỏ tất cả</button>}
    </div>
  );
}

/* ---- tiện ích ngày ---- */
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addD = (s, n) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
export const addM = (s, n) => { const [y, m] = s.split('-').map(Number); const k = y * 12 + m - 1 + n; return `${Math.floor(k / 12)}-${pad((k % 12) + 1)}`; };
export const dmy = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
/** Thay đổi % so với kỳ trước, kèm mũi tên */
export function Delta({ cur, prev, unit = '' }) {
  if (!prev) return null;
  const p = Math.round(((cur - prev) / prev) * 1000) / 10;
  return <span className={`dk-delta ${p >= 0 ? 'up' : 'down'}`}>{p >= 0 ? '▲' : '▼'} {Math.abs(p)}%{unit}</span>;
}

/** Thanh chuyển nhanh giữa các dashboard (chỉ hiện mục người dùng có quyền) */
export function DashNav() {
  const { user } = useAuth();
  const loc = useLocation();
  const has = (app) => isOn(user, app) && (user.role === 'admin' || (user.apps || []).includes(app));
  const p = user.perms || {};
  const hr = has('hrm') && p.hrm_profile?.view && p.hrm_profile.view !== 'own';
  const items = [
    ['/overview', 'Công việc', 'dashboard', true],
    ['/hrm', 'Nhân sự', 'users', hr],
    ['/hrm/reports', 'Báo cáo nhân sự', 'pie', hr],
    ['/workplus?view=finance', 'Tài chính', 'chart', p.fin_report?.view || p.fin_report?.create],
    ['/payables', 'Công nợ', 'money', p.payables?.view],
  ].filter((x) => x[3] && !blockedBy(user, ...x[0].split('?').map((s, i) => (i ? '?' + s : s))));
  if (items.length < 2) return null;
  const cur = loc.pathname + loc.search;
  const on = (to) => (to.includes('?') ? cur.startsWith(to) : loc.pathname === to);
  return (
    <nav className="dk-nav" aria-label="Các dashboard">
      {items.map(([to, l, ic]) => <Link key={to} to={to} className={on(to) ? 'on' : ''}><I n={ic} size={15} />{l}</Link>)}
    </nav>
  );
}

/** Thanh bộ lọc dính ở đầu màn hình khi cuộn */
export function StickyBar({ children, className = '' }) {
  const ref = useRef(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const h = () => { const el = ref.current; if (el) setStuck(el.getBoundingClientRect().top <= 59); };
    window.addEventListener('scroll', h, { passive: true }); h();
    return () => window.removeEventListener('scroll', h);
  }, []);
  return <div ref={ref} className={`dk-sticky ${stuck ? 'stuck' : ''} ${className}`}>{children}</div>;
}
