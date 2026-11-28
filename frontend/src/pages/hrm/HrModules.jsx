/* Các phân hệ HRM kiểu Base dùng chung 1 khung: danh sách – form – duyệt – file */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs, download, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, MoneyInput, fileToBase64 } from '../../components/ui';
import { fmtDate, money, todayStr } from '../../constants';
import { FilePicker } from '../payables/PayableModals';
import { Person } from './Contracts';
import I from '../../components/Icon';

let META = null;
export const useHrMeta = () => useFetch(async () => (META ||= await api.get('/hrm/x/meta')), []);
const catCache = {};
const useCatalog = (kind) => useFetch(async () => (kind ? (catCache[kind] ||= await api.get(`/hrm/catalog/${kind}`)) : []), [kind]);

export const GROUPS = {
  careers: { title: 'Phát triển sự nghiệp', modules: ['recruit', 'career', 'devplan', 'improvement', 'termination'] },
  jobfunctions: { title: 'Bàn giao nghiệp vụ', modules: ['jobfunction'] },
  documents: { title: 'Hồ sơ nhân viên (giấy tờ)', modules: ['document'] },
  requests: { title: 'Đề xuất cập nhật thông tin', modules: ['update_request'] },
  insurance: { title: 'Bảo hiểm', modules: ['insurance'] },
  tax: { title: 'Thuế TNCN', modules: ['tax'] },
  benefits: { title: 'Phúc lợi', modules: ['benefit'] },
  workrules: { title: 'Quy định làm việc – Vi phạm', modules: ['violation'] },
  assets: { title: 'Tài sản bàn giao (gồm tài sản trí tuệ)', modules: ['asset'] },
  merit: { title: 'Thành tựu, ghi nhận', modules: ['award', 'cert', 'milestone', 'appreciation'], leaderboard: true },
  board: { title: 'Bảng thông báo & văn bản công ty', modules: ['announcement'] },
};
/** Trường có thể đề xuất cập nhật */
export const UPDATABLE = { phone: 'Điện thoại', email: 'Email công việc', personal_email: 'Email cá nhân', current_address: 'Chỗ ở hiện tại', permanent_address: 'Địa chỉ thường trú',
  marital_status: 'Tình trạng hôn nhân', bank_account: 'Số tài khoản ngân hàng', bank_name: 'Tên ngân hàng', bank_holder: 'Chủ tài khoản', bank_branch: 'Chi nhánh ngân hàng',
  emergency_name: 'Người liên hệ khẩn cấp', emergency_phone: 'SĐT liên hệ khẩn cấp', emergency_relation: 'Quan hệ', education_level: 'Trình độ', major: 'Chuyên ngành', school: 'Trường',
  other_phone: 'SĐT khác', id_number: 'Số CCCD', id_issue_date: 'Ngày cấp CCCD', id_issue_place: 'Nơi cấp CCCD', personal_tax_code: 'MST cá nhân' };

/* ---------- Ô nhập theo kiểu trường ---------- */
function Input({ f, value, onChange, users, depts }) {
  const cat = useCatalog(f.type === 'catalog' ? f.kind : null);
  const v = value ?? '';
  switch (f.type) {
    case 'textarea': return <textarea rows={3} value={v} onChange={(e) => onChange(e.target.value)} />;
    case 'date': return <input type="date" value={v} onChange={(e) => onChange(e.target.value)} />;
    case 'money': return <MoneyInput value={v} onChange={onChange} />;
    case 'number': return <input type="number" value={v} onChange={(e) => onChange(e.target.value)} />;
    case 'bool': return <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> Có</label>;
    case 'select': return <select value={v} onChange={(e) => onChange(e.target.value)}><option value="">— Chọn —</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>;
    case 'user': return <select value={v} onChange={(e) => onChange(e.target.value)}><option value="">— Chọn —</option>{(users || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` – ${u.department_name}` : ''}</option>)}</select>;
    case 'dept': return <select value={v} onChange={(e) => onChange(e.target.value)}><option value="">— Không đổi —</option>{(depts || []).map((d) => <option key={d.id} value={d.id}>{d.company_code} · {d.name}</option>)}</select>;
    case 'catalog': return <select value={v} onChange={(e) => onChange(e.target.value)}><option value="">— Chọn —</option>{(cat.data || []).filter((c) => c.is_active || String(c.id) === String(v)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
    default: return <input value={v} onChange={(e) => onChange(e.target.value)} />;
  }
}

function ChangesEditor({ value, onChange }) {
  const rows = Object.entries(value || {});
  const free = Object.keys(UPDATABLE).filter((k) => !(k in (value || {})));
  return (
    <div>
      {rows.map(([k, v]) => (
        <div key={k} className="row" style={{ marginBottom: 6 }}>
          <span style={{ width: 200 }}>{UPDATABLE[k] || k}</span>
          <input style={{ flex: 1 }} type={/date/.test(k) ? 'date' : 'text'} value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
          <button type="button" className="icon-btn" onClick={() => { const n = { ...value }; delete n[k]; onChange(n); }}><I n="x" /></button>
        </div>
      ))}
      {free.length > 0 && <select value="" onChange={(e) => e.target.value && onChange({ ...(value || {}), [e.target.value]: '' })}><option value="">+ Thêm thông tin cần thay đổi…</option>{free.map((k) => <option key={k} value={k}>{UPDATABLE[k]}</option>)}</select>}
    </div>
  );
}

export function RecordModal({ mkey, item, userId, onClose, onSaved }) {
  const meta = useHrMeta();
  const { user } = useAuth();
  const dir = useFetch(() => api.get('/users/directory'), []);
  const depts = useFetch(() => api.get('/departments'), []);
  const mod = meta.data?.modules[mkey];
  const [f, setF] = useState(() => {
    const base = { user_id: item?.user_id || userId || '', catalog_id: item?.catalog_id || '', status: item?.status || '' };
    if (item) { ['title', 'record_date', 'date_from', 'date_to', 'amount'].forEach((k) => { base[k] = item[k] ?? ''; }); Object.assign(base, item.data || {}); }
    return base;
  });
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mod && !item && mod.fields.some((x) => x.key === 'record_date' && x.required) && !f.record_date) setF((s) => ({ ...s, record_date: todayStr() }));
  }, [mod]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mod) return null;
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...f, files: await Promise.all(files.map(async (x) => ({ name: x.name, content: await fileToBase64(x) }))) };
      if (mkey === 'update_request') body.data = { changes: f.changes || {} };
      if (item) await api.put(`/hrm/x/${mkey}/${item.id}`, body); else await api.post(`/hrm/x/${mkey}`, body);
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const people = mod.anyTarget ? (dir.data || []).filter((u) => u.id !== user.id) : dir.data;
  return (
    <Modal wide title={`${item ? 'Sửa' : 'Thêm'}: ${mod.label}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        {!mod.noUser && !userId && !item && (
          <Field label={mod.anyTarget ? 'Ghi nhận cho' : 'Nhân sự'} required>
            <select value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })}>
              <option value="">— Chọn nhân sự —</option>
              {(people || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` – ${u.department_name}` : ''}</option>)}
            </select>
          </Field>
        )}
        {mod.catalog && <Field label={mod.catalogLabel} required={mod.catalogRequired}><Input f={{ type: 'catalog', kind: mod.catalog }} value={f.catalog_id} onChange={(v) => setF({ ...f, catalog_id: v })} /></Field>}
        {mod.statuses && !item && <Field label="Trạng thái" hint="Người không có quyền duyệt sẽ tự để trạng thái chờ"><select value={f.status || mod.defaultStatus} onChange={(e) => setF({ ...f, status: e.target.value })}>{Object.entries(mod.statuses).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        {mod.fields.filter((x) => x.type !== 'textarea' && x.type !== 'changes').map((x) => (
          <Field key={x.key} label={x.label} required={x.required}><Input f={x} value={f[x.key]} onChange={(v) => setF({ ...f, [x.key]: v })} users={dir.data} depts={depts.data} /></Field>
        ))}
      </div>
      {mod.fields.filter((x) => x.type === 'textarea').map((x) => <Field key={x.key} label={x.label} required={x.required}><Input f={x} value={f[x.key]} onChange={(v) => setF({ ...f, [x.key]: v })} /></Field>)}
      {mod.fields.some((x) => x.type === 'changes') && <Field label="Thông tin cần thay đổi" required><ChangesEditor value={f.changes || {}} onChange={(v) => setF({ ...f, changes: v })} /></Field>}
      {mod.files && <Field label="File đính kèm"><FilePicker files={files} setFiles={setFiles} accept=".pdf,.docx,.xlsx,image/*" title={<><b>Kéo thả file vào đây</b> hoặc bấm để chọn</>} hint="PDF, ảnh chụp, Word…" /></Field>}
    </Modal>
  );
}

const show = (r, x) => {
  const v = x.col ? r[x.col] : r.data?.[x.key];
  if (v === null || v === undefined || v === '') return '';
  if (x.type === 'date') return fmtDate(v);
  if (x.type === 'money') return money(v);
  if (x.type === 'bool') return v ? <I n="check" style={{ color: 'var(--green)' }} /> : '';
  if (['user', 'dept', 'catalog'].includes(x.type)) return r.names?.[x.key] || '';
  if (x.type === 'changes') return Object.entries(v || {}).map(([k, val]) => `${UPDATABLE[k] || k}: ${val}`).join('; ');
  return String(v).length > 80 ? `${String(v).slice(0, 80)}…` : v;
};

/** Bảng bản ghi của 1 phân hệ (dùng ở trang phân hệ và trong hồ sơ nhân sự) */
export function RecordList({ mkey, userId, compact, filters = {}, canAdd = true, addLabel }) {
  const meta = useHrMeta();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [st, setSt] = useState(filters.status || '');
  const [exp, setExp] = useState('');
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const params = { user_id: userId || '', q, status: st, expiring: exp, ...filters, ...(filters.status !== undefined ? {} : {}) };
  const list = useFetch(() => api.get(`/hrm/x/${mkey}` + qs({ ...params, status: st })), [mkey, userId, q, st, exp, JSON.stringify(filters)]);
  const { user } = useAuth();
  const mod = meta.data?.modules[mkey];
  if (!mod) return <Loading />;
  const cols = mod.fields.filter((x) => x.list);
  const PM = ['award', 'cert', 'milestone', 'appreciation', 'violation'].includes(mkey) ? 'reward' : 'hrm_profile';
  const allowAdd = canAdd && (user.role === 'admin' || !!user.perms?.[PM]?.edit || !!user.perms?.[PM]?.create
    || (!mod.noUser && (mod.selfCreate && (!userId || userId === user.id || mod.anyTarget) || (['manager', 'company_director', 'group_director'].includes(user.role) && userId !== user.id))));
  const act = async (r, status) => {
    const note = status === 'rejected' ? prompt('Lý do:') : null;
    if (status === 'rejected' && note === null) return;
    try { await api.post(`/hrm/x/${mkey}/${r.id}/status`, { status, note }); toast('Đã cập nhật'); list.reload(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div>
      <div className="filters">
        {!compact && <input placeholder="Tìm nhanh…" value={q} onChange={(e) => setQ(e.target.value)} />}
        {mod.statuses && <select value={st} onChange={(e) => setSt(e.target.value)}><option value="">Mọi trạng thái</option>{Object.entries(mod.statuses).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>}
        {mod.expiring && <select value={exp} onChange={(e) => setExp(e.target.value)}><option value="">Tất cả</option><option value="30">Sắp hết hạn (30 ngày)</option><option value="90">Hết hạn trong 90 ngày</option></select>}
        {allowAdd && <button className="btn btn-sm right" onClick={() => setEdit({})}><I n="plus" />{addLabel || 'Thêm'}</button>}
      </div>
      {list.loading && !list.data ? <Loading /> : !list.data?.items.length ? <Empty>Chưa có dữ liệu</Empty> : (
        <div className="table-wrap"><table className="emp-table">
          <thead><tr>
            {!userId && !mod.noUser && <th>Nhân sự</th>}
            {mod.catalog && <th>{mod.catalogLabel}</th>}
            {cols.map((x) => <th key={x.key} className={x.type === 'money' ? 'num' : ''}>{x.label}</th>)}
            {mod.statuses && <th>Trạng thái</th>}
            {mod.key === 'appreciation' && <th>Người ghi nhận</th>}
            <th></th>
          </tr></thead>
          <tbody>{list.data.items.map((r) => (
            <tr key={r.id}>
              {!userId && !mod.noUser && <td><Person id={r.user_id} name={r.full_name} sub={r.department_name} /></td>}
              {mod.catalog && <td>{r.catalog_name}</td>}
              {cols.map((x) => <td key={x.key} className={x.type === 'money' ? 'num' : ''} style={x.type === 'textarea' || x.type === 'changes' ? { whiteSpace: 'normal', minWidth: 220 } : null}>
                {show(r, x)}{x.key === 'date_to' && mod.expiring && r.date_to && r.date_to < todayStr() ? <Badge color="red">Hết hạn</Badge> : ''}</td>)}
              {mod.statuses && <td><Badge color={mod.statuses[r.status]?.[1]}>{mod.statuses[r.status]?.[0] || r.status}</Badge>{r.approved_by_name && <><br /><small className="muted">{r.approved_by_name}</small></>}</td>}
              {mod.key === 'appreciation' && <td><small>{r.created_by_name}</small></td>}
              <td className="row" style={{ minWidth: 0, gap: 4 }}>
                {r.file_count > 0 && <button className="link" onClick={() => setView(r)}><I n="clip" />{r.file_count}</button>}
                {r.can_edit && mod.statuses?.approved && r.status === 'pending' && <><button className="btn btn-green btn-sm" onClick={() => act(r, 'approved')}>Duyệt</button><button className="btn btn-ghost btn-sm" onClick={() => act(r, 'rejected')}>Từ chối</button></>}
                {r.can_edit && mod.statuses && !mod.statuses.approved && <select value={r.status} onChange={(e) => act(r, e.target.value)} style={{ width: 'auto', height: 30 }}>{Object.entries(mod.statuses).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>}
                {r.can_edit && mod.key === 'award' && r.status === 'nominated' && <button className="btn btn-green btn-sm" onClick={() => act(r, 'approved')}>Trao</button>}
                {r.can_edit && <button className="link" onClick={() => setEdit(r)}>Sửa</button>}
                {r.can_edit && <button className="link" onClick={async () => { if (confirm('Xóa bản ghi này?')) { await api.del(`/hrm/x/${mkey}/${r.id}`); list.reload(); } }}>Xóa</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {list.data?.total > list.data?.items.length && <small className="muted">Hiển thị {list.data.items.length}/{list.data.total} – dùng tìm kiếm để lọc</small>}
      {edit && <RecordModal mkey={mkey} item={edit.id ? edit : null} userId={userId} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Đã lưu'); list.reload(); }} />}
      {view && <FilesModal mkey={mkey} id={view.id} onClose={() => setView(null)} />}
    </div>
  );
}

function FilesModal({ mkey, id, onClose }) {
  const { data } = useFetch(() => api.get(`/hrm/x/${mkey}/${id}`), [id]);
  const [url, setUrl] = useState(null);
  const [cur, setCur] = useState(null);
  const open = async (f) => { setCur(f); setUrl(await blobUrl(`/hrm/x/files/${f.id}`)); };
  return (
    <Modal wide title="File đính kèm" onClose={onClose}>
      {!data ? <Loading /> : data.files.map((f) => (
        <div key={f.id} className="check-row"><button className="link" style={{ flex: 1, textAlign: 'left' }} onClick={() => open(f)}>{f.file_name}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => download(`/hrm/x/files/${f.id}?download=1`, f.file_name)}>Tải xuống</button></div>
      ))}
      {url && (/pdf/.test(cur.mime) ? <iframe title="file" src={url} style={{ width: '100%', height: 600, border: 0 }} /> : /^image/.test(cur.mime) ? <img src={url} alt="" style={{ maxWidth: '100%' }} /> : null)}
    </Modal>
  );
}

function Leaderboard() {
  const [p, setP] = useState('this');
  const { data } = useFetch(() => api.get('/hrm/x/leaderboard' + qs({ period: p })), [p]);
  return (
    <div>
      <div className="seg" style={{ marginBottom: 10 }}>{[['this', 'Tháng này'], ['last', 'Tháng trước'], ['all', 'Tổng tất cả']].map(([k, l]) => <button key={k} className={p === k ? 'on' : ''} onClick={() => setP(k)}>{l}</button>)}</div>
      {!data ? <Loading /> : !data.items.length ? <Empty>Chưa có ghi nhận / giải thưởng</Empty> : (
        <table><thead><tr><th>#</th><th>Nhân sự</th><th className="num">Điểm</th><th className="num">Ghi nhận</th><th className="num">Giải thưởng</th></tr></thead>
          <tbody>{data.items.map((x, i) => <tr key={x.id}><td>{i < 3 ? <I n="medal" size={18} style={{ color: ['#d4a017', '#9ca3af', '#b87333'][i] }} /> : i + 1}</td><td><Person id={x.id} name={x.full_name} sub={x.department_name} /></td><td className="num"><b>{x.points}</b></td><td className="num">{x.appreciations}</td><td className="num">{x.awards}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}

/** Trang phân hệ: /hrm/m/:group */
export default function HrModulePage() {
  const { group } = useParams();
  const [sp, setSp] = useSearchParams();
  const meta = useHrMeta();
  const g = GROUPS[group];
  if (!g) return <Empty>Không có phân hệ</Empty>;
  const tab = sp.get('tab') || g.modules[0];
  if (!meta.data) return <Loading />;
  const tabs = [...g.modules.map((m) => [m, meta.data.modules[m].short || meta.data.modules[m].label]), ...(g.leaderboard ? [['leaderboard', 'Bảng xếp hạng']] : [])];
  return (
    <>
      <div className="page-head"><div><h1>{g.title}</h1></div></div>
      {tabs.length > 1 && <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k })}>{l.toUpperCase()}</button>)}</div>}
      <div className="card">
        {tab === 'leaderboard' ? <Leaderboard /> : <RecordList key={tab} mkey={tab} addLabel={tab === 'appreciation' ? 'Gửi ghi nhận' : tab === 'update_request' ? 'Tạo đề xuất' : 'Thêm'} />}
      </div>
    </>
  );
}

/* ---------- Cài đặt danh mục ---------- */
export function HrSettings() {
  const meta = useHrMeta();
  const toast = useToast();
  const [kind, setKind] = useState('office');
  const list = useFetch(() => api.get(`/hrm/catalog/${kind}`), [kind]);
  const [ed, setEd] = useState(null);
  if (!meta.data) return <Loading />;
  const def = meta.data.catalogs[kind];
  const save = async () => {
    try {
      if (ed.id) await api.put(`/hrm/catalog/${kind}/${ed.id}`, ed); else await api.post(`/hrm/catalog/${kind}`, ed);
      delete catCache[kind]; setEd(null); list.reload(); toast('Đã lưu');
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <>
      <div className="page-head"><div><h1>Cài đặt nhân sự</h1><div className="sub">Danh mục dùng cho hồ sơ, hợp đồng và các phân hệ</div></div></div>
      <div className="m-stack" style={{ display: 'grid', gridTemplateColumns: '260px minmax(0,1fr)', gap: 16 }}>
        <div className="card" style={{ alignSelf: 'start' }}>
          {Object.entries(meta.data.catalogs).map(([k, c]) => <button key={k} className={`nav-sub ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{c.label}</button>)}
          <hr />
          <Link className="nav-sub" to="/hrm/contracts?tab=types">Phân loại hợp đồng</Link>
          <Link className="nav-sub" to="/admin/org">Cơ cấu tổ chức (công ty, phòng ban)</Link>
          <Link className="nav-sub" to="/admin/roles">Phân quyền (nhóm quyền)</Link>
          <Link className="nav-sub" to="/admin/settings">Cấu hình chung</Link>
          <Link className="nav-sub" to="/hrm/timesheet-codes">Mã chấm công nhân sự</Link>
          <Link className="nav-sub" to="/hrm/activity">Dữ liệu hoạt động</Link>
        </div>
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>{def.label}</h2><button className="btn btn-sm" onClick={() => setEd({ code: '', name: '', data: {}, sort_order: 0, is_active: true })}><I n="plus" />Tạo mới</button></div>
          {list.loading && !list.data ? <Loading /> : !list.data.length ? <Empty /> : (
            <table className="mt"><thead><tr><th>#</th><th>Tên</th><th>Mã</th>{(def.fields || []).map((x) => <th key={x.key}>{x.label}</th>)}<th>Trạng thái</th><th className="num">Đang dùng</th><th></th></tr></thead>
              <tbody>{list.data.map((c, i) => (
                <tr key={c.id}><td>{i + 1}</td><td><b>{c.name}</b></td><td>{c.code}</td>
                  {(def.fields || []).map((x) => <td key={x.key}>{x.type === 'money' ? money(c.data?.[x.key]) : x.type === 'date' ? fmtDate(c.data?.[x.key]) : c.data?.[x.key]}</td>)}
                  <td>{c.is_active ? <Badge color="green">Đang dùng</Badge> : <Badge>Ngừng</Badge>}</td><td className="num">{c.used}</td>
                  <td className="row" style={{ minWidth: 0 }}><button className="link" onClick={() => setEd({ ...c })}>Sửa</button>
                    <button className="link" onClick={async () => { if (!confirm(`Xóa "${c.name}"?`)) return; const r = await api.del(`/hrm/catalog/${kind}/${c.id}`); toast(r.message || 'Đã xóa'); delete catCache[kind]; list.reload(); }}>Xóa</button></td></tr>
              ))}</tbody></table>
          )}
        </div>
      </div>
      {ed && (
        <Modal title={`${ed.id ? 'Sửa' : 'Thêm'}: ${def.label}`} onClose={() => setEd(null)} footer={<><button className="btn btn-ghost" onClick={() => setEd(null)}>Hủy</button><button className="btn" disabled={!ed.name} onClick={save}>Lưu</button></>}>
          <div className="form-grid">
            <Field label="Tên" required><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></Field>
            <Field label="Mã"><input value={ed.code || ''} onChange={(e) => setEd({ ...ed, code: e.target.value })} /></Field>
            {(def.fields || []).map((x) => (
              <Field key={x.key} label={x.label}>
                {x.type === 'money' ? <MoneyInput value={ed.data?.[x.key] ?? ''} onChange={(v) => setEd({ ...ed, data: { ...ed.data, [x.key]: v } })} />
                  : x.type === 'textarea' ? <textarea rows={2} value={ed.data?.[x.key] || ''} onChange={(e) => setEd({ ...ed, data: { ...ed.data, [x.key]: e.target.value } })} />
                    : <input type={x.type === 'number' ? 'number' : x.type === 'date' ? 'date' : x.type === 'time' ? 'time' : 'text'} value={ed.data?.[x.key] ?? ''} onChange={(e) => setEd({ ...ed, data: { ...ed.data, [x.key]: e.target.value } })} />}
              </Field>
            ))}
            <Field label="Thứ tự"><input type="number" value={ed.sort_order} onChange={(e) => setEd({ ...ed, sort_order: e.target.value })} /></Field>
          </div>
          <label className="row"><input type="checkbox" checked={ed.is_active} onChange={(e) => setEd({ ...ed, is_active: e.target.checked })} /> Đang sử dụng</label>
        </Modal>
      )}
    </>
  );
}

/** Các mục trong hồ sơ nhân sự giống Base */
export const PROFILE_SECTIONS = [
  ['background', 'Học vấn, lịch sử làm việc, gia đình', ['education', 'workhistory', 'family']],
  ['career', 'Sự nghiệp & tuyển dụng', ['recruit', 'career', 'devplan', 'improvement']],
  ['benefit', 'Bảo hiểm, thuế, phúc lợi', ['insurance', 'tax', 'benefit']],
  ['jobs', 'Nghiệp vụ được giao', ['jobfunction']],
  ['merit', 'Thành tựu & giải thưởng', ['award', 'cert', 'milestone', 'appreciation']],
  ['violation', 'Vi phạm', ['violation']],
  ['feedback', 'Đánh giá & phản hồi', ['feedback']],
  ['docs', 'Giấy tờ', ['document']],
  ['assets', 'Tài sản công ty', ['asset']],
  ['status', 'Tình trạng việc làm', ['termination']],
  ['requests', 'Đề xuất cập nhật', ['update_request']],
];
export function ProfileSection({ userId, modules }) {
  const meta = useHrMeta();
  if (!meta.data) return <Loading />;
  return modules.map((m) => (
    <div key={m} className="card">
      <h2>{meta.data.modules[m].label}</h2>
      <RecordList mkey={m} userId={userId} compact addLabel={m === 'update_request' ? 'Đề xuất thay đổi' : 'Thêm'} />
    </div>
  ));
}
