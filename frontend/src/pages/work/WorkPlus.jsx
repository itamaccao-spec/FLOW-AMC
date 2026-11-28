import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Badge, Progress, ViewSwitch, fileToBase64, useToast } from '../../components/ui';
import { fmtDate } from '../../constants';
import I from '../../components/Icon';
import { TaskFormModal, TaskTable, Kanban } from './Tasks';
import { ProjectModal } from './Projects';
import BizContracts from './BizContracts';
import Workflows from './Workflows';
import FinReports from '../finance/FinReports';

const COLORS = ['#1e63b5', '#0f766e', '#7c3aed', '#be185d', '#c2410c', '#12805c', '#302e6d', '#0e7490'];
const Letter = ({ p }) => <span className="wp-letter" style={{ background: COLORS[p.id % COLORS.length] }}>{p.kind === 'department' ? 'P' : 'D'}</span>;
const REASON = { assign: ['Giao việc', 'red'], mention: ['Nhắc đến bạn', 'blue'], direct: ['Gửi riêng', 'gray'] };
const dt = (t) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

/* ---------------- Danh sách việc (của tôi / tôi giao / theo dõi / dự án) ---------------- */
function TaskView({ params, title, sub, projectId, extra, onChanged }) {
  const [st, setSt] = useState('open');
  const [mode, setMode] = useState('list');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();
  const qs = new URLSearchParams({ ...params, ...(st === 'overdue' ? { overdue: '1' } : st === 'all' ? {} : { status: st }), ...(q ? { q } : {}) }).toString();
  const { data, loading, reload } = useFetch(() => api.get(`/tasks?${qs}`), [qs]);
  const items = data || [];
  const chips = [['open', 'Đang mở'], ['overdue', 'Quá hạn'], ['review', 'Chờ duyệt'], ['done', 'Hoàn thành'], ['all', 'Tất cả']];
  return (
    <>
      <div className="wp-head">
        <div style={{ flex: 1, minWidth: 0 }}><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
        <ViewSwitch value={mode} onChange={setMode} views={[['list', <><I n="list" />Danh sách</>], ['kanban', <><I n="kanban" />Kanban</>]]} />
        <button className="btn" onClick={() => setCreating(true)}><I n="plus" />Giao việc</button>
      </div>
      {extra}
      <div className="wp-filter">
        <div className="seg">{chips.map(([k, l]) => <button key={k} type="button" className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{l}</button>)}</div>
        <input placeholder="Tìm công việc…" defaultValue={q} onKeyDown={(e) => e.key === 'Enter' && setQ(e.target.value)} onBlur={(e) => setQ(e.target.value)} style={{ maxWidth: 260 }} />
        <span className="muted right">{loading ? '' : `${items.length} công việc`}</span>
      </div>
      <div className="card" style={{ padding: mode === 'kanban' ? 10 : 0 }}>
        {loading ? <Loading /> : !items.length ? <Empty>Không có công việc</Empty>
          : mode === 'list' ? <TaskTable items={items} /> : <Kanban items={items} onMoved={() => { reload(); onChanged(); }} />}
      </div>
      {creating && <TaskFormModal projectId={projectId} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); onChanged(); nav(`/tasks/${id}`); }} />}
    </>
  );
}

/* ---------------- Nhân viên của tôi ---------------- */
function Team() {
  const { data, loading } = useFetch(() => api.get('/tasks?include_sub=1'), []);
  const [who, setWho] = useState(null);
  const people = useMemo(() => {
    const m = new Map();
    for (const t of data || []) {
      const x = m.get(t.assignee_id) || { id: t.assignee_id, name: t.assignee_name, dept: t.department_name, open: 0, overdue: 0, review: 0, done: 0, items: [] };
      if (['todo', 'in_progress', 'review'].includes(t.status)) x.open++;
      if (t.is_overdue) x.overdue++;
      if (t.status === 'review') x.review++;
      if (t.status === 'done') x.done++;
      x.items.push(t); m.set(t.assignee_id, x);
    }
    return [...m.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
  }, [data]);
  const sel = people.find((p) => p.id === who);
  return (
    <>
      <div className="wp-head"><div style={{ flex: 1 }}><h1>Nhân viên của tôi</h1><div className="sub">Khối lượng việc của từng người trong phạm vi bạn quản lý – bấm vào một người để xem việc</div></div></div>
      {loading ? <Loading /> : !people.length ? <div className="card"><Empty>Chưa có dữ liệu</Empty></div> : (
        <div className="wp-team">
          {people.map((p) => (
            <button key={p.id} type="button" className={`card wp-person ${who === p.id ? 'on' : ''}`} onClick={() => setWho(who === p.id ? null : p.id)}>
              <span className="wp-letter big" style={{ background: COLORS[p.id % COLORS.length] }}>{p.name.split(' ').pop()[0]}</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}><b className="ellipsis">{p.name}</b><small className="muted ellipsis">{p.dept || ''}</small>
                <span className="wp-nums"><span>{p.open} đang làm</span>{p.overdue > 0 && <span className="red">{p.overdue} quá hạn</span>}{p.review > 0 && <span className="amber">{p.review} chờ duyệt</span>}<span className="green">{p.done} xong</span></span>
              </span>
            </button>
          ))}
        </div>
      )}
      {sel && <div className="card" style={{ padding: 0, marginTop: 14 }}><div style={{ padding: '12px 16px' }}><h3>Việc của {sel.name}</h3></div><TaskTable items={sel.items} /></div>}
    </>
  );
}

/* ---------------- WhatsApp ---------------- */
function WaSettings({ onClose }) {
  const { user } = useAuth();
  const toast = useToast();
  const prof = useFetch(() => api.get('/workplus/wa/profile'), []);
  const cloud = useFetch(() => (user.role === 'admin' ? api.get('/workplus/wa/cloud') : Promise.resolve(null)), []);
  const [f, setF] = useState(null);
  const [c, setC] = useState(null);
  useEffect(() => { if (prof.data) setF({ phone: prof.data.phone || '', names: prof.data.names.join(', '), keywords: prof.data.keywords.join(', '), include_assign_all: prof.data.include_assign_all, days: prof.data.days }); }, [prof.data]);
  useEffect(() => { if (cloud.data) setC({ ...cloud.data, app_secret: '' }); }, [cloud.data]);
  const split = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const save = async () => {
    try {
      await api.put('/workplus/wa/profile', { phone: f.phone, names: split(f.names), keywords: split(f.keywords), include_assign_all: f.include_assign_all, days: Number(f.days) || 30 });
      if (c) await api.put('/workplus/wa/cloud', { enabled: c.enabled, verify_token: c.verify_token, ...(c.app_secret ? { app_secret: c.app_secret } : {}) });
      toast('Đã lưu cài đặt WhatsApp'); onClose();
    } catch (e) { toast(e.message, 'err'); }
  };
  const hook = `${window.location.origin}/api/workplus/wa/webhook`;
  return (
    <Modal wide title="Kết nối WhatsApp" onClose={onClose} footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" onClick={save} disabled={!f}>Lưu</button></>}>
      {!f ? <Loading /> : <>
        <h3>Nhận diện bạn trong tin nhắn</h3>
        <div className="grid2">
          <label className="field"><span>Số điện thoại WhatsApp của bạn</span><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="09xx xxx xxx" /></label>
          <label className="field"><span>Chỉ lấy tin trong số ngày gần nhất</span><input type="number" min="1" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label>
        </div>
        <label className="field"><span>Tên người khác hay gọi / tag bạn (cách nhau dấu phẩy)</span><input value={f.names} onChange={(e) => setF({ ...f, names: e.target.value })} /></label>
        <small className="muted">Tin được lấy khi có <b>@tên</b>, <b>@số điện thoại</b> hoặc gọi <b>đủ họ tên</b> của bạn.</small>
        <label className="field" style={{ marginTop: 10 }}><span>Từ khoá giao việc (cách nhau dấu phẩy)</span><textarea rows={2} value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></label>
        <label className="row"><input type="checkbox" checked={f.include_assign_all} onChange={(e) => setF({ ...f, include_assign_all: e.target.checked })} />Lấy cả tin có từ khoá giao việc dù không nhắc tên (hợp với đoạn chat riêng 1-1 với sếp)</label>
        {c && <>
          <h3 style={{ marginTop: 18 }}>WhatsApp Cloud API (Meta) – nhận tin tự động <Badge color={c.enabled ? 'green' : 'gray'}>{c.enabled ? 'Đang bật' : 'Đang tắt'}</Badge></h3>
          <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>Dùng số WhatsApp Business của công ty. Tin nhắn gửi tới số này (hoặc nhóm do số này tạo) có tag nhân viên sẽ tự vào hộp tin của người đó. Cần đăng ký ứng dụng trên Meta for Developers và máy chủ có địa chỉ HTTPS truy cập được từ Internet.</div>
          <label className="field"><span>Địa chỉ Webhook (dán vào Meta)</span><input readOnly value={hook} onFocus={(e) => e.target.select()} /></label>
          <div className="grid2">
            <label className="field"><span>Verify token (tự đặt, giống bên Meta)</span><input value={c.verify_token} onChange={(e) => setC({ ...c, verify_token: e.target.value })} /></label>
            <label className="field"><span>App Secret {c.has_secret && <small className="muted">(đã lưu – để trống nếu giữ nguyên)</small>}</span><input type="password" value={c.app_secret} onChange={(e) => setC({ ...c, app_secret: e.target.value })} /></label>
          </div>
          <label className="row"><input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />Bật nhận tin qua WhatsApp Cloud API</label>
        </>}
      </>}
    </Modal>
  );
}

function WhatsApp({ onChanged, cat, setCat, counts, sync }) {
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState('new');
  const [flt, setFlt] = useState({ sender: '', chat: '', q: '' });
  const fq = new URLSearchParams({ cat, status: tab, ...Object.fromEntries(Object.entries(flt).filter(([, v]) => v)) }).toString();
  const { data, loading, reload } = useFetch(() => api.get(`/workplus/wa/messages?${fq}`), [fq]);
  const facets = useFetch(() => api.get(`/workplus/wa/facets?cat=${cat}`), [tab, cat]);
  const prof = useFetch(() => api.get('/workplus/wa/profile'), []);
  const [howto, setHowto] = useState(false);
  const [settings, setSettings] = useState(false);
  const [mk, setMk] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => { reload(); facets.reload(); onChanged(); };
  const p0 = prof.data;
  const chromePrompt = p0 ? `Dùng Claude in Chrome mở web.whatsapp.com (tài khoản WhatsApp của tôi, chỉ đọc – không gửi, không trả lời, không bấm gì làm thay đổi). Lấy tin trong ${p0.days} ngày gần đây, chia 2 loại: (1) tin nhắn riêng gửi cho tôi và tin trong nhóm có @tag hoặc gọi tên / số của tôi: ${[...p0.names.map((n) => '"' + n + '"'), p0.phone && '"' + p0.phone + '"'].filter(Boolean).join(', ')} – kind "direct" hoặc "mention"; (2) tin thông báo trong các nhóm tôi được thêm vào (thông báo, lịch họp, quyết định, chỉ đạo…) – kind "group". Mỗi tin lấy: tên nhóm/cuộc trò chuyện, người gửi, số điện thoại (nếu có), thời gian, nội dung. Sau đó mở AMACCAO FLOW (${window.location.origin}) đã đăng nhập và gửi vào Work+ qua POST /api/workplus/wa/ingest {messages:[{chat_name, sender_name, sender_phone, sent_at, body, kind}]}.` : '';
  const onFile = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.post('/workplus/wa/import', { file_name: file.name, content: await fileToBase64(file) });
      toast(`Đọc ${r.total} tin trong "${r.chat}" – ${r.found} tin liên quan đến bạn, thêm mới ${r.added}`); setTab('new'); refresh();
    } catch (er) { toast(er.message, 'err'); } finally { setBusy(false); }
  };
  const ignore = async (w, status = 'ignored') => { await api.post(`/workplus/wa/messages/${w.id}/status`, { status }); refresh(); };
  const firstLine = (s) => s.replace(/@[\p{L}\d.]+\s*/gu, '').split('\n')[0].trim().slice(0, 150) || 'Việc từ WhatsApp';
  return (
    <>
      <div className="wp-head">
        <div style={{ flex: 1 }}><h1>WhatsApp</h1><div className="sub">Tin nhắn WhatsApp tự động đổ về đây – bấm “Tạo công việc” để giao / nhận việc ngay</div></div>
        <button className="btn btn-ghost" onClick={() => setSettings(true)}><I n="settings" />Cài đặt</button>
      </div>
      <div className="wp-cats">
        <button type="button" className={cat === 'me' ? 'on' : ''} onClick={() => setCat('me')}><I n="comment-round" size={18} /><span><b>Nhắc đến tôi / nhắn cho tôi</b><small>@tag, gọi tên, số điện thoại, tin nhắn riêng</small></span>{counts.me > 0 && <span className="wp-count red">{counts.me}</span>}</button>
        <button type="button" className={cat === 'group' ? 'on' : ''} onClick={() => setCat('group')}><I n="megaphone" size={18} /><span><b>Thông báo từ các nhóm</b><small>Thông báo, lịch họp, quyết định, chỉ đạo trong nhóm</small></span>{counts.group > 0 && <span className="wp-count">{counts.group}</span>}</button>
      </div>
      <div className="wp-sync">
        <span className="wp-wa"><I n="refresh" size={14} /></span>
        <span style={{ flex: 1 }}>Tự động lấy từ <b>WhatsApp Web</b> (Claude in Chrome) · 2 tiếng/lần, thứ 2 – thứ 7
          {sync?.at ? <> · lần gần nhất <b>{dt(sync.at)}</b> ({sync.added} tin mới)</> : <> · chưa đồng bộ lần nào</>}</span>
        <a className="feed-link" onClick={() => setHowto(!howto)}>{howto ? 'Thu gọn' : 'Cách khác'}</a>
      </div>
      {howto && (
        <div className="wp-guide">
          <div><b>Nhập tay từ file:</b> trên điện thoại mở nhóm → <b>Thêm → Xuất đoạn chat → Không kèm phương tiện</b> → gửi file về máy →
            <label className={`btn btn-sm ${busy ? 'disabled' : ''}`} style={{ marginLeft: 8 }}><I n="upload" />{busy ? 'Đang đọc…' : 'Chọn file đoạn chat'}<input type="file" hidden accept=".txt,.zip" onChange={onFile} disabled={busy} /></label></div>
          <div style={{ marginTop: 6 }}>Hoặc nhờ Claude lấy ngay: <button className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(chromePrompt); toast('Đã sao chép lệnh – dán vào Claude'); }}><I n="copy" />Sao chép lệnh cho Claude</button></div>
        </div>
      )}
      <div className="tabs">{[['new', cat === 'group' ? 'Chưa xem' : 'Chưa xử lý'], ['task', 'Đã tạo công việc'], ['ignored', cat === 'group' ? 'Đã xem' : 'Đã bỏ qua']].map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
        {tab === 'ignored' && (data || []).length > 0 && <button className="btn btn-ghost btn-sm right" onClick={async () => { await api.del('/workplus/wa/messages'); refresh(); }}><I n="trash" />Xoá tin đã bỏ qua</button>}
      </div>
      <div className="wp-filter">
        <select value={flt.sender} onChange={(e) => setFlt({ ...flt, sender: e.target.value })} style={{ maxWidth: 240 }}>
          <option value="">Mọi người gửi</option>{(facets.data?.senders || []).map((x) => <option key={x.name} value={x.name}>{x.name}{x.phone ? ` (${x.phone})` : ''} – {x.n}</option>)}
        </select>
        <select value={flt.chat} onChange={(e) => setFlt({ ...flt, chat: e.target.value })} style={{ maxWidth: 240 }}>
          <option value="">Mọi nhóm / cuộc trò chuyện</option>{(facets.data?.chats || []).map((x) => <option key={x.name} value={x.name}>{x.name} – {x.n}</option>)}
        </select>
        <input placeholder="Tìm tên, số điện thoại hoặc nội dung…" style={{ maxWidth: 280 }} onKeyDown={(e) => { if (e.key === 'Enter') { const v = e.target.value.trim(); setFlt(/^[+\d\s.]{6,}$/.test(v) ? { ...flt, sender: v, q: '' } : { ...flt, q: v }); } }} />
        {(flt.sender || flt.chat || flt.q) && <a className="feed-link" onClick={() => setFlt({ sender: '', chat: '', q: '' })}>Bỏ lọc</a>}
      </div>
      {loading ? <Loading /> : !(data || []).length ? <div className="card"><Empty>{tab === 'new' ? 'Chưa có tin mới – tin sẽ tự đổ về ở lần đồng bộ tới' : 'Không có tin'}</Empty></div> : (
        <div className="wp-msgs">
          {data.map((w) => (
            <div key={w.id} className="card wp-msg">
              <div className="row" style={{ gap: 8 }}>
                <span className="wp-wa"><I n="comment-round" size={16} /></span>
                <b>{w.sender_name}</b>{w.sender_phone && <small className="muted">{w.sender_phone}</small>}<small className="muted">trong {w.chat_name} · {dt(w.sent_at)}</small>{w.source === 'chrome' && <Badge color="gray">Claude in Chrome</Badge>}
                <span className="right" /><Badge color={REASON[w.reason][1]}>{REASON[w.reason][0]}</Badge>
              </div>
              <div className="wp-msg-body">{w.body}</div>
              <div className="row" style={{ gap: 8 }}>
                {w.status === 'task' ? <Link to={`/tasks/${w.task_id}`}><I n="check" />Đã tạo việc: {w.task_title || `#${w.task_id}`}</Link> : <>
                  <button className="btn btn-sm" onClick={() => setMk(w)}><I n="plus" />Tạo công việc</button>
                  {w.status === 'new' ? <button className="btn btn-ghost btn-sm" onClick={() => ignore(w)}>{cat === 'group' ? 'Đã xem' : 'Bỏ qua'}</button> : <button className="btn btn-ghost btn-sm" onClick={() => ignore(w, 'new')}>Đưa lại vào chưa xử lý</button>}
                </>}
              </div>
            </div>
          ))}
        </div>
      )}
      {settings && <WaSettings onClose={() => setSettings(false)} />}
      {mk && <TaskFormModal defaults={{ title: firstLine(mk.body), description: `${mk.body}\n\n— Từ WhatsApp: ${mk.sender_name} (${mk.chat_name}), ${dt(mk.sent_at)}` }}
        onClose={() => setMk(null)}
        onSaved={async (id) => { await api.post(`/workplus/wa/messages/${mk.id}/link`, { task_id: id }); setMk(null); toast('Đã tạo công việc từ tin nhắn'); refresh(); nav(`/tasks/${id}`); }} />}
    </>
  );
}

/* ---------------- Trang Work+ ---------------- */
export default function WorkPlus() {
  const { user, atLeast } = useAuth();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') || 'mine';
  const pid = Number(sp.get('p')) || null;
  const ov = useFetch(() => api.get('/workplus/overview'), []);
  const bc = useFetch(() => api.get('/biz-contracts/counts').catch(() => ({})), []);
  const projects = useFetch(() => api.get('/projects?status=open'), []);
  const [q, setQ] = useState('');
  const [by, setBy] = useState(() => localStorage.getItem('wp_by') || 'block');
  const [closed, setClosed] = useState({});
  const [mkProject, setMkProject] = useState(null);
  const go = (v, p) => setSp(p ? { view: v, p } : { view: v });
  const changed = () => { ov.reload(); projects.reload(); bc.reload(); };
  const o = ov.data || {};

  const sections = useMemo(() => {
    const f = q.trim().toLowerCase();
    const list = (projects.data || []).filter((p) => !f || `${p.name} ${p.code || ''} ${p.company_name || ''}`.toLowerCase().includes(f));
    const m = new Map();
    for (const p of list) {
      const key = by === 'company' ? (p.company_name || 'Chưa gán công ty') : (p.block || 'Chưa phân loại');
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(p);
    }
    return [...m.entries()].sort((a, b) => (a[0].startsWith('Chưa') ? 1 : b[0].startsWith('Chưa') ? -1 : a[0].localeCompare(b[0], 'vi')));
  }, [projects.data, q, by]);
  const project = (projects.data || []).find((p) => p.id === pid);
  const projectsView = view === 'projects' || view === 'project';
  useEffect(() => { if (!sp.get('view')) setSp({ view: 'mine' }, { replace: true }); }, [sp, setSp]);

  return (
    <div className={projectsView ? 'wp' : 'wp-full'}>
      {projectsView && (
        <aside className="wp-side card">
          <div className="wp-brand"><I n="projects" size={20} /><b>Dự án & phòng ban</b></div>
          <div className="wp-search"><I n="search" size={15} /><input placeholder="Tìm nhanh dự án, phòng ban…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="wp-by">
          <span>Chia theo</span>
          <div className="seg">{[['block', 'Nhóm'], ['company', 'Công ty']].map(([k, l]) => <button key={k} type="button" className={by === k ? 'on' : ''} onClick={() => { setBy(k); localStorage.setItem('wp_by', k); }}>{l}</button>)}</div>
        </div>
        {projects.loading ? <Loading /> : sections.map(([name, list]) => (
          <div key={name} className="wp-sec">
            <button type="button" className="wp-sec-head" onClick={() => setClosed({ ...closed, [name]: !closed[name] })}>
              <span className="ellipsis">{name}</span><small>{list.length}</small><I n={closed[name] ? 'right' : 'down'} size={14} />
            </button>
            {!closed[name] && list.map((p) => (
              <button key={p.id} type="button" className={`wp-item ${view === 'project' && pid === p.id ? 'on' : ''}`} onClick={() => go('project', p.id)} title={`${p.name}${p.company_name ? ` – ${p.company_name}` : ''}`}>
                <Letter p={p} /><span className="wp-item-label">{p.name}</span>
                {Number(p.overdue_count) > 0 && <span className="wp-count red">{p.overdue_count}</span>}
              </button>
            ))}
          </div>
        ))}
        {!projects.loading && !sections.length && <div className="chat-empty">Chưa có dự án / phòng ban</div>}

        <div className="wp-sec">
          <div className="wp-sec-head static"><span>Tùy chỉnh</span></div>
          {atLeast('manager') && <button type="button" className="wp-item" onClick={() => setMkProject('project')}><I n="plus" size={17} /><span className="wp-item-label">Tạo dự án mới</span></button>}
          {atLeast('manager') && <button type="button" className="wp-item" onClick={() => setMkProject('department')}><I n="plus" size={17} /><span className="wp-item-label">Tạo phòng ban mới</span></button>}
          <Link to="/work/recurring" className="wp-item"><I n="repeat" size={17} /><span className="wp-item-label">Việc lặp lại</span></Link>
          <Link to="/projects" className="wp-item"><I n="projects" size={17} /><span className="wp-item-label">Quản lý dự án & phòng ban</span></Link>
        </div>
        </aside>
      )}
      <section className="wp-main">
        {view === 'mine' && <TaskView key="mine" params={{ mine: '1' }} title="Việc của tôi" sub={`Công việc được giao cho ${user.full_name}`} onChanged={changed} />}
        {view === 'assigned' && <TaskView key="assigned" params={{ assigned_by_me: '1' }} title="Việc tôi giao" sub={o.assigned_review ? `${o.assigned_review} việc đang chờ bạn duyệt / nghiệm thu` : 'Theo dõi các việc bạn đã giao cho người khác'} onChanged={changed} />}
        {view === 'following' && <TaskView key="following" params={{ following: '1' }} title="Việc tôi theo dõi" onChanged={changed} />}
        {view === 'team' && <Team />}
        {view === 'flow' && <Workflows pid={pid} jid={Number(sp.get('j')) || null} onChanged={changed}
          go={(p, j) => setSp(p ? (j ? { view: 'flow', p, j } : { view: 'flow', p }) : { view: 'flow' })} />}
        {view === 'finance' && <FinReports />}
        {view === 'contracts' && <BizContracts cid={Number(sp.get('c')) || null} go={(id) => setSp(id ? { view: 'contracts', c: id } : { view: 'contracts' })} onChanged={changed} />}
        {(view === 'whatsapp' || view === 'wa-group') && <WhatsApp onChanged={changed} cat={view === 'wa-group' ? 'group' : 'me'} setCat={(c) => go(c === 'group' ? 'wa-group' : 'whatsapp')} counts={{ me: o.wa_new_me, group: o.wa_new_group }} sync={o.wa_last_sync} />}
        {view === 'projects' && <div className="card"><Empty>Chọn một dự án / phòng ban bên trái để xem và giao việc</Empty></div>}
        {view === 'project' && (project ? (
          <TaskView key={`p${pid}`} params={{ project_id: String(pid) }} projectId={pid} onChanged={changed}
            title={project.name} sub={[project.kind === 'department' ? 'Phòng ban' : 'Dự án', project.company_name, project.block, project.manager_name && `Quản lý: ${project.manager_name}`].filter(Boolean).join(' · ')}
            extra={(
              <div className="wp-proj card">
                <div><small className="muted">Tiến độ</small><Progress value={Number(project.progress)} /></div>
                <div><small className="muted">Công việc</small><b>{project.done_count}/{project.task_count}</b></div>
                <div><small className="muted">Quá hạn</small><b className={Number(project.overdue_count) ? 'red' : ''}>{project.overdue_count}</b></div>
                <div><small className="muted">Thành viên</small><b>{project.member_count}</b></div>
                <div><small className="muted">Thời gian</small><b>{fmtDate(project.start_date) || '—'} → {fmtDate(project.end_date) || '—'}</b></div>
                <Link className="btn btn-ghost btn-sm right" to={`/projects/${project.id}`}><I n="external" />Trang dự án (Gantt, thảo luận, tài liệu)</Link>
              </div>
            )} />
        ) : <div className="card"><Empty>{projects.loading ? 'Đang tải…' : 'Không tìm thấy dự án / phòng ban'}</Empty></div>)}
      </section>
      {mkProject && <ProjectModal kind={mkProject} onClose={() => setMkProject(null)} onSaved={(id) => { setMkProject(null); projects.reload(); if (id) go('project', id); }} />}
    </div>
  );
}
