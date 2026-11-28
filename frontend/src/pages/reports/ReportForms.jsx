import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, useToast, Badge, Stat } from '../../components/ui';
import { FIELD_TYPES, showValue } from '../../components/CustomFields';
import { REPORT_TYPE_SHORT, REPORT_STATUS, todayStr } from '../../constants';
import I from '../../components/Icon';

const newField = () => ({ label: '', type: 'text', options: [], required: false, summary: true });
const HAS_OPT = ['select', 'radio', 'multiselect'];

function FormBuilder({ item, onClose, onSaved }) {
  const { user, atLeast } = useAuth();
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const [f, setF] = useState(item ? {
    name: item.name, description: item.description || '', company_id: item.company_id || '', department_id: item.department_id || '',
    types: item.types, is_active: item.is_active, fields: item.fields.map((x) => ({ ...x, options: x.options || [] })),
  } : { name: '', description: '', company_id: user.role === 'company_director' ? user.company_id : '', department_id: user.role === 'manager' ? user.department_id : '',
    types: ['daily'], is_active: true, fields: [newField()] });
  const [err, setErr] = useState('');
  const setField = (i, k, v) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const move = (i, d) => { const a = [...f.fields]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setF({ ...f, fields: a }); };
  const save = async () => {
    setErr('');
    const body = { ...f, fields: f.fields.filter((x) => x.label.trim()) };
    try { if (item) await api.put(`/report-forms/${item.id}`, body); else await api.post('/report-forms', body); onSaved(); } catch (e) { setErr(e.message); }
  };
  const depts = (orgs.data?.[1] || []).filter((d) => !f.company_id || String(d.company_id) === String(f.company_id));
  return (
    <Modal wide title={item ? 'Sửa mẫu báo cáo' : 'Tạo mẫu báo cáo'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.name.trim() || !f.types.length} onClick={save}>Lưu mẫu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Tên mẫu" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="VD: Báo cáo ngày phòng Kinh doanh" /></Field>
        <Field label="Áp dụng cho kỳ">
          <div className="row">{Object.entries(REPORT_TYPE_SHORT).map(([k, v]) => (
            <label key={k} className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={f.types.includes(k)}
              onChange={(e) => setF({ ...f, types: e.target.checked ? [...f.types, k] : f.types.filter((x) => x !== k) })} /> {v}</label>))}</div>
        </Field>
        {atLeast('group_director') && (
          <Field label="Công ty" hint="Để trống = toàn tập đoàn">
            <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })}>
              <option value="">Toàn tập đoàn</option>{(orgs.data?.[0] || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        {atLeast('company_director') && (
          <Field label="Phòng ban" hint="Để trống = mọi phòng của công ty">
            <select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}>
              <option value="">Mọi phòng ban</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      <Field label="Hướng dẫn cho người lập"><textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Đang sử dụng</label>

      <h3 style={{ marginTop: 16 }}>Các trường báo cáo</h3>
      <div className="builder-row muted" style={{ fontSize: 12 }}><span>Tên trường</span><span>Kiểu dữ liệu</span><span>Lựa chọn (cách nhau dấu ;)</span><span>Bắt buộc</span><span>Tổng hợp</span><span></span></div>
      {f.fields.map((x, i) => (
        <div key={i} className="builder-row">
          <input value={x.label} onChange={(e) => setField(i, 'label', e.target.value)} placeholder="VD: Số khách hàng gặp" />
          <select value={x.type} onChange={(e) => setField(i, 'type', e.target.value)}>{Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {HAS_OPT.includes(x.type)
            ? <input value={x.options.join('; ')} onChange={(e) => setField(i, 'options', e.target.value.split(';').map((s) => s.trim()).filter(Boolean))} placeholder="Trực tiếp; Online; Điện thoại" />
            : <span className="muted">—</span>}
          <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={x.required} onChange={(e) => setField(i, 'required', e.target.checked)} /> Bắt buộc</label>
          <label className="row" style={{ minWidth: 0 }} title="Hiện ở tab báo cáo tổng hợp"><input type="checkbox" checked={x.summary !== false} onChange={(e) => setField(i, 'summary', e.target.checked)} /> Tổng hợp</label>
          <span className="row" style={{ minWidth: 0, gap: 2 }}>
            <button type="button" className="icon-btn" onClick={() => move(i, -1)} title="Lên"><I n="up" /></button>
            <button type="button" className="icon-btn" onClick={() => move(i, 1)} title="Xuống"><I n="arrow-down" /></button>
            <button type="button" className="icon-btn" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i) })} title="Xóa"><I n="x" /></button>
          </span>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setF({ ...f, fields: [...f.fields, newField()] })}><I n="plus" />Thêm trường</button>
    </Modal>
  );
}

export default function ReportForms() {
  const toast = useToast();
  const nav = useNavigate();
  const { data, loading, reload } = useFetch(() => api.get('/report-forms'), []);
  const [edit, setEdit] = useState(null);
  return (
    <>
      <div className="page-head">
        <div><h1>Mẫu báo cáo</h1><div className="sub">Mỗi phòng ban có thể có form báo cáo riêng với các trường tùy chỉnh. Mẫu của phòng ưu tiên hơn mẫu công ty / tập đoàn.</div></div>
        <button className="btn" onClick={() => setEdit('new')}><I n="plus" />Tạo mẫu</button>
      </div>
      <div className="card">
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có mẫu báo cáo tùy chỉnh — nhân viên đang dùng mẫu mặc định</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mẫu</th><th>Phạm vi</th><th>Kỳ</th><th>Số trường</th><th>Đã dùng</th><th></th><th></th></tr></thead>
            <tbody>{data.map((x) => (
              <tr key={x.id}>
                <td><b>{x.name}</b>{!x.is_active && <> <Badge>Ngừng dùng</Badge></>}<br /><small className="muted">{x.fields.map((y) => y.label).join(', ')}</small></td>
                <td>{x.department_name || x.company_name || 'Toàn tập đoàn'}</td>
                <td>{x.types.map((t) => REPORT_TYPE_SHORT[t]).join(', ')}</td>
                <td>{x.fields.length}</td>
                <td>{x.report_count}</td>
                <td><button className="btn btn-ghost btn-sm" onClick={() => nav(`/report-forms/${x.id}/summary`)}>Tổng hợp</button></td>
                <td>{x.can_edit && <div className="row">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit(x)}>Sửa</button>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { if (!confirm(`Xóa mẫu "${x.name}"?`)) return; const r = await api.del(`/report-forms/${x.id}`); toast(r.message || 'Đã xóa'); reload(); }}>Xóa</button>
                </div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <FormBuilder item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Đã lưu mẫu báo cáo'); reload(); }} />}
    </>
  );
}

export function ReportFormSummary() {
  const { id } = useParams();
  const toast = useToast();
  const first = todayStr().slice(0, 8) + '01';
  const [f, setF] = useState({ from: first, to: todayStr(), type: '' });
  const { data, loading, error } = useFetch(() => api.get(`/report-forms/${id}/summary` + qs(f)), [id, JSON.stringify(f)]);
  if (error) return <div className="error">{error}</div>;
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/report-forms">← Mẫu báo cáo</Link></div><h1>Tổng hợp: {data?.form.name || '…'}</h1></div>
        <button className="btn btn-ghost" onClick={() => download(`/report-forms/${id}/export` + qs(f), `tong-hop-${id}.xlsx`).catch((e) => toast(e.message, 'err'))}><I n="download" />Xuất Excel</button>
      </div>
      <div className="card">
        <div className="filters">
          <label className="row" style={{ minWidth: 0 }}>Từ <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label className="row" style={{ minWidth: 0 }}>Đến <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">Mọi kỳ</option>{Object.entries(REPORT_TYPE_SHORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
        {loading || !data ? <Loading /> : (
          <>
            <div className="stats">
              <Stat label="Số báo cáo" value={data.rows.length} />
              {data.stats.filter((s) => s.sum !== undefined).map((s) => <Stat key={s.key} label={s.label} value={s.sum.toLocaleString('vi-VN')} sub={`TB ${s.avg ?? '—'} / báo cáo`} />)}
              {data.stats.filter((s) => s.counts).map((s) => <Stat key={s.key} label={s.label} value={Object.keys(s.counts).length ? '' : '—'}
                sub={Object.entries(s.counts).map(([k, v]) => `${k}: ${v}`).join(' · ')} />)}
            </div>
            {!data.rows.length ? <Empty>Chưa có báo cáo nào dùng mẫu này trong khoảng thời gian</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Nhân viên</th><th>Kỳ</th>{data.fields.map((x) => <th key={x.key}>{x.label}</th>)}<th>Trạng thái</th></tr></thead>
                <tbody>{data.rows.map((r) => (
                  <tr key={r.id}><td><Link to={`/reports/${r.id}`}>{r.full_name}</Link><br /><small className="muted">{r.department_name}</small></td>
                    <td>{r.period_label}{r.is_late && <> <Badge color="red">Muộn</Badge></>}</td>
                    {data.fields.map((x) => <td key={x.key} className="pre">{showValue(x, (r.custom || {})[x.key])}</td>)}
                    <td><Badge color={REPORT_STATUS[r.status]?.color}>{REPORT_STATUS[r.status]?.label}</Badge></td></tr>
                ))}</tbody>
              </table></div>
            )}
          </>
        )}
      </div>
    </>
  );
}
