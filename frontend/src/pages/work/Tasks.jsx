import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, StatusBadge, Progress, Modal, Field, useToast, OrgFilter, UserMultiSelect, ViewSwitch } from '../../components/ui';
import { TASK_STATUS, PRIORITY, fmtDate, todayStr } from '../../constants';
import I from '../../components/Icon';

const MODES = { manual: 'Nhập tay', checklist: 'Theo check-list', subtasks: 'Theo công việc con' };

export function TaskFormModal({ task, parent, projectId, defaults, onClose, onSaved }) {
  const { user, atLeast } = useAuth();
  const toast = useToast();
  const users = useFetch(() => (atLeast('manager') ? api.get('/users') : Promise.resolve([user])), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const projects = useFetch(() => api.get('/projects?status=open'), []);
  const [f, setF] = useState(task ? {
    title: task.title, description: task.description || '', assignee_id: task.assignee_id, priority: task.priority,
    start_date: task.start_date || '', due_date: task.due_date || '', project_id: task.project_id || '', phase_id: task.phase_id || '',
    parent_id: task.parent_id || '', progress_mode: task.progress_mode || 'manual', weight: task.weight || 1,
    follower_ids: (task.followers || []).map((x) => x.id), checklist: '', group_id: task.group_id || '', labels: (task.labels || []).join(', '),
    estimate_hours: task.estimate_hours ?? '', important: !!task.important, goal_id: task.goal_id || '', custom: task.custom || {}, dep_ids: (task.deps || []).map((x) => x.id),
  } : {
    title: '', description: '', assignee_id: user.id, priority: 'normal', start_date: '', due_date: parent?.due_date || '',
    project_id: parent?.project_id || projectId || '', phase_id: parent?.phase_id || '', parent_id: parent?.id || '',
    progress_mode: 'manual', weight: 1, follower_ids: [], checklist: '', group_id: '', labels: '',
    estimate_hours: '', important: false, goal_id: '', custom: {}, dep_ids: [], ...(defaults || {}),
  });
  const ptasks = useFetch(() => (f.project_id ? api.get(`/tasks?project_id=${f.project_id}&include_sub=1`).catch(() => []) : Promise.resolve([])), [f.project_id]);
  const proj = useFetch(() => (f.project_id ? api.get(`/projects/${f.project_id}`) : Promise.resolve(null)), [f.project_id]);
  const members = useFetch(() => (f.project_id ? api.get(`/projects/${f.project_id}/assignable`).catch(() => []) : Promise.resolve([])), [f.project_id]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // người có thể giao: phạm vi quản lý + thành viên dự án + bản thân
  const assignable = useMemo(() => {
    const m = new Map();
    [user, ...(users.data || []), ...(members.data || [])].forEach((u) => m.set(u.id, u));
    return [...m.values()];
  }, [users.data, members.data, user]);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...f, checklist: task ? undefined : f.checklist.split('\n').map((s) => s.trim()).filter(Boolean),
        labels: String(f.labels || '').split(',').map((s) => s.trim()).filter(Boolean) };
      const r = task ? await api.put(`/tasks/${task.id}`, body) : await api.post('/tasks', body);
      toast(task ? 'Đã cập nhật công việc' : 'Đã tạo công việc');
      onSaved(r.id || task.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={task ? 'Sửa công việc' : parent ? `Thêm việc con cho "${parent.title}"` : 'Giao việc / Tạo công việc'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !f.title.trim()} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <Field label="Tên công việc" required><input value={f.title} onChange={set('title')} autoFocus /></Field>
      <Field label="Mô tả / yêu cầu"><textarea rows={3} value={f.description} onChange={set('description')} /></Field>
      <div className="form-grid">
        {!parent && !task?.parent_id && (
          <Field label="Dự án">
            <select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value, phase_id: '', group_id: '' })}>
              <option value="">— Không thuộc dự án —</option>
              {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} · ` : ''}{p.name}</option>)}
            </select>
          </Field>
        )}
        {f.project_id && (
          <Field label="Giai đoạn">
            <select value={f.phase_id} onChange={set('phase_id')}>
              <option value="">—</option>
              {(proj.data?.phases || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {f.project_id && proj.data?.groups?.length > 0 && (
          <Field label="Nhóm công việc">
            <select value={f.group_id} onChange={set('group_id')}>
              <option value="">—</option>
              {proj.data.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Người thực hiện" required>
          <select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: Number(e.target.value) })}>
            {assignable.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.id === user.id ? ' (tôi)' : ''}{u.department_name ? ` – ${u.department_name}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Mức ưu tiên">
          <select value={f.priority} onChange={set('priority')}>
            {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Ngày bắt đầu"><input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="Hạn hoàn thành" hint={parent?.due_date ? `Không sau ${fmtDate(parent.due_date)}` : ''}><input type="date" value={f.due_date} onChange={set('due_date')} /></Field>
        <Field label="Cách tính tiến độ">
          <select value={f.progress_mode} onChange={set('progress_mode')}>
            {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {(parent || task?.parent_id) && <Field label="Trọng số (1–100)" hint="Việc nặng hơn ảnh hưởng tiến độ việc cha nhiều hơn"><input type="number" min={1} max={100} value={f.weight} onChange={set('weight')} /></Field>}
      </div>
      <div className="form-grid">
        <Field label="Thời lượng dự kiến (giờ)"><input type="number" min={0} step="0.5" value={f.estimate_hours} onChange={set('estimate_hours')} /></Field>
        <Field label="Ma trận ưu tiên"><label className="row" style={{ marginTop: 8 }}><input type="checkbox" checked={f.important} onChange={(e) => setF({ ...f, important: e.target.checked })} /> Công việc <b>quan trọng</b> (khẩn cấp = ưu tiên Cao/Khẩn)</label></Field>
        {f.project_id && (proj.data?.goals || []).length > 0 && (
          <Field label="Mục tiêu">
            <select value={f.goal_id} onChange={set('goal_id')}><option value="">— Không gắn mục tiêu —</option>
              {proj.data.goals.filter((g) => g.status !== 'cancelled').map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select>
          </Field>
        )}
        {(proj.data?.settings?.custom_fields || []).map((cf) => (
          <Field key={cf.key} label={cf.label}>
            {cf.type === 'select'
              ? <select value={f.custom[cf.key] ?? ''} onChange={(e) => setF({ ...f, custom: { ...f.custom, [cf.key]: e.target.value } })}><option value="">—</option>{cf.options.map((o) => <option key={o}>{o}</option>)}</select>
              : <input type={cf.type === 'number' ? 'number' : cf.type === 'date' ? 'date' : 'text'} value={f.custom[cf.key] ?? ''} onChange={(e) => setF({ ...f, custom: { ...f.custom, [cf.key]: e.target.value } })} />}
          </Field>
        ))}
      </div>
      {f.project_id && (ptasks.data || []).filter((x) => x.id !== task?.id).length > 0 && (
        <Field label="Phụ thuộc (chờ các việc này xong mới làm)" hint="Hiển thị cảnh báo khi việc phụ thuộc chưa hoàn thành">
          <UserMultiSelect users={(ptasks.data || []).filter((x) => x.id !== task?.id).map((x) => ({ id: x.id, full_name: x.title, department_name: x.assignee_name }))} value={f.dep_ids} onChange={(v) => setF({ ...f, dep_ids: v })} placeholder="Không phụ thuộc" />
        </Field>
      )}
      <Field label="Nhãn" hint="Cách nhau bằng dấu phẩy, vd: gấp, khách hàng A"><input value={f.labels} onChange={set('labels')} list="task-labels" /></Field>
      <Field label="Người theo dõi" hint="Được xem, nhận thông báo và tham gia thảo luận">
        <UserMultiSelect users={dir.data} value={f.follower_ids} onChange={(v) => setF({ ...f, follower_ids: v })} />
      </Field>
      {!task && <Field label="Check-list (mỗi dòng 1 mục)" hint="Có check-list thì tiến độ tự tính theo số mục đã tích"><textarea rows={3} value={f.checklist} onChange={set('checklist')} placeholder={'Khảo sát\nLập phương án\nTriển khai'} /></Field>}
    </Modal>
  );
}

/* ---------------- Kanban ---------------- */
const COLS = ['todo', 'in_progress', 'review', 'done', 'failed', 'cancelled'];
export function Kanban({ items, onMoved }) {
  const toast = useToast();
  const nav = useNavigate();
  const [over, setOver] = useState(null);
  const drop = async (e, status) => {
    e.preventDefault(); setOver(null);
    const id = Number(e.dataTransfer.getData('text/plain'));
    const t = items.find((x) => x.id === id);
    if (!t || t.status === status) return;
    try { await api.put(`/tasks/${id}/status`, { status }); toast(`Đã chuyển sang "${TASK_STATUS[status].label}"`); onMoved(); } catch (er) { toast(er.message, 'err'); }
  };
  return (
    <div className="kanban">
      {COLS.map((s) => {
        const list = items.filter((t) => t.status === s);
        return (
          <div key={s} className={`kcol ${over === s ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, s)}>
            <h4><StatusBadge map={TASK_STATUS} value={s} /><span>{list.length}</span></h4>
            {list.map((t) => (
              <div key={t.id} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))} onClick={() => nav(`/tasks/${t.id}`)}>
                <div><b>{t.title}</b></div>
                {t.project_name && <small className="muted">{t.project_name}</small>}
                <Progress value={t.progress} />
                <div className="meta">
                  <span>{t.assignee_name}</span>
                  <span className={t.is_overdue ? 'overdue' : ''}>{fmtDate(t.due_date)}{t.is_overdue && <I n="warn" style={{ color: 'var(--red)', marginLeft: 4 }} />}</span>
                </div>
                <TaskIcons t={t} />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

const TaskIcons = ({ t }) => (
  <span className="mini-icons">
    <StatusBadge map={PRIORITY} value={t.priority === 'normal' ? null : t.priority} />
    {t.checklist_total > 0 && <span title="Check-list"><I n="tasks" />{t.checklist_done}/{t.checklist_total}</span>}
    {t.subtask_count > 0 && <span title="Việc con"><I n="branch" />{t.subtask_count}</span>}
    {t.comment_count > 0 && <span title="Thảo luận"><I n="comment" />{t.comment_count}</span>}
    {t.attachment_count > 0 && <span title="Đính kèm"><I n="clip" />{t.attachment_count}</span>}
  </span>
);

/* ---------------- Gantt ---------------- */
const dayMs = 86400000;
const toD = (s) => new Date(`${s}T00:00:00`);
const ROW_H = 34;
export function Gantt({ items }) {
  const nav = useNavigate();
  const rows = items.filter((t) => t.start_date || t.due_date);
  if (!rows.length) return <Empty>Chưa có công việc nào có ngày bắt đầu / hạn hoàn thành</Empty>;
  const starts = rows.map((t) => toD(t.start_date || t.created_at?.slice(0, 10) || t.due_date));
  const ends = rows.map((t) => toD(t.due_date || t.start_date));
  let min = new Date(Math.min(...starts, Date.now()) - 2 * dayMs);
  let max = new Date(Math.max(...ends, Date.now()) + 3 * dayMs);
  const span = Math.max(7, Math.round((max - min) / dayMs));
  const pct = (d) => ((d - min) / dayMs / span) * 100;
  const step = span > 120 ? 14 : span > 45 ? 7 : span > 20 ? 3 : 1;
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => new Date(min.getTime() + i * step * dayMs));
  const today = toD(todayStr());
  // đường phụ thuộc: việc trước (kết thúc) → việc sau (bắt đầu)
  const idx = new Map(rows.map((t, i) => [t.id, i]));
  const links = [];
  rows.forEach((t, i) => (t.dep_ids || []).forEach((d) => {
    const j = idx.get(d);
    if (j === undefined) return;
    links.push({ from: j, to: i, bad: starts[i] < new Date(ends[j].getTime() + dayMs) - 1 && !['done', 'cancelled'].includes(rows[j].status) });
  }));
  return (
    <div className="gantt">
      <div className="gantt-head"><div className="gantt-name"><b>Công việc</b></div>
        <div className="gantt-days">{ticks.map((d, i) => <span key={i} style={{ left: `${pct(d)}%` }}>{String(d.getDate()).padStart(2, '0')}/{d.getMonth() + 1}</span>)}</div>
      </div>
      <div className="gantt-body">
      {rows.map((t, i) => {
        const s = starts[i]; const e = new Date(ends[i].getTime() + dayMs);
        const conflict = links.some((l) => l.to === i && l.bad);
        return (
          <div key={t.id} className="gantt-row">
            <div className="gantt-name" title={t.title}>{t.parent_id ? <I n="sub" /> : ''}<Link to={`/tasks/${t.id}`}>{t.title}</Link> <small className="muted">{t.assignee_name}</small>
              {conflict && <span className="badge badge-red" title="Bắt đầu trước khi việc phụ thuộc kết thúc" style={{ marginLeft: 4 }}>⚠ chồng lịch</span>}</div>
            <div className="gantt-track">
              <div className="gantt-today" style={{ left: `${pct(today)}%` }} />
              <div className={`gantt-bar ${t.is_overdue ? 'late' : ''} ${conflict ? 'conflict' : ''}`} style={{ left: `${pct(s)}%`, width: `${Math.max(1, pct(e) - pct(s))}%` }}
                title={`${fmtDate(t.start_date)} → ${fmtDate(t.due_date)} · ${t.progress}%`} onClick={() => nav(`/tasks/${t.id}`)}>
                <i style={{ width: `${t.progress}%` }} /><span>{t.progress}%</span>
              </div>
            </div>
          </div>
        );
      })}
      {links.length > 0 && (
        <svg className="gantt-links" viewBox={`0 0 100 ${rows.length * ROW_H}`} preserveAspectRatio="none" style={{ height: rows.length * ROW_H }}>
          {links.map((l, k) => {
            const x1 = pct(new Date(ends[l.from].getTime() + dayMs)); const y1 = l.from * ROW_H + ROW_H / 2;
            const x2 = pct(starts[l.to]); const y2 = l.to * ROW_H + ROW_H / 2;
            const mid = Math.max(x1 + 0.6, Math.min(x2 - 0.6, x1 + 1.2));
            return <g key={k} className={l.bad ? 'bad' : ''}>
              <path d={`M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`} vectorEffect="non-scaling-stroke" />
              <path d={`M ${x2} ${y2} l -0.5 -4 M ${x2} ${y2} l -0.5 4`} vectorEffect="non-scaling-stroke" />
            </g>;
          })}
        </svg>
      )}
      </div>
    </div>
  );
}

/* ---------------- Lịch ---------------- */
export function Calendar({ items, month, setMonth }) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const startDow = (first.getDay() + 6) % 7; // T2 = 0
  const days = Array.from({ length: 42 }, (_, i) => new Date(y, m - 1, 1 - startDow + i));
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const byDay = {};
  items.forEach((t) => { if (t.due_date) (byDay[t.due_date] ||= []).push(t); });
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const td = todayStr();
  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="btn btn-ghost btn-sm" onClick={() => shift(-1)}>‹</button>
        <b>Tháng {m}/{y}</b>
        <button className="btn btn-ghost btn-sm" onClick={() => shift(1)}>›</button>
        <small className="muted">Công việc hiển thị theo hạn hoàn thành</small>
      </div>
      <div className="cal">
        {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} className="dow">{d}</div>)}
        {days.map((d) => {
          const k = key(d);
          return (
            <div key={k} className={`${d.getMonth() !== m - 1 ? 'other' : ''} ${k === td ? 'today' : ''}`}>
              <div>{d.getDate()}</div>
              {(byDay[k] || []).map((t) => (
                <Link key={t.id} to={`/tasks/${t.id}`} className={`ev ${t.is_overdue ? 'late' : ''} ${t.status === 'done' ? 'done' : ''}`} title={`${t.title} – ${t.assignee_name}`}>{t.title}</Link>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

export function TaskTable({ items, selected, onSelect }) {
  const nav = useNavigate();
  const sel = selected ? new Set(selected) : null;
  const toggle = (id, on) => onSelect(on ? [...sel, id] : [...sel].filter((x) => x !== id));
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{sel && <th style={{ width: 30 }}><input type="checkbox" checked={items.length > 0 && items.every((t) => sel.has(t.id))} onChange={(e) => onSelect(e.target.checked ? items.map((t) => t.id) : [])} /></th>}<th>Công việc</th><th>Người thực hiện</th><th>Người giao</th><th>Ưu tiên</th><th>Hạn</th><th style={{ width: 140 }}>Tiến độ</th><th>Trạng thái</th></tr></thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id} className="clickable" onClick={() => nav(`/tasks/${t.id}`)}>
              {sel && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(t.id)} onChange={(e) => toggle(t.id, e.target.checked)} /></td>}
              <td>{t.important && <span title="Quan trọng" style={{ color: '#e8a400' }}>★ </span>}{t.parent_id ? <I n="sub" /> : ''}<Link to={`/tasks/${t.id}`} onClick={(e) => e.stopPropagation()}>{t.title}</Link><br />
                <small className="muted">{[t.project_name, t.group_name, t.phase_name, t.goal_title && `🎯 ${t.goal_title}`, t.department_name].filter(Boolean).join(' · ')}</small> <TaskIcons t={t} />
                {Number(t.blocked_by) > 0 && <span className="badge badge-amber" title="Đang chờ công việc phụ thuộc hoàn thành" style={{ marginLeft: 4 }}>⛓ chờ {t.blocked_by} việc</span>}
                {(t.labels || []).map((l) => <span key={l} className="badge badge-blue" style={{ marginLeft: 4 }}>#{l}</span>)}</td>
              <td>{t.assignee_name}</td>
              <td>{t.assigner_name}</td>
              <td><StatusBadge map={PRIORITY} value={t.priority} /></td>
              <td className={t.is_overdue ? 'overdue' : ''}>{fmtDate(t.due_date)}{t.is_overdue && <I n="warn" style={{ color: 'var(--red)', marginLeft: 4 }} />}</td>
              <td><Progress value={t.progress} /></td>
              <td><StatusBadge map={TASK_STATUS} value={t.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Tasks() {
  const { user, atLeast } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const scope = sp.get('scope') || 'mine';
  const view = sp.get('view') || 'list';
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [f, setF] = useState({ status: sp.get('status') || 'open', priority: '', q: '', company_id: sp.get('company_id') || '', department_id: sp.get('department_id') || '', project_id: '', assignee_id: sp.get('assignee_id') || '', overdue: sp.get('overdue') || '', label: '' });
  const labels = useFetch(() => api.get('/work/labels').catch(() => []), []);
  const [creating, setCreating] = useState(false);
  const status = view === 'kanban' && f.status === 'open' ? '' : f.status;
  const params = { ...f, status, mine: scope === 'mine' ? 1 : '', assigned_by_me: scope === 'assigned' ? 1 : '', following: scope === 'following' ? 1 : '',
    include_sub: view === 'gantt' ? 1 : '' };
  const { data, loading, reload } = useFetch(() => api.get('/tasks' + qs(params)), [JSON.stringify(params)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const projects = useFetch(() => api.get('/projects'), []);
  const setQ = (o) => setSp({ scope, view, ...o });

  return (
    <>
      <div className="page-head">
        <div><h1>Công việc</h1><div className="sub">Giao việc, check-list, việc con, theo dõi tiến độ và nghiệm thu</div></div>
        <div className="row">
          <ViewSwitch value={view} onChange={(v) => setQ({ view: v })} views={[['list', <><I n="list" />Danh sách</>], ['kanban', <><I n="kanban" />Kanban</>], ['gantt', <><I n="gantt" />Gantt</>], ['calendar', <><I n="calendar-days" />Lịch</>]]} />
          <Link className="btn btn-ghost" to="/work/recurring"><I n="repeat" />Việc lặp lại</Link>
          <Link className="btn btn-ghost" to="/work/reports"><I n="chart" />Báo cáo</Link>
          <button className="btn" onClick={() => setCreating(true)}><I n="plus" />{atLeast('manager') ? 'Giao việc' : 'Tạo công việc'}</button>
        </div>
      </div>
      <div className="tabs">
        {[['mine', 'Việc của tôi'], ['assigned', 'Tôi đã giao'], ['following', 'Tôi theo dõi'], ...(atLeast('manager') ? [['all', 'Toàn bộ phạm vi']] : [['all', 'Tất cả tôi xem được']])].map(([k, l]) => (
          <button key={k} className={`tab ${scope === k ? 'active' : ''}`} onClick={() => setSp({ scope: k, view })}>{l}</button>
        ))}
      </div>
      <div className="card">
        <div className="filters">
          {scope === 'all' && atLeast('company_director') && <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />}
          <select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
            <option value="">Mọi dự án</option>
            {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {view !== 'kanban' && (
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="open">Đang mở</option><option value="">Tất cả trạng thái</option>
              {Object.entries(TASK_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
          <select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="">Mọi mức ưu tiên</option>
            {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={!!f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked ? '1' : '' })} /> Chỉ quá hạn</label>
          {labels.data?.length > 0 && (
            <select value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })}>
              <option value="">Mọi nhãn</option>
              {labels.data.map((l) => <option key={l.label} value={l.label}>#{l.label} ({l.n})</option>)}
            </select>
          )}
          <input placeholder="Tìm công việc…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        </div>
        {loading && !data ? <Loading /> : !data?.length && view !== 'calendar' ? <Empty>Không có công việc</Empty> : (
          view === 'kanban' ? <Kanban items={data} onMoved={reload} />
            : view === 'gantt' ? <Gantt items={data} />
              : view === 'calendar' ? <Calendar items={data || []} month={month} setMonth={setMonth} />
                : <TaskTable items={data} />
        )}
      </div>
      {creating && <TaskFormModal projectId={f.project_id} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); reload(); nav(`/tasks/${id}`); }} />}
    </>
  );
}
