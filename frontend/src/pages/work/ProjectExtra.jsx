// Bổ sung trang dự án theo Base Wework: Mục tiêu, Báo cáo, Tùy chỉnh, tác vụ hàng loạt, nhập Excel
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, LineChart, Line, Legend, CartesianGrid } from 'recharts';
import { api, download } from '../../api';
import { useFetch, Loading, Empty, Modal, Field, Progress, Badge, useToast, fileToBase64, Stat } from '../../components/ui';
import { TASK_STATUS, PRIORITY, fmtDate } from '../../constants';
import I from '../../components/Icon';

const GOAL_ST = { open: ['Đang thực hiện', 'blue'], done: ['Đạt', 'green'], cancelled: ['Hủy', 'gray'] };

/* ---------------- Mục tiêu ---------------- */
export function ProjectGoals({ p, onChanged }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get(`/projects/${p.id}/goals`), [p.id]);
  const [ed, setEd] = useState(null);
  const save = async () => {
    try {
      const body = { ...ed, owner_id: ed.owner_id || null };
      if (ed.id) await api.put(`/projects/goals/${ed.id}`, body); else await api.post(`/projects/${p.id}/goals`, body);
      setEd(null); reload(); onChanged?.(); toast('Đã lưu mục tiêu');
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <div><h2 style={{ margin: 0 }}>Mục tiêu</h2><small className="muted">Gắn công việc vào mục tiêu – tiến độ mục tiêu tự tính theo các công việc</small></div>
        {p.permissions.edit && <button className="btn btn-sm" onClick={() => setEd({ title: '', description: '', owner_id: '', start_date: '', due_date: '', status: 'open' })}><I n="plus" />Thêm mục tiêu</button>}
      </div>
      {loading && !data ? <Loading /> : !data.length ? <Empty>Chưa có mục tiêu</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mục tiêu</th><th>Phụ trách</th><th>Thời hạn</th><th>Công việc</th><th style={{ width: 160 }}>Tiến độ</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{data.map((g) => (
            <tr key={g.id}>
              <td><b>🎯 {g.title}</b>{g.description && <div><small className="muted">{g.description}</small></div>}</td>
              <td>{g.owner_name || '—'}</td>
              <td className={g.status === 'open' && g.due_date && g.due_date < new Date().toISOString().slice(0, 10) ? 'overdue' : ''}>{fmtDate(g.start_date) || ''}{g.start_date ? ' → ' : ''}{fmtDate(g.due_date) || '—'}</td>
              <td>{g.done_count}/{g.task_count}{g.overdue_count > 0 && <Badge color="red">{g.overdue_count} quá hạn</Badge>}</td>
              <td><Progress value={g.progress} /></td>
              <td><Badge color={GOAL_ST[g.status][1]}>{GOAL_ST[g.status][0]}</Badge></td>
              <td className="nowrap">{p.permissions.edit && <>
                <button className="link" onClick={() => setEd({ ...g, owner_id: g.owner_id || '', start_date: g.start_date || '', due_date: g.due_date || '' })}>Sửa</button>{' '}
                <button className="link" onClick={async () => { if (confirm(`Xóa mục tiêu "${g.title}"? Công việc vẫn giữ lại.`)) { await api.del(`/projects/goals/${g.id}`); reload(); } }}>Xóa</button></>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {ed && (
        <Modal title={ed.id ? 'Sửa mục tiêu' : 'Thêm mục tiêu'} onClose={() => setEd(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setEd(null)}>Hủy</button><button className="btn" disabled={!ed.title.trim()} onClick={save}>Lưu</button></>}>
          <Field label="Tên mục tiêu" required><input value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} autoFocus /></Field>
          <Field label="Mô tả / chỉ tiêu"><textarea rows={2} value={ed.description || ''} onChange={(e) => setEd({ ...ed, description: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="Người phụ trách"><select value={ed.owner_id} onChange={(e) => setEd({ ...ed, owner_id: e.target.value })}><option value="">—</option>
              {p.members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></Field>
            <Field label="Trạng thái"><select value={ed.status} onChange={(e) => setEd({ ...ed, status: e.target.value })}>{Object.entries(GOAL_ST).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Field>
            <Field label="Bắt đầu"><input type="date" value={ed.start_date} onChange={(e) => setEd({ ...ed, start_date: e.target.value })} /></Field>
            <Field label="Thời hạn"><input type="date" value={ed.due_date} onChange={(e) => setEd({ ...ed, due_date: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Báo cáo ---------------- */
const C = { done: '#16a34a', doing: '#2563eb', review: '#d97706', overdue: '#dc2626', failed: '#7f1d1d', cancelled: '#9ca3af' };
const WIDGETS = [['stats', 'Chỉ số tổng hợp'], ['status', 'Trạng thái công việc'], ['members', 'Thành viên xuất sắc'], ['eisenhower', 'Ma trận Eisenhower'],
  ['daily', 'Quá trình hoàn thành 30 ngày'], ['weekly', 'Tổng hợp theo tuần'], ['goals', 'Mục tiêu'], ['overdue', 'Thành viên có việc quá hạn']];
const loadDash = () => { try { const v = JSON.parse(localStorage.getItem('amc_prj_dash') || 'null'); if (Array.isArray(v?.order)) return v; } catch { /* bỏ qua */ } return { order: WIDGETS.map(([k]) => k), off: ['overdue'] }; };
export function ProjectReport({ p }) {
  const { data, loading } = useFetch(() => api.get(`/projects/${p.id}/report`), [p.id]);
  const [dash, setDash] = useState(loadDash);
  const [cfg, setCfg] = useState(false);
  const saveDash = (d) => { setDash(d); try { localStorage.setItem('amc_prj_dash', JSON.stringify(d)); } catch { /* bỏ qua */ } };
  if (loading || !data) return <Loading />;
  const s = data.summary;
  const pie = [['Hoàn thành', s.done, C.done], ['Đang làm', s.doing, C.doing], ['Chờ đánh giá', s.review, C.review], ['Thất bại', s.failed, C.failed], ['Đã hủy', s.cancelled, C.cancelled]].filter((x) => x[1]);
  const e = data.eisenhower;
  const dd = (d) => d.slice(5).split('-').reverse().join('/');
  const order = [...dash.order, ...WIDGETS.map(([k]) => k).filter((k) => !dash.order.includes(k))];
  const W = {
    stats: <div className="stats dash-wide">
      <Stat label="Công việc" value={s.total} sub={`${s.done} hoàn thành · ${s.doing + s.review} đang xử lý`} />
      <Stat label="Quá hạn" value={s.overdue} tone={s.overdue ? 'red' : ''} />
      <Stat label="Hoàn thành đúng hạn" value={s.on_time_rate == null ? '—' : `${s.on_time_rate}%`} sub={`${s.done_late} việc xong trễ`} />
      <Stat label="Thành viên tham gia" value={s.member_count} />
      <Stat label="Thời lượng" value={`${s.duration_days} ngày`} sub={`Dự kiến ${Number(s.estimate_hours)} giờ công`} />
    </div>,
    status: <div className="card"><h3 style={{ marginTop: 0 }}>Trạng thái công việc</h3>
      {!pie.length ? <Empty /> : <ResponsiveContainer width="100%" height={220}><PieChart><Pie data={pie.map(([name, value, fill]) => ({ name, value, fill }))} dataKey="value" innerRadius={55} outerRadius={85} paddingAngle={2}>
        {pie.map(([n, , fill]) => <Cell key={n} fill={fill} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer>}</div>,
    members: <div className="card"><h3 style={{ marginTop: 0 }}>Thành viên xuất sắc</h3>
      {!data.members.length ? <Empty /> : data.members.slice(0, 8).map((m) => (
        <div key={m.id} className="check-row"><span style={{ flex: 1 }}>{m.full_name}<br /><small className="muted">{m.done}/{m.total} hoàn thành{m.overdue ? ` · ${m.overdue} quá hạn` : ''}{m.late ? ` · ${m.late} trễ` : ''}</small></span>
          <span style={{ width: 90 }}><Progress value={Math.round((m.done / m.total) * 100)} /></span></div>))}</div>,
    eisenhower: <div className="card"><h3 style={{ marginTop: 0 }}>Ma trận Eisenhower <small className="muted">(việc đang mở)</small></h3>
      <div className="eis">
        <div className="eis-do"><b>{e.do}</b><small>Làm ngay<br />Khẩn cấp · Quan trọng</small></div>
        <div className="eis-plan"><b>{e.plan}</b><small>Lên kế hoạch<br />Quan trọng</small></div>
        <div className="eis-del"><b>{e.delegate}</b><small>Ủy quyền<br />Khẩn cấp</small></div>
        <div className="eis-drop"><b>{e.drop}</b><small>Xem xét bỏ<br />Không khẩn, không quan trọng</small></div>
      </div><small className="muted">Khẩn cấp = ưu tiên Cao/Khẩn; Quan trọng = đánh dấu ★ khi tạo việc</small></div>,
    daily: <div className="card dash-half"><h3 style={{ marginTop: 0 }}>Quá trình hoàn thành 30 ngày</h3>
      <ResponsiveContainer width="100%" height={240}><LineChart data={data.daily.map((d) => ({ ...d, day: dd(d.day) }))}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="day" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip /><Legend />
        <Line dataKey="created" name="Tổng việc" stroke="#64748b" dot={false} /><Line dataKey="done" name="Hoàn thành" stroke={C.done} dot={false} /><Line dataKey="overdue" name="Quá hạn" stroke={C.overdue} dot={false} />
      </LineChart></ResponsiveContainer></div>,
    weekly: <div className="card dash-half"><h3 style={{ marginTop: 0 }}>Tổng hợp theo tuần</h3>
      <ResponsiveContainer width="100%" height={240}><BarChart data={data.weekly.map((w) => ({ ...w, week: dd(w.week) }))}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="week" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip /><Legend />
        <Bar dataKey="created" name="Tạo mới" fill="#94a3b8" /><Bar dataKey="done" name="Hoàn thành" fill={C.done} />
      </BarChart></ResponsiveContainer></div>,
    goals: <div className="card dash-half"><h3 style={{ marginTop: 0 }}>Mục tiêu</h3>
      {!data.goals.length ? <Empty>Chưa có mục tiêu</Empty> : data.goals.map((g) => <div key={g.id} className="check-row"><span style={{ flex: 1 }}>🎯 {g.title} <small className="muted">{g.done_count}/{g.task_count} việc · hạn {fmtDate(g.due_date) || '—'}</small></span><span style={{ width: 140 }}><Progress value={g.progress} /></span></div>)}</div>,
    overdue: <div className="card"><h3 style={{ marginTop: 0 }}>Thành viên có việc quá hạn</h3>
      {!data.members.some((m) => m.overdue) ? <Empty>Không có việc quá hạn</Empty> : data.members.filter((m) => m.overdue).sort((a, b) => b.overdue - a.overdue).map((m) => <div key={m.id} className="check-row"><span style={{ flex: 1 }}>{m.full_name}</span><Badge color="red">{m.overdue} quá hạn</Badge></div>)}</div>,
  };
  const mv = (k, d) => { const o = [...order]; const i = o.indexOf(k); if (i + d < 0 || i + d >= o.length) return; [o[i], o[i + d]] = [o[i + d], o[i]]; saveDash({ ...dash, order: o }); };
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}>
        <button className="btn btn-ghost btn-sm" onClick={() => setCfg(!cfg)}><I n="settings" />Tùy chọn hiển thị</button>
      </div>
      {cfg && <div className="card" style={{ marginBottom: 12 }}>
        <small className="muted">Bật / tắt và sắp xếp các ô của dashboard (lưu trên máy này)</small>
        {order.map((k) => (
          <div key={k} className="check-row">
            <label className="row nowrap" style={{ flex: 1 }}><input type="checkbox" checked={!dash.off.includes(k)} onChange={(ev) => saveDash({ ...dash, order, off: ev.target.checked ? dash.off.filter((x) => x !== k) : [...dash.off, k] })} />{WIDGETS.find((w) => w[0] === k)[1]}</label>
            <button className="icon-btn" onClick={() => mv(k, -1)} title="Lên">↑</button><button className="icon-btn" onClick={() => mv(k, 1)} title="Xuống">↓</button>
          </div>))}
        <button className="link" onClick={() => saveDash({ order: WIDGETS.map(([k]) => k), off: ['overdue'] })}>Khôi phục mặc định</button>
      </div>}
      <div className="dash-grid">{order.filter((k) => !dash.off.includes(k)).map((k) => <div key={k} className={['stats'].includes(k) ? 'dash-wide' : ['daily', 'weekly', 'goals'].includes(k) ? 'dash-half' : ''}>{W[k]}</div>)}</div>
    </>
  );
}

/* ---------------- Tùy chỉnh dự án ---------------- */
const OPTS = [
  ['review_enabled', 'Chờ đánh giá', 'Việc người khác giao: báo xong phải được người giao nghiệm thu (tắt = hoàn thành luôn)'],
  ['fail_enabled', 'Cho phép đánh dấu thất bại', ''],
  ['require_due', 'Công việc mới bắt buộc có thời hạn', ''],
  ['require_description', 'Bắt buộc nhập mô tả khi tạo việc', ''],
  ['require_result', 'Bắt buộc nhập kết quả khi hoàn thành', ''],
  ['lock_done', 'Không cho sửa công việc đã hoàn thành', 'Quản trị hệ thống vẫn sửa được'],
];
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'truong';
export function ProjectSettings({ p, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ ...p.settings, color: p.color || '#302e6d' });
  const setCf = (i, patch) => setF({ ...f, custom_fields: f.custom_fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const save = async () => {
    try { await api.put(`/projects/${p.id}/settings`, f); toast('Đã lưu cài đặt dự án'); onSaved?.(); } catch (e) { toast(e.message, 'err'); }
  };
  if (!p.permissions.edit) return <div className="card"><Empty>Chỉ quản lý dự án được thay đổi tùy chỉnh</Empty></div>;
  return (
    <div className="grid grid-2">
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Tùy chỉnh chung</h2>
        {OPTS.map(([k, l, h]) => (
          <label key={k} className="row nowrap" style={{ alignItems: 'flex-start', padding: '6px 0', cursor: 'pointer' }}>
            <input type="checkbox" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} style={{ marginTop: 3 }} />
            <span>{l}{h && <><br /><small className="muted">{h}</small></>}</span>
          </label>
        ))}
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Chế độ xem mặc định"><select value={f.default_view} onChange={(e) => setF({ ...f, default_view: e.target.value })}>
            <option value="list">Danh sách</option><option value="kanban">Kanban</option><option value="gantt">Gantt</option><option value="calendar">Lịch biểu</option></select></Field>
          <Field label="Màu hiển thị"><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} style={{ height: 38, padding: 2 }} /></Field>
        </div>
        <button className="btn" style={{ marginTop: 12 }} onClick={save}>Lưu cài đặt</button>
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Trường dữ liệu tùy chỉnh</h2>
        <small className="muted">Thêm thông tin riêng cho công việc của dự án (vd: Hạng mục, Khối lượng, Mã hạng mục…). Hiển thị khi tạo / xem công việc và khi xuất Excel.</small>
        {f.custom_fields.map((cf, i) => (
          <div key={i} className="row" style={{ marginTop: 8, alignItems: 'flex-end' }}>
            <Field label="Tên trường"><input value={cf.label} onChange={(e) => setCf(i, { label: e.target.value, ...(cf._new ? { key: slug(e.target.value) } : {}) })} /></Field>
            <Field label="Kiểu"><select value={cf.type} onChange={(e) => setCf(i, { type: e.target.value })}>
              <option value="text">Chữ</option><option value="number">Số</option><option value="date">Ngày</option><option value="select">Chọn từ danh sách</option></select></Field>
            {cf.type === 'select' && <Field label="Lựa chọn (phẩy)"><input value={(cf.options || []).join(', ')} onChange={(e) => setCf(i, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>}
            <button className="icon-btn" title="Xóa" onClick={() => setF({ ...f, custom_fields: f.custom_fields.filter((_, j) => j !== i) })}><I n="x" /></button>
          </div>
        ))}
        <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setF({ ...f, custom_fields: [...f.custom_fields, { key: `truong_${f.custom_fields.length + 1}`, label: '', type: 'text', options: [], _new: true }] })}><I n="plus" />Thêm trường</button>
        <div><button className="btn" style={{ marginTop: 12 }} onClick={() => save()}>Lưu cài đặt</button></div>
      </div>
    </div>
  );
}

/* ---------------- Tác vụ hàng loạt ---------------- */
export function BulkBar({ p, ids, onDone, onClear }) {
  const toast = useToast();
  const [act, setAct] = useState('');
  const [val, setVal] = useState('');
  if (!ids.length) return null;
  const run = async () => {
    if (act === 'delete' && !confirm(`Xóa ${ids.length} công việc?`)) return;
    try {
      const r = await api.post('/tasks/bulk', { ids, action: act, value: act === 'important' ? val === '1' : val });
      toast(`Đã cập nhật ${r.ok} công việc${r.skipped.length ? ` · bỏ qua ${r.skipped.length} (không có quyền / không hợp lệ)` : ''}`, r.skipped.length ? 'err' : undefined);
      setAct(''); setVal(''); onDone();
    } catch (e) { toast(e.message, 'err'); }
  };
  const VAL = {
    status: Object.entries(TASK_STATUS).map(([k, v]) => [k, v.label]),
    priority: Object.entries(PRIORITY).map(([k, v]) => [k, v.label]),
    assignee: p.members.map((m) => [m.id, m.full_name]),
    group: [['', '(Bỏ nhóm)'], ...(p.groups || []).map((g) => [g.id, g.name])],
    goal: [['', '(Bỏ mục tiêu)'], ...(p.goals || []).map((g) => [g.id, g.title])],
    important: [['1', 'Quan trọng'], ['0', 'Không quan trọng']],
  };
  return (
    <div className="bulk-bar">
      <b>Đã chọn {ids.length}</b>
      <select value={act} onChange={(e) => { setAct(e.target.value); setVal(''); }} style={{ width: 'auto' }}>
        <option value="">— Thao tác —</option><option value="status">Đổi trạng thái</option><option value="assignee">Giao cho</option><option value="due_date">Đổi hạn</option>
        <option value="priority">Mức ưu tiên</option><option value="group">Chuyển nhóm</option><option value="goal">Gắn mục tiêu</option><option value="important">Quan trọng</option>
        <option value="label">Thêm nhãn</option><option value="delete">Xóa</option></select>
      {VAL[act] && <select value={val} onChange={(e) => setVal(e.target.value)} style={{ width: 'auto' }}><option value="">— Chọn —</option>{VAL[act].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
      {act === 'due_date' && <input type="date" value={val} onChange={(e) => setVal(e.target.value)} style={{ width: 'auto' }} />}
      {act === 'label' && <input placeholder="Tên nhãn" value={val} onChange={(e) => setVal(e.target.value)} style={{ width: 160 }} />}
      <button className="btn btn-sm" disabled={!act || (!['delete', 'group', 'goal', 'due_date'].includes(act) && val === '')} onClick={run}>Áp dụng</button>
      <button className="btn btn-ghost btn-sm right" onClick={onClear}>Bỏ chọn</button>
    </div>
  );
}

/* ---------------- Nhập công việc từ Excel ---------------- */
export function ImportTasksModal({ p, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [prev, setPrev] = useState(null);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (file) => {
    if (!file) return;
    setErr(''); setBusy(true);
    try { const d = await fileToBase64(file); setData(d); setPrev(await api.post('/tasks/import', { project_id: p.id, data: d, mode: 'preview' })); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const commit = async () => {
    setBusy(true);
    try { setRes(await api.post('/tasks/import', { project_id: p.id, data, mode: 'commit' })); onDone(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Nhập công việc từ Excel" onClose={onClose}
      footer={res ? <button className="btn" onClick={onClose}>Đóng</button> : <><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!prev?.ok || busy} onClick={commit}>Nhập {prev?.ok || 0} công việc</button></>}>
      {err && <div className="error">{err}</div>}
      {res ? <div className={res.errors.length ? 'warn-box' : 'ok-box'}>Đã tạo <b>{res.created}</b> công việc.{res.errors.length > 0 && <ul>{res.errors.slice(0, 20).map((x) => <li key={x}>{x}</li>)}</ul>}</div> : <>
        <div className="info" style={{ margin: 0 }}>File Excel có dòng tiêu đề với các cột: <b>Tên công việc</b> (bắt buộc), Mô tả, <b>Người thực hiện</b> (tên đăng nhập, email, mã NV hoặc họ tên), Ngày bắt đầu, Hạn (dd/mm/yyyy), Ưu tiên (Thấp/Bình thường/Cao/Khẩn cấp), Nhóm (chưa có sẽ tự tạo), Nhãn, Thời lượng dự kiến.
          <div style={{ marginTop: 6 }}><button className="link" onClick={() => download(`/tasks/export?project_id=${p.id}`, 'mau-cong-viec.xlsx')}>Tải danh sách hiện tại làm mẫu</button></div></div>
        <label className="dropzone"><input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => pick(e.target.files[0])} />{busy ? 'Đang đọc…' : 'Bấm để chọn file Excel'}</label>
        {prev && <>
          <p><b>{prev.total}</b> dòng · <b>{prev.ok}</b> ghép được người thực hiện{prev.total - prev.ok ? <span className="overdue"> · {prev.total - prev.ok} dòng không tìm thấy người thực hiện (sẽ bỏ qua)</span> : ''}</p>
          <div className="table-wrap" style={{ maxHeight: 320 }}><table><thead><tr><th>Dòng</th><th>Công việc</th><th>Người thực hiện</th><th>Hạn</th><th>Ưu tiên</th><th>Nhóm</th></tr></thead>
            <tbody>{prev.rows.map((r) => <tr key={r.line}><td>{r.line}</td><td>{r.title}</td><td>{r.assignee ? r.assignee.full_name : <span className="overdue">✗ {r.assignee_raw}</span>}</td><td>{fmtDate(r.due_date)}</td><td>{PRIORITY[r.priority]?.label}</td><td>{r.group}</td></tr>)}</tbody></table></div>
        </>}
      </>}
    </Modal>
  );
}
