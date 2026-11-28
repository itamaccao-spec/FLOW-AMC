import { useState, Fragment } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, StatusBadge, Progress, Field, useToast, Modal, UserMultiSelect, fileToBase64 } from '../../components/ui';
import { TASK_STATUS, PRIORITY, REPORT_TYPES, fmtDate, fmtDateTime, timeAgo } from '../../constants';
import { TaskFormModal } from './Tasks';
import I from '../../components/Icon';

const MODE_LABEL = { manual: 'Nhập tay', checklist: 'Theo check-list', subtasks: 'Theo việc con (trọng số)' };
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function TransferModal({ t, onClose, onDone }) {
  const users = useFetch(() => api.get('/users'), []);
  const members = useFetch(() => (t.project_id ? api.get(`/projects/${t.project_id}/assignable`).catch(() => []) : Promise.resolve([])), []);
  const [f, setF] = useState({ assignee_id: '', note: '', include_subtasks: true });
  const [err, setErr] = useState('');
  const list = [...new Map([...(users.data || []), ...(members.data || [])].map((u) => [u.id, u])).values()].filter((u) => u.id !== t.assignee_id);
  return (
    <Modal title="Chuyển giao công việc" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button>
        <button className="btn" disabled={!f.assignee_id} onClick={async () => { try { await api.post(`/tasks/${t.id}/transfer`, f); onDone(); } catch (e) { setErr(e.message); } }}>Chuyển giao</button></>}>
      {err && <div className="error">{err}</div>}
      <p className="muted">Người đang làm: <b>{t.assignee_name}</b> — sau khi chuyển giao sẽ thành người theo dõi.</p>
      <Field label="Chuyển cho" required>
        <select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: Number(e.target.value) })}>
          <option value="">— Chọn —</option>
          {list.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` – ${u.department_name}` : ''}</option>)}
        </select>
      </Field>
      <Field label="Lý do / ghi chú"><textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <label className="row"><input type="checkbox" checked={f.include_subtasks} onChange={(e) => setF({ ...f, include_subtasks: e.target.checked })} /> Chuyển cả các việc con của người này</label>
    </Modal>
  );
}

const OPEN_ST = ['todo', 'in_progress', 'review'];

export default function TaskDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { data: t, loading, error, reload } = useFetch(() => api.get(`/tasks/${id}`), [id]);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [prog, setProg] = useState(null);
  const [note, setNote] = useState('');
  const [actNote, setActNote] = useState('');
  const [newItem, setNewItem] = useState('');
  const [comment, setComment] = useState('');
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editFollow, setEditFollow] = useState(null);
  const [resText, setResText] = useState(null);

  const run = async (fn, msg) => {
    setBusy(true);
    try { await fn(); if (msg) toast(msg); setNote(''); setActNote(''); setProg(null); reload(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const upload = async (files, kind = 'file') => {
    if (!files.length) return;
    const payload = await Promise.all([...files].map(async (f) => ({ name: f.name, content: await fileToBase64(f) })));
    run(() => api.post(`/tasks/${t.id}/attachments`, { files: payload, kind }), `Đã đính kèm ${files.length} tệp`);
  };
  const openFile = async (a) => { const u = await blobUrl(`/tasks/attachments/${a.id}`); const x = document.createElement('a'); x.href = u; x.download = a.file_name; x.target = '_blank'; x.click(); };

  if (loading && !t) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const p = t.permissions;
  const curProg = prog ?? t.progress;
  const overdue = t.due_date && t.due_date < new Date().toISOString().slice(0, 10) && ['todo', 'in_progress', 'review'].includes(t.status);
  const doneCount = t.checklist.filter((c) => c.done).length;

  return (
    <>
      <div className="page-head">
        <div>
          {t.parent_id && <div className="sub"><I n="parent" />Việc cha: <Link to={`/tasks/${t.parent_id}`}>{t.parent_title}</Link></div>}
          <h1>{t.title}</h1>
          <div className="sub">{t.project_id ? <><Link to={`/projects/${t.project_id}`}>{t.project_name}</Link>{t.phase_name ? ` · ${t.phase_name}` : ''} · </> : ''}{t.department_name} · {t.company_name}</div>
        </div>
        <div className="row">
          <StatusBadge map={TASK_STATUS} value={t.status} />
          {p.edit && <button className="btn btn-ghost" onClick={() => setModal('edit')}>Sửa</button>}
          {p.transfer && <button className="btn btn-ghost" onClick={() => setModal('transfer')}><I n="swap" />Chuyển giao</button>}
          <button className="btn btn-ghost" onClick={() => run(async () => { const r = await api.post(`/tasks/${t.id}/duplicate`); nav(`/tasks/${r.id}`); }, 'Đã nhân bản')}><I n="copy" />Nhân bản</button>
          {p.delete && <button className="btn btn-red" onClick={async () => {
            if (!confirm('Xóa công việc này (kèm việc con)?')) return;
            await api.del(`/tasks/${t.id}`); toast('Đã xóa'); nav('/tasks');
          }}>Xóa</button>}
        </div>
      </div>

      <div className="grid detail-grid">
        <div>
          <div className="card">
            <h2>Mô tả</h2>
            <div className="pre">{t.description || <span className="muted">Không có mô tả</span>}</div>
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>Kết quả công việc {t.project_settings?.require_result && <small className="muted">(bắt buộc khi hoàn thành)</small>}</h2>
              {p.result && resText === null && <button className="link" onClick={() => setResText(t.result || '')}><I n="edit" />Cập nhật</button>}
            </div>
            {resText !== null ? (
              <>
                <textarea rows={3} style={{ width: '100%', marginTop: 8 }} value={resText} onChange={(e) => setResText(e.target.value)} placeholder="Đã làm được gì, số liệu, nghiệm thu…" autoFocus />
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="btn btn-sm" disabled={busy} onClick={() => run(() => api.put(`/tasks/${t.id}/result`, { result: resText }).then(() => setResText(null)), 'Đã cập nhật kết quả')}>Lưu</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setResText(null)}>Hủy</button>
                </div>
              </>
            ) : <div className="pre" style={{ marginTop: 8 }}>{t.result || <span className="muted">Chưa có kết quả</span>}</div>}
            {t.result_files.map((a) => (
              <div key={a.id} className="check-row">
                <button className="link" onClick={() => openFile(a)}><I n="clip" />{a.file_name}</button><small className="muted">{kb(a.size)}</small>
                {p.result && <button className="icon-btn x" title="Xóa" onClick={() => confirm(`Xóa ${a.file_name}?`) && run(() => api.del(`/tasks/attachments/${a.id}`))}><I n="x" /></button>}
              </div>
            ))}
            {p.result && <label className="btn btn-ghost btn-sm" style={{ marginTop: 8 }}><I n="upload" />Thêm tài liệu kết quả<input type="file" multiple hidden onChange={(e) => upload(e.target.files, 'result')} /></label>}
          </div>

          {(t.deps.length > 0 || t.dependents.length > 0) && (
            <div className="card">
              <h2>Phụ thuộc</h2>
              {t.deps.length > 0 && <><small className="muted">Chờ các việc sau hoàn thành:</small>
                {t.deps.map((x) => <div key={x.id} className="check-row"><Link to={`/tasks/${x.id}`} style={{ flex: 1 }}>{x.title}</Link><small className="muted">{x.assignee_name} · {fmtDate(x.due_date) || '—'}</small><StatusBadge map={TASK_STATUS} value={x.status} /></div>)}</>}
              {t.dependents.length > 0 && <><small className="muted">Các việc đang chờ việc này:</small>
                {t.dependents.map((x) => <div key={x.id} className="check-row"><Link to={`/tasks/${x.id}`} style={{ flex: 1 }}>{x.title}</Link><small className="muted">{x.assignee_name}</small><StatusBadge map={TASK_STATUS} value={x.status} /></div>)}</>}
              {t.deps.some((x) => !['done', 'cancelled'].includes(x.status)) && OPEN_ST.includes(t.status) && <div className="warn-box" style={{ marginTop: 8 }}>⛓ Còn việc phụ thuộc chưa hoàn thành – nên chờ trước khi bắt đầu.</div>}
            </div>
          )}

          <div className="card">
            <h2>Check-list <small className="muted">{doneCount}/{t.checklist.length}</small></h2>
            {t.checklist.map((c) => (
              <div key={c.id} className={`check-row ${c.done ? 'done' : ''}`}>
                <input type="checkbox" checked={c.done} disabled={!p.checklist || busy} onChange={(e) => run(() => api.put(`/tasks/checklist/${c.id}`, { done: e.target.checked }))} />
                <span>{c.content}</span>
                {c.done && <small className="muted"><I n="check" />{c.done_by_name} · {fmtDate(c.done_at)}</small>}
                {p.checklist && <button className="icon-btn x" title="Xóa" onClick={() => run(() => api.del(`/tasks/checklist/${c.id}`))}><I n="x" /></button>}
              </div>
            ))}
            {p.checklist && (
              <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); newItem.trim() && run(() => api.post(`/tasks/${t.id}/checklist`, { content: newItem }).then(() => setNewItem(''))); }}>
                <input style={{ flex: 1 }} placeholder="Thêm mục check-list…" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
                <button className="btn btn-sm" disabled={!newItem.trim()}>Thêm</button>
              </form>
            )}
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>Công việc con <small className="muted">{t.subtasks.length}</small></h2>
              {p.add_subtask && <button className="btn btn-sm" onClick={() => setModal('sub')}><I n="plus" />Việc con</button>}
            </div>
            {t.subtasks.length > 0 && (
              <table style={{ marginTop: 8 }}>
                <thead><tr><th>Việc</th><th>Người làm</th><th>Hạn</th><th>Trọng số</th><th style={{ width: 120 }}>Tiến độ</th><th></th></tr></thead>
                <tbody>{t.subtasks.map((s) => (
                  <tr key={s.id}><td><Link to={`/tasks/${s.id}`}>{s.title}</Link></td><td>{s.assignee_name}</td>
                    <td className={s.is_overdue ? 'overdue' : ''}>{fmtDate(s.due_date)}</td><td>{s.weight}</td>
                    <td><Progress value={s.progress} /></td><td><StatusBadge map={TASK_STATUS} value={s.status} /></td></tr>
                ))}</tbody>
              </table>
            )}
          </div>

          {p.update_progress && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0 }}>Cập nhật tiến độ</h2>
              <div className="row">
                <input type="range" min={0} max={100} step={5} value={curProg} onChange={(e) => setProg(Number(e.target.value))} style={{ flex: 1 }} />
                <b style={{ width: 50, textAlign: 'right' }}>{curProg}%</b>
              </div>
              <Field label="Ghi chú"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Đã làm được gì, vướng mắc…" /></Field>
              <div className="row">
                <button className="btn" disabled={busy} onClick={() => run(() => api.post(`/tasks/${t.id}/progress`, { progress: curProg, note }), 'Đã cập nhật tiến độ')}>Cập nhật</button>
                <button className="btn btn-green" disabled={busy} onClick={() => run(() => api.post(`/tasks/${t.id}/progress`, { progress: 100, note }), 'Đã báo hoàn thành')}><I n="check" />Báo hoàn thành</button>
              </div>
            </div>
          )}
          {!p.update_progress && p.report_done && (
            <div className="card row">
              <span className="muted">Tiến độ tự tính {MODE_LABEL[t.progress_mode].toLowerCase()}.</span>
              <button className="btn btn-green right" disabled={busy} onClick={() => confirm('Báo hoàn thành toàn bộ công việc?') && run(() => api.post(`/tasks/${t.id}/progress`, { progress: 100 }), 'Đã báo hoàn thành')}><I n="check" />Báo hoàn thành</button>
            </div>
          )}

          {(p.approve || p.cancel || p.reopen) && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0 }}>{p.approve ? 'Nghiệm thu' : 'Xử lý công việc'}</h2>
              <Field label="Ghi chú / ý kiến"><textarea rows={2} value={actNote} onChange={(e) => setActNote(e.target.value)} /></Field>
              <div className="row">
                {p.approve && <button className="btn btn-green" disabled={busy} onClick={() => run(() => api.post(`/tasks/${t.id}/action`, { action: 'approve', note: actNote }), 'Đã nghiệm thu')}><I n="check" />Nghiệm thu đạt</button>}
                {p.approve && <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api.post(`/tasks/${t.id}/action`, { action: 'rework', note: actNote }), 'Đã yêu cầu làm lại')}><I n="undo" />Yêu cầu làm lại</button>}
                {p.reopen && <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api.post(`/tasks/${t.id}/action`, { action: 'reopen', note: actNote }), 'Đã mở lại')}>Mở lại</button>}
                {p.cancel && t.project_settings?.fail_enabled !== false && <button className="btn btn-ghost" disabled={busy} onClick={() => confirm('Đánh giá công việc này THẤT BẠI?') && run(() => api.post(`/tasks/${t.id}/action`, { action: 'fail', note: actNote }), 'Đã đánh giá thất bại')}><I n="fail" />Thất bại</button>}
                {p.cancel && <button className="btn btn-red right" disabled={busy} onClick={() => confirm('Hủy công việc này?') && run(() => api.post(`/tasks/${t.id}/action`, { action: 'cancel', note: actNote }), 'Đã hủy')}>Hủy việc</button>}
              </div>
            </div>
          )}

          <div className="card">
            <h2>Thảo luận <small className="muted">{t.comments.length}</small></h2>
            {t.comments.map((c) => (
              <div key={c.id} className="comment">
                <b>{c.full_name}</b> <small className="muted">· {timeAgo(c.created_at)}</small>
                {(c.user_id === user.id || user.role === 'admin') && <button className="link" style={{ float: 'right' }} onClick={() => run(() => api.del(`/tasks/comments/${c.id}`))}>Xóa</button>}
                <div className="pre">{c.content}</div>
              </div>
            ))}
            <form style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); comment.trim() && run(() => api.post(`/tasks/${t.id}/comments`, { content: comment }).then(() => setComment(''))); }}>
              <textarea rows={2} style={{ width: '100%' }} placeholder="Viết trao đổi… (người giao, người làm và người theo dõi sẽ nhận thông báo)" value={comment} onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form.requestSubmit(); }} />
              <div className="row"><small className="muted">Ctrl+Enter để gửi</small><button className="btn btn-sm right" disabled={!comment.trim() || busy}>Gửi</button></div>
            </form>
          </div>

          <div className="card">
            <h2>Lịch sử cập nhật</h2>
            <ul className="timeline">
              {t.updates.map((u) => (
                <li key={u.id}>
                  <b>{u.full_name}</b> <small>· {fmtDateTime(u.created_at)}</small>
                  <div>{u.status && <StatusBadge map={TASK_STATUS} value={u.status} />} {u.progress != null && <small>Tiến độ {u.progress}%</small>}</div>
                  {u.note && <div className="pre">{u.note}</div>}
                </li>
              ))}
            </ul>
          </div>

          {t.reports.length > 0 && (
            <div className="card">
              <h2>Xuất hiện trong báo cáo</h2>
              <table><tbody>
                {t.reports.map((r, i) => (
                  <tr key={i}><td><Link to={`/reports/${r.id}`}>{REPORT_TYPES[r.type]} {fmtDate(r.period_start)}</Link></td><td>{r.content}</td><td>{r.result}</td><td>{r.progress != null && `${r.progress}%`}</td></tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>

        <div>
          <div className="card">
            <h2>Thông tin</h2>
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
              <dt>Tiến độ</dt><dd><Progress value={t.progress} /><small className="muted">{MODE_LABEL[t.progress_mode]}</small></dd>
              <dt>Người thực hiện</dt><dd>{t.assignee_name}</dd>
              <dt>Người giao</dt><dd>{t.assigner_name}</dd>
              <dt>Ưu tiên</dt><dd><StatusBadge map={PRIORITY} value={t.priority} /></dd>
              <dt>Bắt đầu</dt><dd>{fmtDate(t.start_date) || '—'}</dd>
              <dt>Hạn</dt><dd className={overdue ? 'overdue' : ''}>{fmtDate(t.due_date) || '—'}{overdue && ' (quá hạn)'}</dd>
              {t.parent_id && <><dt>Trọng số</dt><dd>{t.weight}</dd></>}
              {t.goal && <><dt>Mục tiêu</dt><dd>🎯 {t.goal.title}</dd></>}
              {t.estimate_hours != null && <><dt>Thời lượng dự kiến</dt><dd>{Number(t.estimate_hours)} giờ</dd></>}
              <dt>Ma trận</dt><dd>{t.important ? '★ Quan trọng' : 'Không quan trọng'} · {['high', 'urgent'].includes(t.priority) ? 'Khẩn cấp' : 'Không khẩn cấp'}</dd>
              {(t.project_settings?.custom_fields || []).map((cf) => <Fragment key={cf.key}><dt>{cf.label}</dt><dd>{t.custom?.[cf.key] != null ? (cf.type === 'date' ? fmtDate(t.custom[cf.key]) : String(t.custom[cf.key])) : '—'}</dd></Fragment>)}
              <dt>Hoàn thành</dt><dd>{fmtDateTime(t.completed_at) || '—'}</dd>
              <dt>Tạo lúc</dt><dd>{fmtDateTime(t.created_at)}</dd>
            </dl>
          </div>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>Người theo dõi</h2>
              {p.edit && editFollow === null && <button className="link" onClick={() => setEditFollow(t.followers.map((x) => x.id))}>Sửa</button>}
            </div>
            {editFollow !== null ? (
              <>
                <UserMultiSelect users={dir.data} value={editFollow} onChange={setEditFollow} />
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="btn btn-sm" onClick={() => run(() => api.put(`/tasks/${t.id}/followers`, { user_ids: editFollow }).then(() => setEditFollow(null)), 'Đã cập nhật người theo dõi')}>Lưu</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditFollow(null)}>Hủy</button>
                </div>
              </>
            ) : t.followers.length ? <div className="multi-chips" style={{ border: 0, padding: 0 }}>{t.followers.map((x) => <span key={x.id} className="chip">{x.full_name}</span>)}</div>
              : <p className="muted">Chưa có</p>}
          </div>
          <div className="card">
            <h2>Đính kèm <small className="muted">{t.attachments.length}</small></h2>
            {t.attachments.map((a) => (
              <div key={a.id} className="check-row">
                <button className="link" onClick={() => openFile(a)}><I n="clip" />{a.file_name}</button>
                <small className="muted">{kb(a.size)}</small>
                <button className="icon-btn x" title="Xóa" onClick={() => confirm(`Xóa ${a.file_name}?`) && run(() => api.del(`/tasks/attachments/${a.id}`))}><I n="x" /></button>
              </div>
            ))}
            <label className="dropzone" style={{ marginTop: 8 }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
              <input type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
              Kéo thả hoặc bấm để chọn tệp (tối đa 20MB/tệp)
            </label>
          </div>
        </div>
      </div>
      {modal === 'edit' && <TaskFormModal task={t} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal === 'sub' && <TaskFormModal parent={t} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal === 'transfer' && <TransferModal t={t} onClose={() => setModal(null)} onDone={() => { setModal(null); toast('Đã chuyển giao'); reload(); }} />}
    </>
  );
}
