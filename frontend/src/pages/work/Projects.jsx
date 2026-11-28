import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs, getToken } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Progress, Modal, Field, useToast, UserMultiSelect, Badge, ViewSwitch, Stat, fileToBase64 } from '../../components/ui';
import { fmtDate, fmtDateTime, timeAgo, TASK_STATUS } from '../../constants';
import { TaskFormModal, TaskTable, Gantt, Kanban, Calendar } from './Tasks';
import { ProjectGoals, ProjectReport, ProjectSettings, BulkBar, ImportTasksModal } from './ProjectExtra';
import { download } from '../../api';
import I from '../../components/Icon';

export const PROJECT_STATUS = {
  planning: { label: 'Lên kế hoạch', color: 'gray' }, active: { label: 'Đang thực hiện', color: 'blue' },
  on_hold: { label: 'Tạm dừng', color: 'amber' }, done: { label: 'Hoàn thành', color: 'green' }, cancelled: { label: 'Đã hủy', color: 'red' },
};
const ROLE = { manager: 'Quản lý', member: 'Thành viên', viewer: 'Chỉ xem' };

export function ProjectModal({ project, kind, onClose, onSaved }) {
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [f, setF] = useState(project ? {
    code: project.code || '', name: project.name, description: project.description || '', start_date: project.start_date || '', end_date: project.end_date || '',
    status: project.status, manager_id: project.manager_id,
    member_ids: project.members.filter((m) => m.role !== 'viewer').map((m) => m.id), viewer_ids: project.members.filter((m) => m.role === 'viewer').map((m) => m.id),
    phases: '', kind: project.kind || 'project', block: project.block || '', groups: '',
  } : { code: '', name: '', description: '', start_date: '', end_date: '', status: 'active', member_ids: [], viewer_ids: [], phases: '', kind: kind || 'project', block: '', groups: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr('');
    const members = [...f.member_ids.map((id) => ({ user_id: id, role: id === f.manager_id ? 'manager' : 'member' })),
      ...f.viewer_ids.filter((id) => !f.member_ids.includes(id)).map((id) => ({ user_id: id, role: 'viewer' }))];
    const body = { ...f, members, phases: project ? undefined : f.phases.split('\n').map((s) => s.trim()).filter(Boolean).map((name) => ({ name })),
      groups: project ? undefined : f.groups.split('\n').map((s) => s.trim()).filter(Boolean) };
    try { const r = project ? await api.put(`/projects/${project.id}`, body) : await api.post('/projects', body); onSaved(r.id || project.id); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal wide title={project ? 'Sửa dự án' : 'Tạo dự án'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.name.trim()} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Mã dự án"><input value={f.code} onChange={set('code')} placeholder="VD: DA-2027-01" /></Field>
        <Field label="Tên dự án" required><input value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Bắt đầu"><input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
        <Field label="Kết thúc"><input type="date" value={f.end_date} onChange={set('end_date')} /></Field>
        <Field label="Trạng thái"><select value={f.status} onChange={set('status')}>{Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Loại"><select value={f.kind} onChange={set('kind')}><option value="project">Dự án</option><option value="department">Phòng ban (không thời hạn)</option></select></Field>
        <Field label="Khối / Department" hint="Gom nhiều dự án/phòng ban vào 1 khối"><input value={f.block} onChange={set('block')} list="proj-blocks" /></Field>
      </div>
      <Field label="Mô tả / mục tiêu"><textarea rows={3} value={f.description} onChange={set('description')} /></Field>
      <Field label="Thành viên (được giao & nhận việc)"><UserMultiSelect users={dir.data} value={f.member_ids} onChange={(v) => setF({ ...f, member_ids: v })} /></Field>
      <Field label="Người chỉ xem (vd Ban GĐ, phòng liên quan)"><UserMultiSelect users={dir.data} value={f.viewer_ids} onChange={(v) => setF({ ...f, viewer_ids: v })} /></Field>
      {!project && <Field label="Nhóm công việc (mỗi dòng 1 nhóm)" hint="VD: Việc cần làm, Đang triển khai, Chờ duyệt"><textarea rows={3} value={f.groups} onChange={set('groups')} /></Field>}
      {!project && <Field label="Các giai đoạn (mỗi dòng 1 giai đoạn)"><textarea rows={3} value={f.phases} onChange={set('phases')} placeholder={'Khảo sát\nThiết kế\nThi công\nNghiệm thu'} /></Field>}
    </Modal>
  );
}

export default function Projects() {
  const { atLeast } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ status: 'open', q: '', kind: '' });
  const [creating, setCreating] = useState(false);
  const { data, loading, reload } = useFetch(() => api.get('/projects' + qs(f)), [JSON.stringify(f)]);
  return (
    <>
      <div className="page-head">
        <div><h1>Dự án</h1><div className="sub">Quản lý công việc theo dự án, giai đoạn và thành viên</div></div>
        {atLeast('manager') && <button className="btn" onClick={() => setCreating(true)}><I n="plus" />Tạo dự án</button>}
      </div>
      <div className="card">
        <div className="tabs" style={{ marginTop: 0 }}>
          {[['', 'Tất cả'], ['project', 'Dự án'], ['department', 'Phòng ban']].map(([k, l]) => <button key={k} className={`tab ${f.kind === k ? 'active' : ''}`} onClick={() => setF({ ...f, kind: k })}>{l}</button>)}
        </div>
        <div className="filters">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="open">Đang mở</option><option value="">Tất cả</option>
            {Object.entries(PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <input placeholder="Tìm tên / mã dự án…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        </div>
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có dự án</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Dự án</th><th>Quản lý</th><th>Thời gian</th><th>Việc</th><th>Quá hạn</th><th style={{ width: 150 }}>Tiến độ</th><th>Trạng thái</th></tr></thead>
            <tbody>{[...data].sort((a, b) => (a.block || '~').localeCompare(b.block || '~')).map((p, i, arr) => [
              (p.block || '') !== (arr[i - 1]?.block ?? null) && (p.block || arr.some((x) => x.block)) ? <tr key={'b' + i}><td colSpan={7} style={{ background: 'var(--bg, #f6f7f9)' }}><b><I n="right" />{p.block || 'Chưa xếp khối'}</b></td></tr> : null,
              <tr key={p.id} className="clickable" onClick={() => nav(`/projects/${p.id}`)}>
                <td><b>{p.kind === 'department' ? <I n="building" /> : ''}{p.name}</b><br /><small className="muted">{[p.code, p.department_name || p.company_name].filter(Boolean).join(' · ')} · {p.member_count} thành viên</small></td>
                <td>{p.manager_name}</td>
                <td>{fmtDate(p.start_date)} → {fmtDate(p.end_date)}</td>
                <td>{p.done_count}/{p.task_count}</td>
                <td className={p.overdue_count ? 'overdue' : ''}>{p.overdue_count || ''}</td>
                <td><Progress value={p.progress} /></td>
                <td><Badge color={PROJECT_STATUS[p.status]?.color}>{PROJECT_STATUS[p.status]?.label}</Badge></td>
              </tr>,
            ])}</tbody>
          </table></div>
        )}
      </div>
      {creating && <ProjectModal onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); reload(); nav(`/projects/${id}`); }} />}
    </>
  );
}

export function ProjectDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: p, loading, error, reload } = useFetch(() => api.get(`/projects/${id}`), [id]);
  const [view, setView] = useState(null);
  const [sel, setSel] = useState([]);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [phase, setPhase] = useState('');
  const [grp, setGrp] = useState('');
  const [tab, setTab] = useState(new URLSearchParams(location.search).get('tab') || 'tasks');
  const [newGroup, setNewGroup] = useState('');
  const tasks = useFetch(() => api.get('/tasks' + qs({ project_id: id, include_sub: view === 'gantt' ? 1 : '', status: '' })), [id, view === 'gantt', p?.task_count]);
  useEffect(() => { if (p && view === null) setView(p.settings?.default_view || 'list'); }, [p, view]);
  const [modal, setModal] = useState(null);
  const [newPhase, setNewPhase] = useState('');
  if (loading && !p) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const list = (tasks.data || []).filter((t) => (!phase || String(t.phase_id) === phase) && (!grp || String(t.group_id || '0') === grp));
  const refresh = () => { reload(); tasks.reload(); };
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/projects">← Dự án</Link></div><h1>{p.name}</h1>
          <div className="sub">{[p.code, p.department_name || p.company_name, `Quản lý: ${p.manager_name}`].filter(Boolean).join(' · ')}</div></div>
        <div className="row">
          <Badge color={PROJECT_STATUS[p.status]?.color}>{PROJECT_STATUS[p.status]?.label}</Badge>
          {p.permissions.edit && <button className="btn btn-ghost" onClick={() => setModal('edit')}>Sửa</button>}
          {p.permissions.add_task && <button className="btn" onClick={() => setModal('task')}><I n="plus" />Thêm công việc</button>}
        </div>
      </div>
      <div className="stats">
        <Stat label="Tiến độ" value={`${p.progress}%`} sub={`${fmtDate(p.start_date)} → ${fmtDate(p.end_date)}`} />
        <Stat label="Công việc" value={p.task_count} sub={`${p.done_count} hoàn thành`} />
        <Stat label="Quá hạn" value={p.overdue_count} tone={p.overdue_count ? 'red' : ''} />
        <Stat label="Thành viên" value={p.member_count} />
      </div>
      <div className="tabs">
        {[['tasks', 'Công việc'], ['goals', `Mục tiêu${p.goals?.length ? ` (${p.goals.length})` : ''}`], ['posts', 'Thảo luận'], ['files', 'Tài liệu'], ['activity', 'Hoạt động'], ['report', 'Báo cáo'], ...(p.permissions.edit ? [['settings', 'Tùy chỉnh']] : [])].map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'posts' && <ProjectPosts p={p} />}
      {tab === 'files' && <ProjectFiles p={p} />}
      {tab === 'activity' && <ProjectActivity p={p} />}
      {tab === 'goals' && <ProjectGoals p={p} onChanged={refresh} />}
      {tab === 'report' && <ProjectReport p={p} />}
      {tab === 'settings' && <ProjectSettings p={p} onSaved={refresh} />}
      {tab === 'tasks' && <div className="grid detail-grid">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="row">
            <select value={phase} onChange={(e) => setPhase(e.target.value)}>
              <option value="">Mọi giai đoạn</option>
              {p.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}</option>)}
            </select>
            {p.groups?.length > 0 && <select value={grp} onChange={(e) => setGrp(e.target.value)}>
              <option value="">Mọi nhóm công việc</option>
              {p.groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.task_count})</option>)}
              <option value="0">(Chưa xếp nhóm)</option>
            </select>}
            </div>
            <div className="row">
              <ViewSwitch value={view || 'list'} onChange={(v) => { setView(v); setSel([]); }} views={[['list', <><I n="list" />Danh sách</>], ['kanban', <><I n="kanban" />Kanban</>], ['gantt', <><I n="gantt" />Gantt</>], ['calendar', <><I n="calendar" />Lịch</>]]} />
              <button className="btn btn-ghost btn-sm" title="Xuất Excel" onClick={() => download(`/tasks/export?project_id=${p.id}`, `cong-viec-${p.code || p.id}.xlsx`)}><I n="download" />Excel</button>
              {p.permissions.add_task && <button className="btn btn-ghost btn-sm" onClick={() => setModal('import')}><I n="upload" />Nhập Excel</button>}
            </div>
          </div>
          {view === 'list' && <BulkBar p={p} ids={sel} onDone={() => { setSel([]); refresh(); }} onClear={() => setSel([])} />}
          {tasks.loading && !tasks.data ? <Loading /> : !list.length ? <Empty>Chưa có công việc</Empty>
            : view === 'gantt' ? <Gantt items={list} /> : view === 'kanban' ? <Kanban items={list} onMoved={refresh} />
            : view === 'calendar' ? <Calendar items={list} month={month} setMonth={setMonth} /> : <TaskTable items={list} selected={sel} onSelect={setSel} />}
        </div>
        <div>
          {p.description && <div className="card"><h2>Mục tiêu</h2><div className="pre">{p.description}</div></div>}
          <div className="card">
            <h2>Nhóm công việc</h2>
            {(p.groups || []).map((g) => (
              <div key={g.id} className="check-row">
                <span style={{ flex: 1 }}><b>{g.name}</b> <small className="muted">{g.task_count} việc</small></span>
                {p.permissions.edit && <button className="icon-btn" title="Đổi tên" onClick={async () => { const n = prompt('Tên nhóm công việc', g.name); if (n?.trim()) { await api.put(`/projects/groups/${g.id}`, { name: n.trim() }); refresh(); } }}><I n="edit" /></button>}
                {p.permissions.edit && <button className="icon-btn" title="Xóa" onClick={async () => { if (confirm(`Xóa nhóm ${g.name}? Công việc vẫn giữ lại.`)) { await api.del(`/projects/groups/${g.id}`); refresh(); } }}><I n="x" /></button>}
              </div>
            ))}
            {p.permissions.edit && (
              <form className="row" style={{ marginTop: 8 }} onSubmit={async (e) => { e.preventDefault(); await api.post(`/projects/${p.id}/groups`, { name: newGroup }); setNewGroup(''); refresh(); }}>
                <input style={{ flex: 1 }} placeholder="Thêm nhóm công việc…" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
                <button className="btn btn-sm" disabled={!newGroup.trim()}>Thêm</button>
              </form>
            )}
          </div>
          <div className="card">
            <h2>Giai đoạn</h2>
            {p.phases.map((ph) => (
              <div key={ph.id} className="check-row" style={{ flexWrap: 'wrap' }}>
                <span style={{ flex: 1 }}><b>{ph.name}</b> <small className="muted">{ph.task_count} việc</small></span>
                <span style={{ width: 110 }}><Progress value={ph.progress} /></span>
                {p.permissions.edit && <button className="icon-btn" title="Xóa" onClick={async () => { if (confirm(`Xóa giai đoạn ${ph.name}?`)) { await api.del(`/projects/phases/${ph.id}`); refresh(); } }}><I n="x" /></button>}
              </div>
            ))}
            {p.permissions.edit && (
              <form className="row" style={{ marginTop: 8 }} onSubmit={async (e) => { e.preventDefault(); await api.post(`/projects/${p.id}/phases`, { name: newPhase }); setNewPhase(''); refresh(); }}>
                <input style={{ flex: 1 }} placeholder="Thêm giai đoạn…" value={newPhase} onChange={(e) => setNewPhase(e.target.value)} />
                <button className="btn btn-sm" disabled={!newPhase.trim()}>Thêm</button>
              </form>
            )}
          </div>
          <div className="card">
            <h2>Thành viên</h2>
            {p.members.map((m) => (
              <div key={m.id} className="check-row"><span style={{ flex: 1 }}>{m.full_name} <small className="muted">{m.department_name}</small></span>
                <small>{ROLE[m.role]}</small>{m.open_tasks > 0 && <Badge color="blue">{m.open_tasks} việc</Badge>}</div>
            ))}
          </div>
          <div className="card">
            <h2>Theo trạng thái</h2>
            {Object.entries(TASK_STATUS).map(([k, v]) => p.by_status[k] ? <div key={k} className="check-row"><span style={{ flex: 1 }}>{v.label}</span><b>{p.by_status[k]}</b></div> : null)}
            {p.permissions.edit && <button className="btn btn-red btn-sm" style={{ marginTop: 12 }} onClick={async () => {
              if (!confirm('Xóa dự án? Công việc vẫn được giữ lại nhưng bỏ liên kết dự án.')) return;
              try { await api.del(`/projects/${p.id}`); toast('Đã xóa dự án'); nav('/projects'); } catch (e) { toast(e.message, 'err'); }
            }}>Xóa dự án</button>}
          </div>
        </div>
      </div>}
      {modal === 'edit' && <ProjectModal project={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === 'import' && <ImportTasksModal p={p} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'task' && <TaskFormModal projectId={p.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
    </>
  );
}

function ProjectPosts({ p }) {
  const { user } = useAuth();
  const { data, reload } = useFetch(() => api.get(`/projects/${p.id}/posts`), [p.id]);
  const [text, setText] = useState('');
  const [reply, setReply] = useState({});
  const post = async (content, parent_id) => { await api.post(`/projects/${p.id}/posts`, { content, parent_id }); reload(); };
  const roots = (data || []).filter((x) => !x.parent_id).reverse();
  return (
    <div className="card">
      <form onSubmit={async (e) => { e.preventDefault(); await post(text); setText(''); }}>
        <textarea rows={3} placeholder="Viết thảo luận, thông báo cho cả dự án…" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}><button className="btn" disabled={!text.trim()}>Đăng</button></div>
      </form>
      {!roots.length && <Empty>Chưa có thảo luận</Empty>}
      {roots.map((x) => (
        <div key={x.id} style={{ borderTop: '1px solid var(--border, #e5e7eb)', padding: '10px 0' }}>
          <div className="row"><b>{x.full_name}</b><small className="muted">{timeAgo(x.created_at)}</small>
            {(x.user_id === user.id || p.permissions.edit) && <button className="link right" onClick={async () => { if (confirm('Xóa bài này?')) { await api.del(`/projects/posts/${x.id}`); reload(); } }}>Xóa</button>}</div>
          <div className="pre">{x.content}</div>
          <div style={{ marginLeft: 24 }}>
            {(data || []).filter((c) => c.parent_id === x.id).map((c) => (
              <div key={c.id} style={{ padding: '4px 0' }}><b>{c.full_name}</b> <small className="muted">{timeAgo(c.created_at)}</small><div className="pre">{c.content}</div></div>
            ))}
            <form className="row" onSubmit={async (e) => { e.preventDefault(); await post(reply[x.id], x.id); setReply({ ...reply, [x.id]: '' }); }}>
              <input style={{ flex: 1 }} placeholder="Trả lời…" value={reply[x.id] || ''} onChange={(e) => setReply({ ...reply, [x.id]: e.target.value })} />
              <button className="btn btn-sm" disabled={!reply[x.id]?.trim()}>Gửi</button>
            </form>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProjectFiles({ p }) {
  const toast = useToast();
  const { data, reload } = useFetch(() => api.get(`/projects/${p.id}/files`), [p.id]);
  const [busy, setBusy] = useState(false);
  const upload = async (files) => {
    setBusy(true);
    try {
      for (const file of files) await api.post(`/projects/${p.id}/files`, { file_name: file.name, mime: file.type, data: await fileToBase64(file) });
      toast('Đã tải lên'); reload();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const open = async (f) => {
    const url = f.source === 'task' ? `/tasks/attachments/${f.id}` : `/projects/files/${f.id}`;
    const res = await fetch((import.meta.env.VITE_API_URL || '/api') + url, { headers: { Authorization: `Bearer ${getToken()}` } });
    const blob = await res.blob();
    window.open(URL.createObjectURL(blob), '_blank');
  };
  return (
    <div className="card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload([...e.dataTransfer.files]); }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <small className="muted">Kéo thả tệp vào đây hoặc chọn tệp. Gồm cả tệp đính kèm trong công việc của dự án.</small>
        <label className="btn">{busy ? 'Đang tải…' : '+ Tải tệp lên'}<input type="file" multiple hidden onChange={(e) => upload([...e.target.files])} /></label>
      </div>
      {!data?.length ? <Empty>Chưa có tài liệu</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Tên tệp</th><th>Nguồn</th><th>Người tải</th><th>Ngày</th><th>Dung lượng</th><th /></tr></thead>
          <tbody>{data.map((f) => (
            <tr key={f.source + f.id}>
              <td><button className="link" onClick={() => open(f)}>{f.file_name}</button></td>
              <td>{f.source === 'task' ? <Link to={`/tasks/${f.task_id}`}>{f.task_title}</Link> : 'Dự án'}</td>
              <td>{f.full_name}</td><td>{fmtDateTime(f.created_at)}</td><td>{f.size ? `${Math.ceil(f.size / 1024)} KB` : ''}</td>
              <td>{f.source === 'project' && <button className="icon-btn" onClick={async () => { if (confirm('Xóa tệp?')) { await api.del(`/projects/files/${f.id}`); reload(); } }}><I n="x" /></button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function ProjectActivity({ p }) {
  const { data } = useFetch(() => api.get(`/projects/${p.id}/activity`), [p.id]);
  if (!data) return <Loading />;
  return (
    <div className="card">
      {!data.length && <Empty>Chưa có hoạt động</Empty>}
      {data.map((a, i) => (
        <div key={i} className="check-row">
          <small className="muted" style={{ width: 130 }}>{fmtDateTime(a.created_at)}</small>
          <span style={{ flex: 1 }}><b>{a.full_name}</b> {a.kind === 'post' ? 'thảo luận: ' : <>· <Link to={`/tasks/${a.task_id}`}>{a.task_title}</Link> · </>}
            {a.note}{a.status && <> <Badge color={TASK_STATUS[a.status]?.color}>{TASK_STATUS[a.status]?.label}</Badge></>}</span>
        </div>
      ))}
    </div>
  );
}
