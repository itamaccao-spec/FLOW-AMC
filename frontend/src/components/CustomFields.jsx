import { Fragment } from 'react';
import { Field } from './ui';
import { fmtDate } from '../constants';

export const FIELD_TYPES = {
  text: 'Ký tự (1 dòng)', textarea: 'Đoạn văn', number: 'Số thực', integer: 'Số nguyên',
  date: 'Ngày', time: 'Giờ', select: 'Chọn một (danh sách)', radio: 'Chọn một (nút)', multiselect: 'Chọn nhiều',
};

/** Nhập các trường tùy chỉnh của mẫu báo cáo */
export function CustomFieldsInput({ fields, value, onChange }) {
  const v = value || {};
  const set = (k, x) => onChange({ ...v, [k]: x });
  return (
    <div className="form-grid">
      {fields.map((f) => {
        const val = v[f.key] ?? (f.type === 'multiselect' ? [] : '');
        let input;
        switch (f.type) {
          case 'textarea': input = <textarea rows={3} value={val} onChange={(e) => set(f.key, e.target.value)} />; break;
          case 'number': input = <input inputMode="decimal" value={val} onChange={(e) => set(f.key, e.target.value)} />; break;
          case 'integer': input = <input type="number" step={1} value={val} onChange={(e) => set(f.key, e.target.value)} />; break;
          case 'date': input = <input type="date" value={val} onChange={(e) => set(f.key, e.target.value)} />; break;
          case 'time': input = <input type="time" value={val} onChange={(e) => set(f.key, e.target.value)} />; break;
          case 'select': input = (
            <select value={val} onChange={(e) => set(f.key, e.target.value)}>
              <option value="">— Chọn —</option>{f.options.map((o) => <option key={o}>{o}</option>)}
            </select>); break;
          case 'radio': input = (
            <div className="row" style={{ flexWrap: 'wrap' }}>{f.options.map((o) => (
              <label key={o} className="row" style={{ minWidth: 0 }}><input type="radio" checked={val === o} onChange={() => set(f.key, o)} /> {o}</label>))}</div>); break;
          case 'multiselect': input = (
            <div className="row" style={{ flexWrap: 'wrap' }}>{f.options.map((o) => (
              <label key={o} className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={val.includes(o)}
                onChange={(e) => set(f.key, e.target.checked ? [...val, o] : val.filter((x) => x !== o))} /> {o}</label>))}</div>); break;
          default: input = <input value={val} onChange={(e) => set(f.key, e.target.value)} />;
        }
        return <div key={f.key} style={f.type === 'textarea' ? { gridColumn: '1 / -1' } : null}><Field label={f.label} required={f.required} hint={f.hint}>{input}</Field></div>;
      })}
    </div>
  );
}

export const showValue = (f, v) => {
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (f.type === 'date') return fmtDate(v);
  if (f.type === 'number' || f.type === 'integer') return Number(v).toLocaleString('vi-VN');
  return String(v);
};

export function CustomFieldsView({ form, values }) {
  if (!form) return null;
  return (
    <dl className="kv m-stack" style={{ gridTemplateColumns: '220px 1fr' }}>
      {form.fields.map((f) => <Fragment key={f.key}><dt>{f.label}</dt><dd className="pre">{showValue(f, (values || {})[f.key])}</dd></Fragment>)}
    </dl>
  );
}
