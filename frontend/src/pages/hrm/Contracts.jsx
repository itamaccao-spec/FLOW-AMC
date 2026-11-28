/* Hợp đồng nhân sự – giao diện tham khảo Base HRM */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs, download, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, MoneyInput, fileToBase64 } from '../../components/ui';
import { fmtDate, fmtDateTime, money, todayStr } from '../../constants';
import { FilePicker } from '../payables/PayableModals';
import I from '../../components/Icon';

export const EMP_ST = { probation: ['Thử việc', '#f0ad00', true], working: ['Chính thức', '#27ae60'], maternity: ['Nghỉ thai sản', '#2f80ed'], suspended: ['Tạm nghỉ', '#999'], resigned: ['Đã nghỉ việc', '#d64545'] };
export const StatusDot = ({ v }) => {
  const s = EMP_ST[v] || EMP_ST.working;
  return <span className="row" style={{ gap: 6, minWidth: 0, whiteSpace: 'nowrap' }}><span style={{ width: 14, height: 14, borderRadius: 7, display: 'inline-block', background: s[2] ? '#fff' : s[1], border: `2px solid ${s[1]}` }} />{s[0]}</span>;
};
const SIGN = { signed: ['Đã ký', '#27ae60'], pending: ['Chờ ký', '#f0ad00'], unsigned: ['Chưa ký', '#999'] };
const SignDot = ({ v }) => { const s = SIGN[v] || SIGN.signed; return <span className="row" style={{ gap: 6, minWidth: 0, whiteSpace: 'nowrap' }}><span style={{ width: 14, height: 14, borderRadius: 7, display: 'inline-block', background: s[1] }} />{s[0]}</span>; };
const K_ST = { active: ['Hiệu lực', 'green'], draft: ['Dự thảo', 'gray'], expired: ['Hết hạn', 'amber'], terminated: ['Chấm dứt', 'red'] };
const Avatar = ({ name }) => {
  const colors = ['#f6c1d1', '#c1d8f6', '#c9f0d1', '#f6e3b0', '#d9c8f3', '#bfe9e5'];
  const n = String(name || '?');
  return <span style={{ width: 22, height: 22, borderRadius: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 600, background: colors[n.length % colors.length], color: '#444', flex: 'none' }}>{n.trim().split(' ').pop()[0]}</span>;
};
export const Person = ({ id, name, sub }) => (
  <span className="row" style={{ gap: 8, minWidth: 0 }}><Avatar name={name} /><span><Link to={`/hrm/employees/${id}`} onClick={(e) => e.stopPropagation()}><b>{name}</b></Link>{sub && <><br /><small className="muted">{sub}</small></>}</span></span>
);
export const Pager = ({ page, ipp, total, onPage, onIpp }) => {
  const pages = Math.max(1, Math.ceil(total / ipp));
  const list = [...new Set([1, 2, 3, page - 1, page, page + 1, pages - 1, pages].filter((x) => x >= 1 && x <= pages))].sort((a, b) => a - b);
  return (
    <div className="row" style={{ justifyContent: 'space-between', marginTop: 10, flexWrap: 'wrap' }}>
      <span className="row" style={{ gap: 4 }}>
        <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
        {list.map((p, i) => <span key={p}>{i > 0 && p - list[i - 1] > 1 && <span className="muted"> … </span>}<button className={`btn btn-sm ${p === page ? '' : 'btn-ghost'}`} onClick={() => onPage(p)}>{p}</button></span>)}
        <button className="btn btn-ghost btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>›</button>
      </span>
      <span className="row muted" style={{ minWidth: 0 }}>Hiển thị kết quả {total ? (page - 1) * ipp + 1 : 0} - {Math.min(page * ipp, total)} của {total}
        <select value={ipp} onChange={(e) => onIpp(Number(e.target.value))} style={{ width: 'auto' }}>{[30, 50, 100, 200].map((n) => <option key={n} value={n}>{n} / trang</option>)}</select></span>
    </div>
  );
};

/* =================== Form hợp đồng =================== */
export function ContractModal({ empId, empName, item, onClose, onSaved }) {
  const types = useFetch(() => api.get('/hrm/contract-types'), []);
  const meta = useFetch(() => api.get('/hrm/meta'), []);
  const emps = useFetch(() => (empId ? Promise.resolve(null) : api.get('/hrm/employees?work_status=active')), []);
  const [uid, setUid] = useState(empId || '');
  const [f, setF] = useState(item ? { ...item, components: item.components || {}, salary_total: item.salary_total ?? '', base_salary: item.base_salary ?? '' }
    : { type_id: '', contract_no: '', sign_date: todayStr(), start_date: todayStr(), end_date: '', position: '', office: '', work_schedule: '', specialty: '',
      salary_total: '', base_salary: '', allowance: '', components: {}, status: 'active', sign_status: 'signed', note: '', extra_info: '' });
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setC = (k, v) => setF({ ...f, components: { ...f.components, [k]: v } });
  // điền sẵn từ hồ sơ khi chọn nhân sự
  useEffect(() => {
    if (item || !uid) return;
    api.get(`/hrm/employees/${uid}`).then((e) => setF((s) => ({ ...s, position: s.position || e.position || '', office: s.office || e.office || '', work_schedule: s.work_schedule || e.work_schedule || '',
      specialty: s.specialty || e.specialty || '', contract_no: s.contract_no || e.employee_code || '' }))).catch(() => {});
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickType = (id) => {
    const t = (types.data?.items || []).find((x) => String(x.id) === String(id));
    let end = f.end_date;
    if (t && f.start_date) {
      if (t.default_months) { const d = new Date(`${f.start_date}T00:00:00`); d.setMonth(d.getMonth() + t.default_months); d.setDate(d.getDate() - 1); end = d.toISOString().slice(0, 10); } else end = '';
    }
    setF({ ...f, type_id: id, end_date: end });
  };
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...f, files: await Promise.all(files.map(async (x) => ({ name: x.name, content: await fileToBase64(x) }))) };
      if (item) await api.put(`/hrm/contracts/${item.id}`, body); else await api.post(`/hrm/employees/${uid}/contracts`, body);
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const comps = types.data?.components || [];
  const o = meta.data?.options || {};
  const sumComp = comps.reduce((a, [k]) => a + (Number(f.components[k]) || 0), 0);
  return (
    <Modal wide title={item ? 'Sửa hợp đồng' : `Tạo hợp đồng${empName ? ` – ${empName}` : ''}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !uid || !f.type_id} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu hợp đồng'}</button></>}>
      {err && <div className="error">{err}</div>}
      <datalist id="dl-office">{(o.office || []).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-sched">{(o.work_schedule || []).map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="dl-spec">{(o.specialty || []).map((x) => <option key={x} value={x} />)}</datalist>
      <div className="form-grid">
        {!empId && !item && (
          <Field label="Nhân sự" required>
            <select value={uid} onChange={(e) => setUid(e.target.value)}>
              <option value="">— Chọn nhân sự —</option>
              {(emps.data || []).map((x) => <option key={x.id} value={x.id}>{x.full_name} · {x.employee_code}</option>)}
            </select>
          </Field>
        )}
        <Field label="Loại hợp đồng" required hint="Chọn loại sẽ tự tính ngày kết thúc theo thời hạn mặc định">
          <select value={f.type_id || ''} onChange={(e) => pickType(e.target.value)}>
            <option value="">— Chọn —</option>
            {(types.data?.items || []).filter((t) => t.is_active || String(t.id) === String(f.type_id)).map((t) => <option key={t.id} value={t.id}>{t.code} – {t.name}</option>)}
          </select>
        </Field>
        <Field label="Mã hợp đồng"><input value={f.contract_no || ''} onChange={set('contract_no')} placeholder="VD: AMC-283 / 41/2026/HĐLĐ" /></Field>
        <Field label="Ngày bắt đầu" required><input type="date" value={f.start_date || ''} onChange={set('start_date')} /></Field>
        <Field label="Ngày kết thúc" hint="Bỏ trống nếu không thời hạn"><input type="date" value={f.end_date || ''} onChange={set('end_date')} /></Field>
        <Field label="Ngày ký"><input type="date" value={f.sign_date || ''} onChange={set('sign_date')} /></Field>
        <Field label="Tình trạng xử lý">
          <select value={f.sign_status} onChange={set('sign_status')}>{Object.entries(SIGN).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Trạng thái hợp đồng" hint="HĐ hiệu lực mới sẽ tự chuyển HĐ cũ sang hết hạn">
          <select value={f.status} onChange={set('status')}>{Object.entries(K_ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Văn phòng"><input list="dl-office" value={f.office || ''} onChange={set('office')} placeholder="VD: Nhà máy Seraphin" /></Field>
        <Field label="Lịch làm việc"><input list="dl-sched" value={f.work_schedule || ''} onChange={set('work_schedule')} placeholder="VD: Khối vận hành (Ca HC)" /></Field>
        <Field label="Khu vực / chuyên môn"><input list="dl-spec" value={f.specialty || ''} onChange={set('specialty')} /></Field>
        <Field label="Vị trí công việc"><input value={f.position || ''} onChange={set('position')} /></Field>
      </div>
      <h3 style={{ margin: '14px 0 6px' }}>Thành phần lương</h3>
      <div className="form-grid">
        <Field label="Tổng lương" hint={sumComp ? `Tổng các khoản bên dưới: ${money(sumComp)}` : ''}><MoneyInput value={f.salary_total ?? ''} onChange={(v) => setF({ ...f, salary_total: v })} /></Field>
        <Field label="Lương cơ bản"><MoneyInput value={f.base_salary ?? ''} onChange={(v) => setF({ ...f, base_salary: v })} /></Field>
        {comps.map(([k, l]) => <Field key={k} label={l}><MoneyInput value={f.components[k] ?? ''} onChange={(v) => setC(k, v)} /></Field>)}
        <Field label="Công chuẩn" hint="VD: Ca, 26 ngày"><input value={f.components.standard_days || ''} onChange={(e) => setC('standard_days', e.target.value)} /></Field>
      </div>
      <Field label="Thông tin thêm"><textarea rows={2} value={f.extra_info || ''} onChange={set('extra_info')} /></Field>
      <Field label="File hợp đồng (bản scan PDF, ảnh, Word) – chọn được nhiều file">
        <FilePicker files={files} setFiles={setFiles} accept=".pdf,.docx,.xlsx,image/*" title={<><b>Kéo thả file hợp đồng vào đây</b> hoặc bấm để chọn</>} hint={item?.files?.length ? `Đang có ${item.files.length} file – file mới sẽ được thêm vào` : 'PDF bản ký, ảnh chụp, file Word…'} />
      </Field>
    </Modal>
  );
}

/* =================== Trang Hợp đồng =================== */
export default function Contracts() {
  const { user } = useAuth();
  const perm = (m, a) => user?.perms?.[m]?.[a];
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'list';
  const [f, setF] = useState({ q: '', type_id: '', status: '', sign_status: '', emp_status: '', from: '', to: '', sort: 'start_desc', current: '', expiring: '' });
  const [page, setPage] = useState(1);
  const [ipp, setIpp] = useState(30);
  const [side, setSide] = useState(() => window.innerWidth > 760);
  const [creating, setCreating] = useState(false);
  const types = useFetch(() => api.get('/hrm/contract-types'), []);
  const list = useFetch(() => (tab === 'list' ? api.get('/hrm/contracts' + qs({ ...f, page, ipp })) : Promise.resolve(null)), [tab, JSON.stringify(f), page, ipp]);
  const ov = useFetch(() => api.get('/hrm/contracts/overview'), []);
  const setFilter = (o) => { setF({ ...f, ...o }); setPage(1); };
  const reload = () => { list.reload(); ov.reload(); };
  return (
    <>
      <div className="page-head">
        <div><h1>Hợp đồng</h1></div>
        <div className="row">
          {perm('hrm_contract', 'export') && <button className="btn btn-ghost" onClick={() => download('/hrm/contracts/export' + qs(f), 'hop-dong.xlsx').catch((e) => toast(e.message, 'err'))}><I n="download" />Excel</button>}
          {perm('hrm_contract', 'create') && <Link className="btn btn-ghost" to="/hrm/contracts/batch"><I n="file" />Tạo HĐ hàng loạt</Link>}
          {perm('hrm_contract', 'create') && <button className="btn" onClick={() => setCreating(true)}>Tạo mới</button>}
        </div>
      </div>
      <div className="tabs">
        {[['list', 'Hợp đồng'], ['pending', `Chờ hợp đồng${ov.data ? ` (${ov.data.no_contract})` : ''}`], ['types', 'Phân loại hợp đồng']].map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k })}>{l}</button>
        ))}
      </div>
      {tab === 'list' && (
        <div className="m-stack" style={{ display: 'grid', gridTemplateColumns: side ? 'minmax(0,1fr) 300px' : '1fr', gap: 16 }}>
          <div className="card">
            <div className="filters">
              <input placeholder="Tìm kiếm theo tên, mã nhân sự, mã HĐ" value={f.q} onChange={(e) => setFilter({ q: e.target.value })} style={{ minWidth: 240 }} />
              <select value={f.type_id} onChange={(e) => setFilter({ type_id: e.target.value })}>
                <option value="">Tất cả hợp đồng</option>{(types.data?.items || []).map((t) => <option key={t.id} value={t.id}>{t.code} – {t.name}</option>)}
              </select>
              <span className="row" style={{ minWidth: 0, gap: 4 }}><span className="muted">Hiệu lực</span><input type="date" style={{ width: 150 }} value={f.from} onChange={(e) => setFilter({ from: e.target.value })} />→<input type="date" style={{ width: 150 }} value={f.to} onChange={(e) => setFilter({ to: e.target.value })} /></span>
              <select value={f.status} onChange={(e) => setFilter({ status: e.target.value })}><option value="">Mọi trạng thái HĐ</option>{Object.entries(K_ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={f.sign_status} onChange={(e) => setFilter({ sign_status: e.target.value })}><option value="">Mọi trạng thái ký</option>{Object.entries(SIGN).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={f.emp_status} onChange={(e) => setFilter({ emp_status: e.target.value })}><option value="">Mọi nhân sự</option><option value="active">Đang làm việc</option>{Object.entries(EMP_ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={f.sort} onChange={(e) => setFilter({ sort: e.target.value })}>
                <option value="start_desc">Sắp xếp: ngày bắt đầu mới nhất</option><option value="start_asc">Ngày bắt đầu cũ nhất</option><option value="end_asc">Sắp hết hạn trước</option><option value="name">Tên nhân sự</option><option value="created_desc">Mới tạo</option>
              </select>
              {(f.current || f.expiring) && <button className="btn btn-ghost btn-sm" onClick={() => setFilter({ current: '', expiring: '' })}><I n="x" />{f.current ? 'HĐ hiện tại' : `Sắp hết hạn ${f.expiring} ngày`}</button>}
              {!side && <button className="btn btn-ghost btn-sm" onClick={() => setSide(true)}>Tổng quan {ov.data ? <Badge color="red">{ov.data.no_contract}</Badge> : ''}</button>}
            </div>
            {list.loading && !list.data ? <Loading /> : !list.data?.items.length ? <Empty>Không có hợp đồng</Empty> : (
              <>
                <div className="table-wrap"><table className="emp-table">
                  <thead><tr><th>Nhân sự</th><th>Mã</th><th>Trạng thái</th><th>Mã hợp đồng</th><th>Phân loại hợp đồng</th><th>Ngày bắt đầu</th><th>Ngày kết thúc</th><th>Trạng thái ký</th><th className="num">Lương</th><th></th></tr></thead>
                  <tbody>{list.data.items.map((k) => (
                    <tr key={k.id} className="clickable" onClick={() => nav(`/hrm/contracts/${k.id}`)}>
                      <td><Person id={k.user_id} name={k.full_name} sub={k.department_name} /></td>
                      <td><span style={{ color: '#1e7b3a' }}>{k.employee_code}</span></td>
                      <td><StatusDot v={k.work_status} /></td>
                      <td>{k.contract_no}</td>
                      <td>{k.type_code || k.base_label}{k.status !== 'active' && <> <Badge color={K_ST[k.status][1]}>{K_ST[k.status][0]}</Badge></>}</td>
                      <td>{fmtDate(k.start_date)}</td>
                      <td className={k.status === 'active' && k.end_date && k.end_date < todayStr() ? 'overdue' : ''}>{k.end_date ? fmtDate(k.end_date) : '–'}</td>
                      <td><SignDot v={k.sign_status} /></td>
                      <td className="num">{money(k.salary_total || k.base_salary)}</td>
                      <td>{k.file_count > 0 && <span title={`${k.file_count} file`}><I n="clip" /></span>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <Pager page={page} ipp={ipp} total={list.data.total} onPage={setPage} onIpp={(n) => { setIpp(n); setPage(1); }} />
              </>
            )}
          </div>
          {side && (
            <div className="card" style={{ alignSelf: 'start' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Tổng quan</h2><button className="icon-btn" onClick={() => setSide(false)}><I n="x" /></button></div>
              {ov.data && [
                ['Hợp đồng hiện tại', `${ov.data.current} Hợp đồng`, () => setFilter({ current: '1', expiring: '' }), ''],
                ['Hợp đồng sắp hết hạn (30 ngày)', `${ov.data.expiring} Hợp đồng`, () => setFilter({ expiring: '30', current: '' }), ov.data.expiring ? 'amber' : ''],
                ['Không có hợp đồng', `${ov.data.no_contract} Nhân viên`, () => setSp({ tab: 'pending' }), ov.data.no_contract ? 'red' : ''],
                ['Chưa ký / chờ ký', `${ov.data.unsigned} Hợp đồng`, () => setFilter({ sign_status: 'pending' }), ''],
              ].map(([l, v, go, tone]) => (
                <button key={l} type="button" className="ov-card" onClick={go}>
                  <span><small className="muted">{l}</small><br /><b style={{ fontSize: 18, color: tone === 'red' ? 'var(--red)' : tone === 'amber' ? 'var(--amber)' : undefined }}>{v}</b></span><span>›</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {tab === 'pending' && <Pending onCreate={reload} />}
      {tab === 'types' && <Types types={types} />}
      {creating && <ContractModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); toast('Đã tạo hợp đồng'); reload(); }} />}
    </>
  );
}

function Pending({ onCreate }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const { data, loading, reload } = useFetch(() => api.get('/hrm/contracts/pending' + qs({ q })), [q]);
  const [mk, setMk] = useState(null);
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>Nhân sự đang làm việc nhưng <b>chưa có hợp đồng còn hiệu lực</b> (chưa ký hoặc hợp đồng cũ đã hết hạn).</p>
      <div className="filters"><input placeholder="Tìm nhân sự…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {loading && !data ? <Loading /> : !data.length ? <Empty>Tất cả nhân sự đều đã có hợp đồng</Empty> : (
        <div className="table-wrap"><table className="emp-table">
          <thead><tr><th>Nhân sự</th><th>Mã</th><th>Trạng thái</th><th>Chức danh</th><th>Ngày vào làm</th><th>HĐ gần nhất</th><th></th></tr></thead>
          <tbody>{data.map((e) => (
            <tr key={e.id}>
              <td><Person id={e.id} name={e.full_name} sub={e.department_name} /></td><td>{e.employee_code}</td><td><StatusDot v={e.work_status} /></td><td>{e.position}</td>
              <td>{fmtDate(e.hire_date)}</td><td>{e.last_end ? <span className="overdue">{e.last_type} hết hạn {fmtDate(e.last_end)}</span> : <span className="muted">Chưa có</span>}</td>
              <td><button className="btn btn-sm" onClick={() => setMk(e)}><I n="plus" />Tạo hợp đồng</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {mk && <ContractModal empId={mk.id} empName={mk.full_name} onClose={() => setMk(null)} onSaved={() => { setMk(null); toast('Đã tạo hợp đồng'); reload(); onCreate(); }} />}
    </div>
  );
}

function Types({ types }) {
  const toast = useToast();
  const [ed, setEd] = useState(null);
  const save = async () => {
    try {
      if (ed.id) await api.put(`/hrm/contract-types/${ed.id}`, ed); else await api.post('/hrm/contract-types', ed);
      setEd(null); types.reload(); toast('Đã lưu loại hợp đồng');
    } catch (e) { toast(e.message, 'err'); }
  };
  if (!types.data) return <Loading />;
  const BASE = types.data.base_types;
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm" onClick={() => setEd({ code: '', name: '', base_type: 'definite', default_months: 12, description: '', sort_order: 0, is_active: true })}><I n="plus" />Thêm loại hợp đồng</button></div>
      <table><thead><tr><th>Mã</th><th>Tên loại</th><th>Nhóm</th><th>Thời hạn mặc định</th><th className="num">Số HĐ</th><th>Trạng thái</th><th></th></tr></thead>
        <tbody>{types.data.items.map((t) => (
          <tr key={t.id}><td><b>{t.code}</b></td><td>{t.name}</td><td>{BASE[t.base_type]}</td><td>{t.default_months ? `${t.default_months} tháng` : 'Không thời hạn'}</td><td className="num">{t.contract_count}</td>
            <td>{t.is_active ? <Badge color="green">Đang dùng</Badge> : <Badge>Ngừng</Badge>}</td>
            <td className="row" style={{ minWidth: 0 }}><button className="link" onClick={() => setEd({ ...t, default_months: t.default_months ?? '' })}>Sửa</button>
              <button className="link" onClick={async () => { if (!confirm(`Xóa loại ${t.code}?`)) return; const r = await api.del(`/hrm/contract-types/${t.id}`); toast(r.message || 'Đã xóa'); types.reload(); }}>Xóa</button></td></tr>
        ))}</tbody></table>
      {ed && (
        <Modal title={ed.id ? 'Sửa loại hợp đồng' : 'Thêm loại hợp đồng'} onClose={() => setEd(null)} footer={<><button className="btn btn-ghost" onClick={() => setEd(null)}>Hủy</button><button className="btn" disabled={!ed.code || !ed.name} onClick={save}>Lưu</button></>}>
          <div className="form-grid">
            <Field label="Mã viết tắt" required><input value={ed.code} onChange={(e) => setEd({ ...ed, code: e.target.value })} placeholder="HĐLĐ" /></Field>
            <Field label="Tên loại" required><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></Field>
            <Field label="Nhóm"><select value={ed.base_type} onChange={(e) => setEd({ ...ed, base_type: e.target.value })}>{Object.entries(BASE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Thời hạn mặc định (tháng)" hint="Bỏ trống = không thời hạn"><input type="number" min={1} value={ed.default_months ?? ''} onChange={(e) => setEd({ ...ed, default_months: e.target.value })} /></Field>
            <Field label="Thứ tự"><input type="number" value={ed.sort_order} onChange={(e) => setEd({ ...ed, sort_order: e.target.value })} /></Field>
          </div>
          <Field label="Mô tả"><textarea rows={2} value={ed.description || ''} onChange={(e) => setEd({ ...ed, description: e.target.value })} /></Field>
          <label className="row"><input type="checkbox" checked={ed.is_active} onChange={(e) => setEd({ ...ed, is_active: e.target.checked })} /> Đang sử dụng</label>
        </Modal>
      )}
    </div>
  );
}

/* =================== Chi tiết hợp đồng =================== */
function FileViewer({ file }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { let u; blobUrl(`/hrm/contract-files/${file.id}`).then((x) => { u = x; setUrl(x); }); return () => u && URL.revokeObjectURL(u); }, [file.id]);
  if (!url) return <Loading />;
  if (/pdf/.test(file.mime)) return <iframe title={file.file_name} src={url} style={{ width: '100%', height: 760, border: '1px solid #e3e8ef', borderRadius: 6 }} />;
  if (/^image\//.test(file.mime)) return <img src={url} alt={file.file_name} style={{ maxWidth: '100%', border: '1px solid #e3e8ef', borderRadius: 6 }} />;
  return <div className="muted">Không xem trước được loại file này – bấm Tải xuống.</div>;
}
const KV = ({ icon, label, children }) => (
  <div style={{ display: 'flex', gap: 10, padding: '8px 0' }}>
    <span className="muted" style={{ width: 18, paddingTop: 2 }}><I n={icon} /></span>
    <div><small className="muted" style={{ textTransform: 'uppercase', fontSize: 11 }}>{label}</small><div>{children || '–'}</div></div>
  </div>
);

export function ContractDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: k, loading, error, reload } = useFetch(() => api.get(`/hrm/contracts/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  const [open, setOpen] = useState(null);
  if (loading && !k) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const c = k.components || {};
  const fileShown = open ?? k.files[0]?.id;
  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <div className="page-head">
        <div><div className="sub"><Link to="/hrm/contracts">← Hợp đồng</Link></div>
          <h1 className="row" style={{ gap: 10 }}><Avatar name={k.full_name} />{k.full_name}</h1>
          <div className="sub">{k.employee_code} · {k.position || k.user_position}</div></div>
        <div className="row">
          {k.permissions.edit && k.sign_status !== 'signed' && <button className="btn btn-green" onClick={async () => { await api.post(`/hrm/contracts/${k.id}/sign`, { sign_status: 'signed' }); toast('Đã đánh dấu đã ký'); reload(); }}><I n="check" />Đánh dấu đã ký</button>}
          {k.permissions.edit && <button className="btn btn-ghost" onClick={() => setEdit(true)}>Sửa</button>}
          {k.permissions.delete && <button className="btn btn-red" onClick={async () => { if (!confirm('Xóa hợp đồng này (kèm file đính kèm)?')) return; await api.del(`/hrm/contracts/${k.id}`); toast('Đã xóa'); nav('/hrm/contracts'); }}>Xóa</button>}
        </div>
      </div>
      <div className="card">
        <div className="grid m-stack" style={{ gridTemplateColumns: '1fr 1fr', gap: '0 24px' }}>
          <KV icon="flag" label="Loại hợp đồng">{k.type_code || k.base_label}{k.type_name ? <small className="muted"> – {k.type_name}</small> : ''}</KV>
          <KV icon="play" label="Tình trạng xử lý (bộ phận NS)"><span style={{ color: SIGN[k.sign_status][1] }}>{SIGN[k.sign_status][0]}</span> <Badge color={K_ST[k.status][1]}>{K_ST[k.status][0]}</Badge></KV>
          <KV icon="<>" label="Mã hợp đồng">{k.contract_no}</KV>
          <KV icon="calendar-clock" label="Thời gian">{fmtDate(k.start_date)} → {k.end_date ? fmtDate(k.end_date) : '…'}</KV>
          <KV icon="user" label="Tạo bởi">{k.created_by_name}</KV>
          <KV icon="calendar" label="Ngày tạo">{fmtDateTime(k.created_at)}</KV>
          <KV icon="home" label="Văn phòng">{k.office}</KV>
          <KV icon="pin" label="Khu vực / chuyên môn">{k.specialty}</KV>
          <KV icon="₫" label="Lương">{k.salary_total ? `${money(k.salary_total)} đ` : ''}</KV>
          <KV icon="₫" label="Lương cơ bản">{k.base_salary ? `${money(k.base_salary)} đ` : ''}</KV>
          <KV icon="calendar-days" label="Lịch làm việc">{k.work_schedule}</KV>
          <KV icon="pen" label="Vị trí công việc">{k.position}</KV>
          <KV icon="text" label="Thông tin thêm">{k.extra_info || 'Không có miêu tả'}</KV>
          <KV icon="calendar-check" label="Ngày ký">{fmtDate(k.sign_date)}</KV>
        </div>
        <hr />
        <div style={{ color: '#1e7b3a', fontWeight: 600, fontSize: 12, textTransform: 'uppercase', margin: '8px 0' }}>Thành phần lương</div>
        <div className="grid m-stack" style={{ gridTemplateColumns: '1fr 1fr', gap: '6px 24px' }}>
          <div><small className="muted">Tổng lương</small><div style={{ color: '#c0392b' }}>{money(k.salary_total) || '–'}</div></div>
          {k.components_def.map(([key, l]) => <div key={key}><small className="muted">{l}</small><div style={{ color: c[key] ? '#c0392b' : undefined }}>{c[key] ? money(c[key]) : '–'}</div></div>)}
          <div><small className="muted">Công chuẩn</small><div style={{ color: '#2f80ed' }}>{c.standard_days || '–'}</div></div>
        </div>
        {k.note && <><hr /><small className="muted">Ghi chú</small><div className="pre">{k.note}</div></>}
      </div>
      <div className="card">
        <h2>Đính kèm ({k.files.length})</h2>
        {!k.files.length && <Empty>Chưa có file hợp đồng – bấm Sửa để tải lên</Empty>}
        {k.files.map((x) => (
          <div key={x.id} className="check-row">
            <button className="link" style={{ flex: 1, textAlign: 'left' }} onClick={() => setOpen(x.id)}><b>{x.file_name}</b><br /><small className="muted">{(x.size / 1048576).toFixed(2)} MB · {fmtDateTime(x.created_at)}</small></button>
            <button className="btn btn-ghost btn-sm" onClick={() => download(`/hrm/contract-files/${x.id}?download=1`, x.file_name)}>Tải xuống</button>
            {k.permissions.edit && <button className="icon-btn" title="Xóa file" onClick={async () => { if (confirm(`Xóa file ${x.file_name}?`)) { await api.del(`/hrm/contract-files/${x.id}`); reload(); } }}><I n="x" /></button>}
          </div>
        ))}
        {fileShown && <div className="mt"><FileViewer key={fileShown} file={k.files.find((x) => x.id === fileShown)} /></div>}
      </div>
      {edit && <ContractModal item={k} empId={k.user_id} empName={k.full_name} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); toast('Đã lưu hợp đồng'); reload(); }} />}
    </div>
  );
}
