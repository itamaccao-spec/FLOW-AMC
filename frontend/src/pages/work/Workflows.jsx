// Quy trình (giống Base Workflow): thiết kế quy trình nhiều bước, nhiệm vụ chạy qua từng bước
import { Fragment, useMemo, useState } from 'react';
import { api, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, UserMultiSelect, ViewSwitch, MoneyInput, fileToBase64 } from '../../components/ui';
import { fmtDate, fmtDateTime, money } from '../../constants';
import I from '../../components/Icon';

const JST = { running: ['Đang xử lý', 'blue'], done: ['Hoàn thành', 'green'], failed: ['Thất bại', 'red'], cancelled: ['Đã hủy', 'gray'] };
const FTYPE = { text: 'Chữ ngắn', textarea: 'Đoạn văn / bảng kê', number: 'Số', money: 'Số tiền', date: 'Ngày', select: 'Chọn từ danh sách', user: 'Nhân sự', checkbox: 'Có / không', file: 'Tệp đính kèm' };
const OPS = { '>': 'lớn hơn', '>=': 'từ', '<': 'nhỏ hơn', '<=': 'đến', '=': 'bằng', '!=': 'khác', contains: 'có chứa', empty: 'để trống', not_empty: 'đã nhập' };
const MODE = { pick: 'Người làm bước trước chọn', first: 'Tự giao người đầu danh sách', creator: 'Người tạo nhiệm vụ' };
const ACT = { create: 'tạo nhiệm vụ', next: 'hoàn thành bước', back: 'trả lại', move: 'chuyển bước', done: 'hoàn thành nhiệm vụ', fail: 'đánh dấu thất bại', cancel: 'hủy nhiệm vụ',
  reopen: 'mở lại', assign: 'đổi người phụ trách', comment: 'trao đổi', update: 'cập nhật thông tin' };
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'truong';
const dueText = (d) => { if (!d) return ''; const h = (new Date(d) - Date.now()) / 3600000; return h < 0 ? `Trễ ${Math.ceil(-h)} giờ` : h < 48 ? `Còn ${Math.floor(h)} giờ` : `Hạn ${fmtDate(String(d).slice(0, 10))}`; };

/* ---------- Ô nhập theo kiểu trường ---------- */
const toFiles = async (list) => Promise.all([...list].map(async (f) => ({ name: f.name, content: await fileToBase64(f), size: f.size })));
const openWfFile = async (f) => { const u = await blobUrl(`/workflows/files/${f.id}`); const a = document.createElement('a'); a.href = u; a.download = f.file_name; a.target = '_blank'; a.click(); };
function FieldInput({ def, value, onChange, users }) {
  if (def.type === 'file') return (
    <div>
      <label className="btn btn-ghost btn-sm"><I n="upload" />Chọn tệp<input type="file" multiple hidden onChange={async (e) => onChange([...(value || []), ...(await toFiles(e.target.files))])} /></label>
      {(value || []).map((f, i) => <div key={i} className="row"><small><I n="clip" />{f.name}</small><button type="button" className="icon-btn x" onClick={() => onChange(value.filter((_, j) => j !== i))}><I n="x" /></button></div>)}
    </div>);
  if (def.type === 'textarea') return <textarea rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  if (def.type === 'select') return <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}><option value="">—</option>{def.options.map((o) => <option key={o}>{o}</option>)}</select>;
  if (def.type === 'user') return <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : '')}><option value="">—</option>{(users || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select>;
  if (def.type === 'checkbox') return <label className="row"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> Có</label>;
  if (def.type === 'money') return <MoneyInput value={value ?? ''} onChange={onChange} />;
  return <input type={def.type === 'number' ? 'number' : def.type === 'date' ? 'date' : 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}
const showVal = (def, v, users) => {
  if (v === undefined || v === null || v === '') return '—';
  if (def.type === 'money') return `${money(v)} đ`;
  if (def.type === 'date') return fmtDate(v);
  if (def.type === 'checkbox') return v ? 'Có' : 'Không';
  if (def.type === 'user') return (users || []).find((u) => u.id === Number(v))?.full_name || `#${v}`;
  return String(v);
};

/* ---------- Trình sửa danh sách trường ---------- */
function FieldsEditor({ value, onChange }) {
  const set = (i, patch) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div>
      {value.map((f, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end', marginBottom: 6 }}>
          <Field label="Tên trường"><input value={f.label} onChange={(e) => set(i, { label: e.target.value, ...(f._new ? { key: slug(e.target.value) } : {}) })} /></Field>
          <Field label="Kiểu"><select value={f.type} onChange={(e) => set(i, { type: e.target.value })}>{Object.entries(FTYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {f.type === 'select' && <Field label="Lựa chọn (phẩy)"><input value={(f.options || []).join(', ')} onChange={(e) => set(i, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>}
          <label className="row nowrap" style={{ marginBottom: 10 }}><input type="checkbox" checked={!!f.required} onChange={(e) => set(i, { required: e.target.checked })} /> Bắt buộc</label>
          <button type="button" className="icon-btn" style={{ marginBottom: 6 }} onClick={() => onChange(value.filter((_, j) => j !== i))}><I n="x" /></button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...value, { key: `truong_${value.length + 1}`, label: '', type: 'text', required: false, options: [], _new: true }])}><I n="plus" />Thêm trường</button>
    </div>
  );
}

/* ---------- Rẽ nhánh của 1 bước ---------- */
function RoutesEditor({ value, onChange, stages, idx, fields }) {
  const set = (i, patch) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const targets = [...stages.map((st, i) => [`s:${i}`, `Bước ${i + 1}: ${st.name || '(chưa đặt tên)'}`]).filter(([k]) => k !== `s:${idx}`), ['done', 'Hoàn thành nhiệm vụ'], ['fail', 'Thất bại']];
  return (
    <div>
      <small className="muted">Không có rẽ nhánh = sang bước kế tiếp. <b>Nút lựa chọn</b>: người xử lý bấm chọn hướng (vd Duyệt / Từ chối). <b>Điều kiện</b>: tự rẽ khi đúng (vd Số tiền lớn hơn 50.000.000), kiểm tra theo thứ tự.</small>
      {value.map((r, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end', marginTop: 6 }}>
          <Field label="Kiểu"><select value={r.field != null ? 'cond' : 'choice'} onChange={(e) => set(i, e.target.value === 'cond' ? { field: fields[0]?.key || '', op: '>', label: null } : { field: null, op: null, label: r.label || 'Duyệt' })}>
            <option value="choice">Nút lựa chọn</option><option value="cond">Điều kiện</option></select></Field>
          {r.field == null ? <Field label="Tên nút"><input value={r.label || ''} onChange={(e) => set(i, { label: e.target.value })} /></Field> : <>
            <Field label="Trường"><select value={r.field} onChange={(e) => set(i, { field: e.target.value })}>{fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></Field>
            <Field label="So sánh"><select value={r.op || '='} onChange={(e) => set(i, { op: e.target.value })}>{Object.entries(OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {!['empty', 'not_empty'].includes(r.op) && <Field label="Giá trị"><input value={r.value ?? ''} onChange={(e) => set(i, { value: e.target.value })} /></Field>}
          </>}
          <Field label="Đi tới"><select value={r.to} onChange={(e) => set(i, { to: e.target.value })}>{targets.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <button type="button" className="icon-btn" style={{ marginBottom: 6 }} onClick={() => onChange(value.filter((_, j) => j !== i))}><I n="x" /></button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 6 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...value, { label: 'Duyệt', field: null, to: idx + 1 < stages.length ? `s:${idx + 1}` : 'done' }])}><I n="plus" />Nút lựa chọn</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!fields.length} title={fields.length ? '' : 'Cần có trường dữ liệu để đặt điều kiện'} onClick={() => onChange([...value, { label: null, field: fields[0].key, op: '>', value: '', to: 'done' }])}><I n="plus" />Điều kiện</button>
      </div>
    </div>
  );
}

/* ---------- Thiết kế quy trình ---------- */
function ProcessDesigner({ proc, onClose, onSaved }) {
  const toast = useToast();
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [f, setF] = useState(proc ? { ...proc, stages: proc.stages.map((s) => ({ ...s,
    routes: (s.routes || []).map((r) => ({ ...r, to: typeof r.to === 'number' ? `s:${proc.stages.findIndex((x) => x.id === r.to)}` : r.to })).filter((r) => r.to !== 's:-1') })) } : {
    name: '', description: '', group_name: '', fields: [], manager_ids: [], member_ids: [], is_active: true,
    stages: [{ name: 'Tiếp nhận', assignee_ids: [], assign_mode: 'creator', duration_hours: '', fields: [], require_note: false }],
  });
  const [busy, setBusy] = useState(false);
  const setStage = (i, patch) => setF({ ...f, stages: f.stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  // đổi chỗ / xóa bước thì sửa lại tham chiếu rẽ nhánh 's:<thứ tự>'
  const remap = (stages, map) => stages.map((s) => ({ ...s, routes: (s.routes || []).map((r) => (typeof r.to === 'string' && r.to.startsWith('s:') ? { ...r, to: map(Number(r.to.slice(2))) } : r)).filter((r) => r.to !== null) }));
  const move = (i, d) => { const a = [...f.stages]; [a[i], a[i + d]] = [a[i + d], a[i]]; setF({ ...f, stages: remap(a, (k) => `s:${k === i ? i + d : k === i + d ? i : k}`) }); };
  const removeStage = (i) => setF({ ...f, stages: remap(f.stages.filter((_, j) => j !== i), (k) => (k === i ? null : `s:${k > i ? k - 1 : k}`)) });
  const allFields = [...f.fields, ...f.stages.flatMap((x) => x.fields || [])].filter((x) => x.label && x.type !== 'file');
  const clean = (fs) => fs.filter((x) => x.label.trim()).map(({ _new, ...x }) => ({ ...x, label: x.label.trim() }));
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, fields: clean(f.fields), stages: f.stages.map((s) => ({ ...s, duration_hours: s.duration_hours || null, fields: clean(s.fields || []),
        routes: (s.routes || []).map((r) => ({ label: r.field != null ? null : (r.label || '').trim() || null, to: r.to, field: r.field ?? null, op: r.field != null ? r.op : null, value: r.value ?? null })) })) };
      const r = proc ? await api.put(`/workflows/${proc.id}`, body) : await api.post('/workflows', body);
      toast('Đã lưu quy trình'); onSaved(r.id || proc.id);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={proc ? `Thiết kế quy trình: ${proc.name}` : 'Tạo quy trình mới'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !f.name.trim() || !f.stages.every((s) => s.name.trim())} onClick={save}>Lưu quy trình</button></>}>
      <div className="form-grid">
        <Field label="Tên quy trình" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="VD: Quy trình nhập kho" /></Field>
        <Field label="Nhóm" hint="VD: Sản xuất, Tài chính – kế toán"><input value={f.group_name || ''} onChange={(e) => setF({ ...f, group_name: e.target.value })} /></Field>
      </div>
      <Field label="Mô tả"><textarea rows={2} value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Quản trị quy trình" hint="Sửa quy trình, chuyển bước bất kỳ, xem báo cáo"><UserMultiSelect users={dir.data} value={f.manager_ids} onChange={(v) => setF({ ...f, manager_ids: v })} /></Field>
        <Field label="Được tạo nhiệm vụ" hint="Để trống = mọi người"><UserMultiSelect users={dir.data} value={f.member_ids} onChange={(v) => setF({ ...f, member_ids: v })} placeholder="Mọi người" /></Field>
      </div>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Đang sử dụng</label>
      <div className="section-box"><div className="section-title">Thông tin khi tạo nhiệm vụ</div><FieldsEditor value={f.fields} onChange={(v) => setF({ ...f, fields: v })} /></div>
      <div className="section-box">
        <div className="section-title">Các bước ({f.stages.length})</div>
        {f.stages.map((s, i) => (
          <div key={s.id || `n${i}`} className="wf-stage-ed">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>Bước {i + 1}</b>
              <span className="row">
                <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title="Lên">↑</button>
                <button type="button" className="icon-btn" disabled={i === f.stages.length - 1} onClick={() => move(i, 1)} title="Xuống">↓</button>
                <button type="button" className="icon-btn" disabled={f.stages.length === 1} onClick={() => removeStage(i)} title="Xóa bước"><I n="trash" /></button>
              </span>
            </div>
            <div className="form-grid">
              <Field label="Tên bước" required><input value={s.name} onChange={(e) => setStage(i, { name: e.target.value })} /></Field>
              <Field label="Thời hạn bước (giờ)"><input type="number" min={0} value={s.duration_hours ?? ''} onChange={(e) => setStage(i, { duration_hours: e.target.value })} placeholder="Không giới hạn" /></Field>
              <Field label="Người phụ trách" hint="Để trống = ai cũng có thể được giao"><UserMultiSelect users={dir.data} value={s.assignee_ids} onChange={(v) => setStage(i, { assignee_ids: v })} /></Field>
              <Field label="Cách giao"><select value={s.assign_mode} onChange={(e) => setStage(i, { assign_mode: e.target.value })}>{Object.entries(MODE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            </div>
            <label className="row"><input type="checkbox" checked={!!s.require_note} onChange={(e) => setStage(i, { require_note: e.target.checked })} /> Bắt buộc ghi chú khi hoàn thành bước</label>
            <details style={{ marginTop: 6 }}><summary className="muted">Trường cần nhập ở bước này ({(s.fields || []).length})</summary>
              <FieldsEditor value={s.fields || []} onChange={(v) => setStage(i, { fields: v })} /></details>
            <details style={{ marginTop: 6 }} open={(s.routes || []).length > 0}><summary className="muted">Rẽ nhánh khi hoàn thành bước ({(s.routes || []).length})</summary>
              <RoutesEditor value={s.routes || []} onChange={(v) => setStage(i, { routes: v })} stages={f.stages} idx={i} fields={allFields} /></details>
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, stages: [...f.stages, { name: '', assignee_ids: [], assign_mode: 'pick', duration_hours: '', fields: [], require_note: false }] })}><I n="plus" />Thêm bước</button>
      </div>
    </Modal>
  );
}

/* ---------- Tạo nhiệm vụ ---------- */
function NewJobModal({ proc, users, onClose, onSaved }) {
  const toast = useToast();
  const first = proc.stages[0];
  const pool = first.assignee_ids.length ? users.filter((u) => first.assignee_ids.includes(u.id)) : users;
  const [f, setF] = useState({ title: '', data: {}, assignee_id: '', due_date: '', follower_ids: [] });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const fileKeys = proc.fields.filter((d) => d.type === 'file').map((d) => d.key);
    const data = Object.fromEntries(Object.entries(f.data).filter(([k]) => !fileKeys.includes(k)));
    const files = Object.fromEntries(fileKeys.filter((k) => f.data[k]?.length).map((k) => [k, f.data[k].map(({ name, content }) => ({ name, content }))]));
    try { const r = await api.post(`/workflows/${proc.id}/jobs`, { ...f, data, files, assignee_id: f.assignee_id || null }); toast('Đã tạo nhiệm vụ'); onSaved(r.id); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`Tạo nhiệm vụ – ${proc.name}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !f.title.trim()} onClick={save}>Tạo nhiệm vụ</button></>}>
      <Field label="Tên nhiệm vụ" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
      <div className="form-grid">
        {proc.fields.map((d) => <Field key={d.key} label={d.label} required={d.required}><FieldInput def={d} users={users} value={f.data[d.key]} onChange={(v) => setF({ ...f, data: { ...f.data, [d.key]: v } })} /></Field>)}
        {first.assign_mode === 'pick' && <Field label={`Người phụ trách bước "${first.name}"`}><select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: Number(e.target.value) || '' })}>
          <option value="">{first.assignee_ids.length ? '(Tự giao người đầu danh sách)' : '(Tôi)'}</option>{pool.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>}
        <Field label="Hạn hoàn thành nhiệm vụ"><input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
      </div>
      <Field label="Người theo dõi"><UserMultiSelect users={users} value={f.follower_ids} onChange={(v) => setF({ ...f, follower_ids: v })} /></Field>
    </Modal>
  );
}

/* ---------- Chi tiết nhiệm vụ ---------- */
function JobModal({ jid, users, onClose, onChanged }) {
  const toast = useToast();
  const { data: j, loading, reload } = useFetch(() => api.get(`/workflows/jobs/${jid}`), [jid]);
  const [note, setNote] = useState('');
  const [sdata, setSdata] = useState({});
  const [nextAssignee, setNextAssignee] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (action, extra = {}, msg) => {
    setBusy(true);
    const fkeys = (j?.stage?.fields || []).filter((d) => d.type === 'file').map((d) => d.key);
    const files = Object.fromEntries(fkeys.filter((k) => sdata[k]?.length).map((k) => [k, sdata[k].map(({ name, content }) => ({ name, content }))]));
    if (extra.data) extra = { ...extra, data: Object.fromEntries(Object.entries(extra.data).filter(([k]) => !fkeys.includes(k))) };
    try { await api.post(`/workflows/jobs/${jid}/act`, { action, note, files, ...extra }); toast(msg || 'Đã cập nhật'); setNote(''); setSdata({}); setComment(''); reload(); onChanged(); }
    catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  if (loading || !j) return <Modal wide title="Nhiệm vụ" onClose={onClose}><Loading /></Modal>;
  const p = j.permissions; const st = j.process.stages;
  const next = st[j.stage_index + 1];
  const routes = j.stage?.routes || [];
  const choices = routes.filter((r) => r.label && !r.field);
  const routeName = (to) => (to === 'done' ? 'Hoàn thành' : to === 'fail' ? 'Thất bại' : st.find((x) => x.id === to)?.name || '?');
  const autoHint = routes.filter((r) => r.field).length ? `${next?.name || 'Hoàn thành'} (hoặc rẽ nhánh theo điều kiện)` : '';
  const pool = next ? (next.assignee_ids.length ? users.filter((u) => next.assignee_ids.includes(u.id)) : users) : [];
  return (
    <Modal wide title={<>{j.code} · {j.title}</>} onClose={onClose}>
      <div className="wf-steps">{st.map((s, i) => (
        <div key={s.id} className={`wf-step ${j.status === 'running' && s.id === j.stage_id ? 'cur' : ''} ${(j.status === 'done' || (j.status === 'running' && i < j.stage_index)) ? 'ok' : ''}`}><span>{i + 1}</span>{s.name}</div>))}
        <div className={`wf-step ${j.status === 'done' ? 'ok cur' : ''}`}><span>✓</span>Kết thúc</div></div>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <Badge color={JST[j.status][1]}>{JST[j.status][0]}</Badge>
        {j.status === 'running' && <span>Bước <b>{j.stage?.name}</b> · phụ trách <b>{j.assignee_name || '—'}</b>{j.stage_due_at && <span className={j.is_overdue ? 'overdue' : 'muted'}> · {dueText(j.stage_due_at)}</span>}</span>}
        <small className="muted right">Tạo bởi {j.creator_name} · {fmtDateTime(j.created_at)}{j.due_date ? ` · hạn nhiệm vụ ${fmtDate(j.due_date)}` : ''}</small>
      </div>
      <div className="grid grid-2" style={{ marginTop: 8 }}>
        <div className="card" style={{ margin: 0 }}>
          <h3 style={{ marginTop: 0 }}>Thông tin</h3>
          <dl className="kv">
            {[...j.process.fields, ...st.flatMap((s) => s.fields)].filter((d, i, a) => j.data[d.key] !== undefined && a.findIndex((x) => x.key === d.key) === i).map((d) => <Fragment key={d.key}><dt>{d.label}</dt><dd>{d.type === 'file'
              ? j.files.filter((f) => f.field_key === d.key).map((f) => <div key={f.id}><button className="link" onClick={() => openWfFile(f)}><I n="clip" />{f.file_name}</button></div>)
              : showVal(d, j.data[d.key], users)}</dd></Fragment>)}
            {j.followers.length > 0 && <><dt>Theo dõi</dt><dd>{j.followers.map((x) => x.full_name).join(', ')}</dd></>}
          </dl>
          {!j.process.fields.length && !Object.keys(j.data).length && <small className="muted">Không có thông tin thêm</small>}
        </div>
        {p.act ? (
          <div className="card" style={{ margin: 0 }}>
            <h3 style={{ marginTop: 0 }}>Xử lý bước "{j.stage?.name}"</h3>
            {(j.stage?.fields || []).map((d) => <Field key={d.key} label={d.label} required={d.required}>
              {d.type === 'file' && j.files.filter((f) => f.field_key === d.key).map((f) => <div key={f.id}><button className="link" onClick={() => openWfFile(f)}><I n="clip" />{f.file_name}</button></div>)}
              <FieldInput def={d} users={users} value={d.type === 'file' ? sdata[d.key] : (sdata[d.key] ?? j.data[d.key])} onChange={(v) => setSdata({ ...sdata, [d.key]: v })} /></Field>)}
            <Field label={`Ghi chú${j.stage?.require_note ? ' (bắt buộc)' : ''}`}><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {next && next.assign_mode === 'pick' && <Field label={`Giao bước tiếp "${next.name}" cho`}><select value={nextAssignee} onChange={(e) => setNextAssignee(e.target.value)}>
              <option value="">{next.assignee_ids.length ? '(Người đầu danh sách)' : '(Tôi)'}</option>{pool.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>}
            <div className="row">
              {choices.length > 0 ? choices.map((r, i) => (
                <button key={i} className={`btn ${r.to === 'fail' ? 'btn-red' : 'btn-green'}`} disabled={busy}
                  onClick={() => act('next', { data: sdata, route: i, assignee_id: Number(nextAssignee) || null }, `Đã chọn "${r.label}"`)}><I n={r.to === 'fail' ? 'x' : 'check'} />{r.label} → {routeName(r.to)}</button>))
              : <button className="btn btn-green" disabled={busy} onClick={() => act('next', { data: sdata, assignee_id: Number(nextAssignee) || null }, next ? `Đã chuyển bước` : 'Đã hoàn thành nhiệm vụ')}><I n="check" />{next ? `Hoàn thành → ${autoHint || next.name}` : 'Hoàn thành nhiệm vụ'}</button>}
              {j.stage_index > 0 && <button className="btn btn-ghost" disabled={busy} onClick={() => act('back', {}, 'Đã trả lại bước trước')}><I n="undo" />Trả lại</button>}
              <button className="btn btn-ghost" disabled={busy} onClick={() => confirm('Đánh dấu nhiệm vụ THẤT BẠI?') && act('fail', {}, 'Đã đánh dấu thất bại')}>Thất bại</button>
            </div>
            {p.move && <div className="row" style={{ marginTop: 8 }}><small className="muted">Quản trị:</small>
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} style={{ width: 'auto' }}><option value="">Chuyển tới bước…</option>{st.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              <button className="btn btn-ghost btn-sm" disabled={!moveTo || busy} onClick={() => act('move', { to_stage: Number(moveTo) }, 'Đã chuyển bước')}>Chuyển</button></div>}
            <div className="row" style={{ marginTop: 8 }}><small className="muted">Đổi người phụ trách:</small>
              <select defaultValue="" onChange={(e) => e.target.value && act('assign', { assignee_id: Number(e.target.value) }, 'Đã đổi người phụ trách')} style={{ width: 'auto' }}>
                <option value="">— Chọn —</option>{(j.stage?.assignee_ids?.length ? users.filter((u) => j.stage.assignee_ids.includes(u.id)) : users).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></div>
          </div>
        ) : (
          <div className="card" style={{ margin: 0 }}>
            <h3 style={{ marginTop: 0 }}>Thao tác</h3>
            {j.status === 'running' ? <p className="muted">Nhiệm vụ đang chờ <b>{j.assignee_name}</b> xử lý.</p> : <p className="muted">Nhiệm vụ đã kết thúc{j.closed_at ? ` lúc ${fmtDateTime(j.closed_at)}` : ''}.</p>}
            {p.reopen && <button className="btn btn-ghost" disabled={busy} onClick={() => act('reopen', {}, 'Đã mở lại')}>Mở lại</button>}
          </div>
        )}
      </div>
      {p.cancel && <div className="row" style={{ marginTop: 8 }}><input placeholder="Lý do hủy" value={note} onChange={(e) => setNote(e.target.value)} style={{ maxWidth: 320 }} />
        <button className="btn btn-red btn-sm" disabled={busy} onClick={() => confirm('Hủy nhiệm vụ này?') && act('cancel', {}, 'Đã hủy nhiệm vụ')}>Hủy nhiệm vụ</button></div>}
      <div className="card" style={{ marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>Lịch sử & trao đổi</h3>
        <ul className="timeline">{j.events.map((e) => (
          <li key={e.id}><b>{e.full_name}</b> {ACT[e.action] || e.action}{e.from_name && e.to_name && e.from_stage !== e.to_stage ? `: ${e.from_name} → ${e.to_name}` : e.to_name && e.action !== 'assign' ? `: ${e.to_name}` : ''} <small className="muted">· {fmtDateTime(e.created_at)}</small>
            {e.note && <div className="pre">{e.note}</div>}</li>))}</ul>
        <form className="row" onSubmit={(ev) => { ev.preventDefault(); comment.trim() && act('comment', { note: comment }, 'Đã gửi'); }}>
          <input style={{ flex: 1 }} placeholder="Viết trao đổi…" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button className="btn btn-sm" disabled={!comment.trim() || busy}>Gửi</button>
        </form>
      </div>
    </Modal>
  );
}

/* ---------- Danh sách nhiệm vụ ---------- */
function JobTable({ rows, open, showProcess }) {
  if (!rows.length) return <Empty>Không có nhiệm vụ</Empty>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Mã</th><th>Nhiệm vụ</th>{showProcess && <th>Quy trình</th>}<th>Bước hiện tại</th><th>Phụ trách</th><th>Hạn bước</th><th>Trạng thái</th><th>Tạo bởi</th></tr></thead>
      <tbody>{rows.map((j) => (
        <tr key={j.id} className="clickable" onClick={() => open(j)}>
          <td><small>{j.code}</small></td><td><b>{j.title}</b></td>{showProcess && <td>{j.process_name}</td>}
          <td>{j.status === 'running' ? j.stage_name : '—'}</td><td>{j.status === 'running' ? j.assignee_name : '—'}</td>
          <td className={j.is_overdue ? 'overdue' : ''}>{j.status === 'running' ? dueText(j.stage_due_at) : ''}</td>
          <td><Badge color={JST[j.status][1]}>{JST[j.status][0]}</Badge></td>
          <td><small>{j.creator_name}<br /><span className="muted">{fmtDate(j.created_at?.slice(0, 10))}</span></small></td>
        </tr>))}</tbody>
    </table></div>
  );
}

/* ---------- Báo cáo quy trình ---------- */
function ProcessReport({ pid }) {
  const { data } = useFetch(() => api.get(`/workflows/${pid}/report`), [pid]);
  if (!data) return <Loading />;
  const b = data.by_status;
  return (
    <div className="grid grid-2">
      <div className="card"><h3 style={{ marginTop: 0 }}>Tổng quan</h3>
        <dl className="kv"><dt>Đang xử lý</dt><dd>{b.running || 0}</dd><dt>Hoàn thành</dt><dd>{b.done || 0}</dd><dt>Thất bại</dt><dd>{b.failed || 0}</dd><dt>Đã hủy</dt><dd>{b.cancelled || 0}</dd>
          <dt>Thời gian xử lý TB</dt><dd>{data.avg_hours ? `${data.avg_hours} giờ` : '—'}</dd></dl></div>
      <div className="card"><h3 style={{ marginTop: 0 }}>Theo bước</h3>
        {data.by_stage.map((s) => <div key={s.id} className="check-row"><span style={{ flex: 1 }}>{s.name}</span><b>{s.running}</b>{s.overdue > 0 && <Badge color="red">{s.overdue} trễ</Badge>}</div>)}</div>
      <div className="card"><h3 style={{ marginTop: 0 }}>Theo người xử lý</h3>
        {!data.by_user.length ? <Empty /> : <table><thead><tr><th>Nhân sự</th><th className="num">Đã xử lý</th><th className="num">Chuyển tiếp</th><th className="num">Trả lại</th></tr></thead>
          <tbody>{data.by_user.map((u) => <tr key={u.full_name}><td>{u.full_name}</td><td className="num">{u.handled}</td><td className="num">{u.passed}</td><td className="num">{u.returned}</td></tr>)}</tbody></table>}</div>
    </div>
  );
}

/* ---------- Trang chính ---------- */
export default function Workflows({ pid, jid, go, onChanged }) {
  const { user } = useAuth();
  const list = useFetch(() => api.get('/workflows'), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const users = dir.data || [];
  const [box, setBox] = useState('mine');
  const [mode, setMode] = useState('kanban');
  const [status, setStatus] = useState('running');
  const [q, setQ] = useState('');
  const [design, setDesign] = useState(null);
  const [newJob, setNewJob] = useState(false);
  const proc = useFetch(() => (pid ? api.get(`/workflows/${pid}`) : Promise.resolve(null)), [pid]);
  const jobsQ = pid ? `process_id=${pid}${status ? `&status=${status}` : ''}` : `box=${box}${status ? `&status=${status}` : ''}`;
  const jobs = useFetch(() => api.get(`/workflows/jobs?${jobsQ}${q ? `&q=${encodeURIComponent(q)}` : ''}`), [jobsQ, q]);
  const changed = () => { jobs.reload(); list.reload(); proc.reload(); onChanged?.(); };
  const groups = useMemo(() => {
    const m = new Map();
    for (const p of list.data?.rows || []) { const k = p.group_name || 'Chưa phân nhóm'; if (!m.has(k)) m.set(k, []); m.get(k).push(p); }
    return [...m.entries()];
  }, [list.data]);
  const open = (j) => go(pid || j.process_id, j.id);
  const P = proc.data;
  const statusChips = [['running', 'Đang xử lý'], ['overdue', 'Trễ hạn'], ['done', 'Hoàn thành'], ['failed', 'Thất bại'], ['', 'Tất cả']];

  return (
    <>
      {!pid ? (
        <>
          <div className="wp-head">
            <div style={{ flex: 1 }}><h1>Quy trình</h1><div className="sub">Nhiệm vụ chạy qua từng bước của quy trình (nhập kho, mua vật tư, thanh toán…)</div></div>
            {list.data?.can_design && <button className="btn" onClick={() => setDesign('new')}><I n="plus" />Tạo quy trình</button>}
          </div>
          <div className="wf-procs">
            {list.loading && !list.data ? <Loading /> : !groups.length ? <div className="card"><Empty>Chưa có quy trình nào{list.data?.can_design ? ' – bấm "Tạo quy trình"' : ''}</Empty></div>
              : groups.map(([g, ps]) => (
                <div key={g}><div className="wf-group">{g}</div>
                  <div className="wf-cards">{ps.map((p) => (
                    <button key={p.id} type="button" className={`wf-card ${p.is_active ? '' : 'off'}`} onClick={() => go(p.id)}>
                      <b><I n="branch" />{p.name}</b>{!p.is_active && <Badge>Ngừng dùng</Badge>}
                      <small className="muted">{p.stage_count} bước{p.company_name ? ` · ${p.company_name}` : ''}</small>
                      <span className="row" style={{ gap: 6 }}><Badge color="blue">{p.running} đang chạy</Badge>{p.mine > 0 && <Badge color="red">{p.mine} chờ tôi</Badge>}{p.overdue > 0 && <Badge color="amber">{p.overdue} trễ</Badge>}</span>
                    </button>))}</div>
                </div>))}
          </div>
          <div className="wp-filter" style={{ marginTop: 16 }}>
            <div className="seg">{[['mine', 'Chờ tôi xử lý'], ['created', 'Tôi tạo'], ['following', 'Tôi theo dõi'], ['involved', 'Đã tham gia']].map(([k, l]) => <button key={k} type="button" className={box === k ? 'on' : ''} onClick={() => setBox(k)}>{l}</button>)}</div>
            <div className="seg">{statusChips.map(([k, l]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}</div>
            <input placeholder="Tìm nhiệm vụ…" defaultValue={q} onKeyDown={(e) => e.key === 'Enter' && setQ(e.target.value)} onBlur={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
          </div>
          <div className="card" style={{ padding: 0 }}>{jobs.loading && !jobs.data ? <Loading /> : <JobTable rows={jobs.data || []} open={open} showProcess />}</div>
        </>
      ) : !P ? <Loading /> : (
        <>
          <div className="wp-head">
            <div style={{ flex: 1, minWidth: 0 }}><div className="sub"><button className="link" onClick={() => go(null)}>← Quy trình</button></div><h1>{P.name}</h1>
              <div className="sub">{P.stages.length} bước{P.group_name ? ` · ${P.group_name}` : ''}{P.description ? ` · ${P.description}` : ''}</div></div>
            <ViewSwitch value={mode} onChange={setMode} views={[['kanban', <><I n="kanban" />Theo bước</>], ['list', <><I n="list" />Danh sách</>], ...(P.permissions.manage ? [['report', <><I n="chart" />Báo cáo</>]] : [])]} />
            {P.permissions.manage && <button className="btn btn-ghost" onClick={() => setDesign(P)}><I n="settings" />Thiết kế</button>}
            {P.permissions.create && <button className="btn" onClick={() => setNewJob(true)}><I n="plus" />Tạo nhiệm vụ</button>}
          </div>
          {mode === 'report' ? <ProcessReport pid={P.id} /> : <>
            <div className="wp-filter">
              <div className="seg">{statusChips.map(([k, l]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}</div>
              <input placeholder="Tìm nhiệm vụ…" defaultValue={q} onKeyDown={(e) => e.key === 'Enter' && setQ(e.target.value)} onBlur={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
            </div>
            {jobs.loading && !jobs.data ? <Loading /> : mode === 'list' ? <div className="card" style={{ padding: 0 }}><JobTable rows={jobs.data} open={open} /></div> : (
              <div className="wf-board">
                {P.stages.map((s, i) => {
                  const col = (jobs.data || []).filter((j) => j.status === 'running' && j.stage_id === s.id);
                  return (
                    <div key={s.id} className="wf-col">
                      <div className="wf-col-head"><span className="wf-num">{i + 1}</span><b>{s.name}</b><small className="muted">{col.length}</small></div>
                      {col.map((j) => (
                        <button key={j.id} type="button" className={`wf-job ${j.is_overdue ? 'late' : ''} ${j.assignee_id === user.id ? 'me' : ''}`} onClick={() => open(j)}>
                          <b>{j.title}</b><small className="muted">{j.code} · {j.assignee_name || '—'}</small>
                          {j.stage_due_at && <small className={j.is_overdue ? 'overdue' : 'muted'}>{dueText(j.stage_due_at)}</small>}
                        </button>))}
                    </div>);
                })}
                {status !== 'running' && status !== 'overdue' && <div className="wf-col"><div className="wf-col-head"><b>Đã kết thúc</b><small className="muted">{(jobs.data || []).filter((j) => j.status !== 'running').length}</small></div>
                  {(jobs.data || []).filter((j) => j.status !== 'running').map((j) => <button key={j.id} type="button" className="wf-job" onClick={() => open(j)}><b>{j.title}</b><Badge color={JST[j.status][1]}>{JST[j.status][0]}</Badge></button>)}</div>}
              </div>
            )}
          </>}
        </>
      )}
      {design && <ProcessDesigner proc={design === 'new' ? null : design} onClose={() => setDesign(null)} onSaved={(id) => { setDesign(null); list.reload(); proc.reload(); go(id); }} />}
      {newJob && P && <NewJobModal proc={P} users={users} onClose={() => setNewJob(false)} onSaved={(id) => { setNewJob(false); changed(); go(P.id, id); }} />}
      {jid && <JobModal jid={jid} users={users} onClose={() => go(pid)} onChanged={changed} />}
    </>
  );
}
