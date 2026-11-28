import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, useToast, Badge, OrgFilter, Stat } from '../../components/ui';
import { PRIORITY, fmtDate, todayStr } from '../../constants';
import I from '../../components/Icon';

const WD = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const FREQ = { daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng' };
const describe = (r) => r.frequency === 'monthly' ? `Ngày ${r.month_day} hằng tháng` : `${FREQ[r.frequency]}: ${(r.weekdays || []).map((d) => WD[d]).join(', ')}`;

/* ================= Công việc lặp lại ================= */
function RecModal({ rec, onClose, onSaved }) {
  const { user, atLeast } = useAuth();
  const users = useFetch(() => (atLeast('manager') ? api.get('/users') : Promise.resolve([user])), []);
  const projects = useFetch(() => api.get('/projects?status=open'), []);
  const [f, setF] = useState(rec ? { ...rec, checklist: (rec.checklist || []).join('\n'), start_date: rec.start_date || '', end_date: rec.end_date || '', project_id: rec.project_id || '', group_id: rec.group_id || '', month_day: rec.month_day || 1 }
    : { title: '', description: '', assignee_id: user.id, project_id: '', group_id: '', priority: 'normal', frequency: 'weekly', weekdays: [1], month_day: 1, due_days: 0, checklist: '', start_date: todayStr(), end_date: '', is_active: true });
  const proj = useFetch(() => (f.project_id ? api.get(`/projects/${f.project_id}`) : Promise.resolve(null)), [f.project_id]);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggleDay = (d) => setF({ ...f, weekdays: f.weekdays.includes(d) ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d].sort() });
  const save = async () => {
    setErr('');
    const body = { ...f, checklist: f.checklist.split('\n').map((s) => s.trim()).filter(Boolean), month_day: f.frequency === 'monthly' ? Number(f.month_day) : null };
    try { rec ? await api.put(`/work/recurrences/${rec.id}`, body) : await api.post('/work/recurrences', body); onSaved(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal wide title={rec ? 'Sửa công việc lặp lại' : 'Tạo công việc lặp lại'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.title.trim()} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <Field label="Tên công việc" required><input value={f.title} onChange={set('title')} autoFocus placeholder="VD: Báo cáo doanh thu tuần" /></Field>
      <Field label="Mô tả"><textarea rows={2} value={f.description || ''} onChange={set('description')} /></Field>
      <div className="form-grid">
        <Field label="Người thực hiện" required>
          <select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: Number(e.target.value) })}>
            {(users.data || [user]).map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.id === user.id ? ' (tôi)' : ''}</option>)}
          </select>
        </Field>
        <Field label="Dự án / phòng ban">
          <select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value, group_id: '' })}>
            <option value="">—</option>
            {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {proj.data?.groups?.length > 0 && <Field label="Nhóm công việc"><select value={f.group_id} onChange={set('group_id')}><option value="">—</option>{proj.data.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
        <Field label="Ưu tiên"><select value={f.priority} onChange={set('priority')}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Lặp lại"><select value={f.frequency} onChange={set('frequency')}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {f.frequency === 'monthly'
          ? <Field label="Ngày trong tháng" hint="Tháng thiếu ngày sẽ tạo vào ngày cuối tháng"><input type="number" min={1} max={31} value={f.month_day} onChange={set('month_day')} /></Field>
          : <Field label={f.frequency === 'daily' ? 'Các ngày làm việc' : 'Vào thứ'}>
            <div className="row" style={{ flexWrap: 'wrap' }}>{[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <label key={d} className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={f.weekdays.includes(d)} onChange={() => toggleDay(d)} />{WD[d]}</label>))}</div>
          </Field>}
        <Field label="Hạn hoàn thành" hint="Số ngày sau ngày tạo (0 = trong ngày)"><input type="number" min={0} value={f.due_days} onChange={set('due_days')} /></Field>
        <Field label="Bắt đầu từ"><input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="Kết thúc (bỏ trống = không hạn)"><input type="date" value={f.end_date} onChange={set('end_date')} /></Field>
        <Field label="Trạng thái"><label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Đang chạy</label></Field>
      </div>
      <Field label="Check-list (mỗi dòng 1 mục)"><textarea rows={3} value={f.checklist} onChange={set('checklist')} /></Field>
    </Modal>
  );
}

export function RecurringTasks() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/work/recurrences'), []);
  const [modal, setModal] = useState(null);
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/tasks">← Công việc</Link></div><h1>Công việc lặp lại</h1>
          <div className="sub">Hệ thống tự tạo đầu việc theo lịch (hằng ngày / tuần / tháng) và giao cho người thực hiện</div></div>
        <button className="btn" onClick={() => setModal({})}><I n="plus" />Tạo việc lặp lại</button>
      </div>
      <div className="card">
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có công việc lặp lại</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Công việc</th><th>Lịch</th><th>Người thực hiện</th><th>Người tạo</th><th>Đã tạo</th><th>Lần gần nhất</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>{data.map((r) => (
              <tr key={r.id}>
                <td><b>{r.title}</b><br /><small className="muted">{[r.project_name, PRIORITY[r.priority]?.label].filter(Boolean).join(' · ')}</small></td>
                <td>{describe(r)}<br /><small className="muted">Hạn +{r.due_days} ngày · từ {fmtDate(r.start_date)}{r.end_date ? ` đến ${fmtDate(r.end_date)}` : ''}</small></td>
                <td>{r.assignee_name}</td><td>{r.assigner_name}</td>
                <td><Link to={`/tasks?scope=all&q=${encodeURIComponent(r.title)}`}>{r.created_count} việc</Link></td>
                <td>{fmtDate(r.last_run)}</td>
                <td>{r.is_active ? <Badge color="green">Đang chạy</Badge> : <Badge>Tạm dừng</Badge>}</td>
                <td className="nowrap">{(r.assigner_id === user.id || user.role === 'admin') && <>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { try { const x = await api.post(`/work/recurrences/${r.id}/run`); toast('Đã tạo việc #' + x.id); reload(); } catch (e) { toast(e.message, 'err'); } }}>Tạo ngay</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setModal(r)}>Sửa</button>
                  <button className="icon-btn" onClick={async () => { if (confirm('Xóa mẫu lặp lại? Các việc đã tạo vẫn giữ.')) { await api.del(`/work/recurrences/${r.id}`); reload(); } }}><I n="x" /></button></>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {modal && <RecModal rec={modal.id ? modal : null} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã lưu'); reload(); }} />}
    </>
  );
}

/* ================= Báo cáo công việc ================= */
const COLS = [
  ['done_on_time', 'HT đúng hạn', 'green'], ['done_late', 'HT muộn', 'amber'], ['overdue', 'Quá hạn', 'red'],
  ['doing', 'Đang xử lý', 'blue'], ['review', 'Chờ đánh giá', 'amber'], ['failed', 'Thất bại', 'red'], ['cancelled', 'Hủy', 'gray'],
];
export function WorkReports() {
  const { user, atLeast } = useAuth();
  const d = new Date();
  const [f, setF] = useState({ group_by: atLeast('manager') ? 'user' : 'project', from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`, to: '', company_id: '', department_id: '' });
  const { data, loading } = useFetch(() => api.get('/work/reports' + qs(f)), [JSON.stringify(f)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const sum = useMemo(() => (data || []).reduce((s, r) => { Object.keys(r).forEach((k) => { if (typeof r[k] === 'number' && k !== 'id') s[k] = (s[k] || 0) + r[k]; }); return s; }, {}), [data]);
  const pct = (r) => { const done = r.done_on_time + r.done_late; return done ? Math.round((r.done_on_time / done) * 100) : null; };
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/tasks">← Công việc</Link></div><h1>Báo cáo công việc</h1>
          <div className="sub">Tỷ lệ hoàn thành đúng hạn, muộn, quá hạn, thất bại theo nhân viên / phòng ban / dự án / công ty</div></div>
      </div>
      <div className="card">
        <div className="filters">
          <select value={f.group_by} onChange={(e) => setF({ ...f, group_by: e.target.value })}>
            <option value="user">Theo nhân viên</option><option value="department">Theo phòng ban</option>
            <option value="project">Theo dự án</option><option value="company">Theo công ty</option>
          </select>
          <label className="row">Từ <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label className="row">Đến <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          {atLeast('company_director') && <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />}
        </div>
        <div className="stats">
          {[['total', 'Tổng việc', ''], ...COLS].map(([k, l, c]) => <Stat key={k} label={l} value={sum[k] || 0} tone={c === 'red' && sum[k] ? 'red' : ''} />)}
        </div>
        {loading && !data ? <Loading /> : !data?.length ? <Empty>Không có công việc trong khoảng thời gian</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>{{ user: 'Nhân viên', department: 'Phòng ban', project: 'Dự án', company: 'Công ty' }[f.group_by]}</th><th>Tổng</th>
              {COLS.map(([k, l]) => <th key={k}>{l}</th>)}<th>% đúng hạn</th><th style={{ width: 180 }}>Phân bổ</th></tr></thead>
            <tbody>{data.map((r) => (
              <tr key={r.id ?? 'none'}>
                <td>{f.group_by === 'project' && r.id ? <Link to={`/projects/${r.id}`}>{r.name}</Link> : f.group_by === 'user' ? <Link to={`/tasks?scope=all&assignee_id=${r.id}`}>{r.name}</Link> : r.name}</td>
                <td><b>{r.total}</b></td>
                {COLS.map(([k]) => <td key={k} className={k === 'overdue' && r[k] ? 'overdue' : ''}>{r[k] || ''}</td>)}
                <td>{pct(r) === null ? '' : `${pct(r)}%`}</td>
                <td><div style={{ display: 'flex', height: 10, borderRadius: 4, overflow: 'hidden', background: '#eee' }}>
                  {COLS.map(([k, , c]) => r[k] ? <div key={k} title={`${k}: ${r[k]}`} style={{ width: `${(r[k] / r.total) * 100}%`, background: { green: '#16a34a', amber: '#f59e0b', red: '#dc2626', blue: '#2563eb', gray: '#9ca3af' }[c] }} /> : null)}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
