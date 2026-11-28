import { useEffect, useState, useCallback, createContext, useContext } from 'react';
import I from './Icon';

export const Badge = ({ color = 'gray', children }) => <span className={`badge badge-${color}`}>{children}</span>;

export const StatusBadge = ({ map, value }) => {
  const s = map[value];
  return s ? <Badge color={s.color}>{s.label}</Badge> : null;
};

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Đóng"><I n="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export const Field = ({ label, children, hint, required }) => (
  <label className="field">
    <span className="field-label">{label}{required && <b className="req"> *</b>}</span>
    {children}
    {hint && <span className="field-hint">{hint}</span>}
  </label>
);

export const Progress = ({ value, rate }) => {
  const v = Number(value) || 0;
  const tone = !rate ? '' : v >= 90 ? 'g' : v >= 60 ? '' : v >= 30 ? 'a' : 'r';
  return (
    <div className="dk-pct" title={`${v}%`}>
      <div className={`progress ${tone ? `pg-${tone}` : ''}`}><div className="progress-bar" style={{ width: `${Math.min(100, v)}%` }} /></div>
      <b>{v}%</b>
    </div>
  );
};

export const Stars = ({ value, onChange }) => (
  <span className="stars">
    {[1, 2, 3, 4, 5].map((n) => (
      <button type="button" key={n} className={n <= (value || 0) ? 'on' : ''} disabled={!onChange}
        onClick={() => onChange?.(n === value ? null : n)} aria-label={`${n} sao`}>★</button>
    ))}
  </span>
);

export const Empty = ({ children = 'Không có dữ liệu' }) => <div className="empty">{children}</div>;
export const Loading = () => <div className="empty">Đang tải…</div>;

export const Stat = ({ label, value, sub, tone }) => (
  <div className={`stat ${tone ? 'stat-' + tone : ''}`}>
    <div className="stat-label">{label}</div>
    <div className="stat-value">{value}</div>
    {sub && <div className="stat-sub">{sub}</div>}
  </div>
);

/** Hook tải dữ liệu đơn giản */
export function useFetch(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await fn()); setError(null); } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

/* -------- Toast thông báo -------- */
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, type = 'ok') => {
    const id = Math.random();
    setItems((s) => [...s, { id, msg, type }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">{items.map((t) => <div key={t.id} className={`toast toast-${t.type}`}>{t.msg}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Bộ lọc công ty / phòng ban dùng chung */
export function OrgFilter({ companies, departments, value, onChange, user }) {
  const showCompany = ['admin', 'group_director'].includes(user.role);
  const showDept = user.role !== 'manager' && user.role !== 'employee';
  const depts = (departments || []).filter((d) => !value.company_id || String(d.company_id) === String(value.company_id))
    .filter((d) => user.role !== 'company_director' || d.company_id === user.company_id);
  return (
    <>
      {showCompany && (
        <select value={value.company_id || ''} onChange={(e) => onChange({ ...value, company_id: e.target.value, department_id: '' })}>
          <option value="">Tất cả công ty</option>
          {(companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      {showDept && (
        <select value={value.department_id || ''} onChange={(e) => onChange({ ...value, department_id: e.target.value })}>
          <option value="">Tất cả phòng ban</option>
          {depts.map((d) => <option key={d.id} value={d.id}>{showCompany ? `${d.company_code} · ` : ''}{d.name}</option>)}
        </select>
      )}
    </>
  );
}

/** Ô nhập tiền: hiển thị 12.500.000, giá trị trả về là số */
export function MoneyInput({ value, onChange, ...rest }) {
  const show = value === '' || value === null || value === undefined ? '' : Number(value).toLocaleString('vi-VN');
  return (
    <input {...rest} inputMode="numeric" value={show}
      onChange={(e) => { const d = e.target.value.replace(/\D/g, ''); onChange(d === '' ? '' : Number(d)); }} />
  );
}

/** Đọc file thành base64 (bỏ tiền tố data:) */
export const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = reject;
  r.readAsDataURL(file);
});

/** Chọn nhiều người (có tìm kiếm) */
export function UserMultiSelect({ users, value, onChange, placeholder = 'Chọn người…' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const sel = new Set(value || []);
  const list = (users || []).filter((u) => !q || u.full_name.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id) => onChange(sel.has(id) ? value.filter((x) => x !== id) : [...(value || []), id]);
  return (
    <div className="multi">
      <div className="multi-chips" onClick={() => setOpen(!open)}>
        {(value || []).length === 0 && <span className="muted">{placeholder}</span>}
        {(users || []).filter((u) => sel.has(u.id)).map((u) => (
          <span key={u.id} className="chip">{u.full_name}<button type="button" onClick={(e) => { e.stopPropagation(); toggle(u.id); }}>×</button></span>
        ))}
      </div>
      {open && (
        <div className="multi-pop" onMouseLeave={() => setOpen(false)}>
          <input autoFocus placeholder="Tìm tên…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="multi-list">
            {list.slice(0, 200).map((u) => (
              <label key={u.id} className="multi-item">
                <input type="checkbox" checked={sel.has(u.id)} onChange={() => toggle(u.id)} />
                {u.full_name} <small className="muted">{u.department_name || ''}</small>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Thanh chuyển chế độ xem */
export const ViewSwitch = ({ views, value, onChange }) => (
  <div className="seg">
    {views.map(([k, label]) => <button key={k} type="button" className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>)}
  </div>
);
