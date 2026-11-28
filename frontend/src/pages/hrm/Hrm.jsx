import { useState, Fragment } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs, download, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, Stat, useToast, OrgFilter, MoneyInput, fileToBase64, UserMultiSelect } from '../../components/ui';
import { fmtDate, fmtDateTime, money, todayStr, ROLES } from '../../constants';
import { ContractModal, StatusDot, Person, Pager } from './Contracts';
import { PROFILE_SECTIONS, ProfileSection } from './HrModules';
import { EmployeePayslips } from './HrExtra';
import { FilePicker } from '../payables/PayableModals';
import { BatchScan, scanPerson } from './HrScan';
import { ImportAttendance } from './Payroll';
import I from '../../components/Icon';

export const WORK_STATUS = { probation: ['Thử việc', 'amber'], working: ['Đang làm việc', 'green'], maternity: ['Nghỉ thai sản', 'blue'], suspended: ['Tạm nghỉ', 'gray'], resigned: ['Đã nghỉ việc', 'red'] };
const EMP_TYPE = { fulltime: 'Toàn thời gian', parttime: 'Bán thời gian', probation: 'Thử việc', intern: 'Thực tập', seasonal: 'Thời vụ', collaborator: 'Cộng tác viên' };
const CONTRACT = { probation: 'Thử việc', definite: 'Xác định thời hạn', indefinite: 'Không xác định thời hạn', seasonal: 'Thời vụ', service: 'Dịch vụ / khoán việc', intern: 'Thực tập' };
const LEAVE = { annual: 'Nghỉ phép năm', sick: 'Nghỉ ốm', unpaid: 'Nghỉ không lương', maternity: 'Nghỉ thai sản', wedding: 'Nghỉ cưới', funeral: 'Nghỉ tang', business: 'Đi công tác', remote: 'Làm việc từ xa', other: 'Khác' };
const LEAVE_ST = { pending: ['Chờ duyệt', 'amber'], approved: ['Đã duyệt', 'green'], rejected: ['Từ chối', 'red'], cancelled: ['Đã hủy', 'gray'] };
const GENDER = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const SB = ({ v, map }) => (map[v] ? <Badge color={map[v][1]}>{map[v][0]}</Badge> : null);
const SCOPE = { own: 'Của bản thân', department: 'Phòng ban', company: 'Công ty', group: 'Toàn tập đoàn' };
const years = (d) => (d ? ((Date.now() - new Date(d)) / 31557600000).toFixed(1) : '');

export const usePerm = () => {
  const { user } = useAuth();
  return (m, a) => user?.perms?.[m]?.[a] || null;
};

/* =================== Dashboard nhân sự =================== */
const Bars = ({ items, label = 'label' }) => {
  const max = Math.max(1, ...items.map((x) => Number(x.n)));
  return items.map((x, i) => (
    <div key={i} className="check-row" style={{ border: 0, padding: '3px 0' }}>
      <span style={{ width: 170, fontSize: 13 }} className="ellipsis" title={x[label]}>{x[label]}{x.company_code ? <small className="muted"> · {x.company_code}</small> : ''}</span>
      <span style={{ flex: 1, background: 'var(--gray-bg)', borderRadius: 4, height: 16 }}><span style={{ display: 'block', height: 16, width: `${(x.n / max) * 100}%`, background: 'var(--primary)', borderRadius: 4 }} /></span>
      <b style={{ width: 36, textAlign: 'right' }}>{x.n}</b>
    </div>
  ));
};
export default function HrmDashboard() {
  const { data, loading, error } = useFetch(() => api.get('/hrm/dashboard'), []);
  if (error) return <div className="error">{error}</div>;
  if (loading) return <Loading />;
  const t = data.totals;
  return (
    <>
      <div className="page-head"><div><h1>Tổng quan nhân sự</h1><div className="sub">Biến động nhân sự, sinh nhật, hợp đồng sắp hết hạn</div></div>
        <Link className="btn" to="/hrm/employees">Danh sách nhân sự</Link></div>
      <div className="stats">
        <Stat label="Đang làm việc" value={t.active} />
        <Stat label="Thử việc" value={t.probation} />
        <Stat label="Vào làm tháng này" value={t.new_month} />
        <Stat label="Nghỉ việc tháng này" value={t.resigned_month} tone={t.resigned_month ? 'red' : ''} sub={`12 tháng: ${t.resigned_year}`} />
        <Stat label="Tuổi TB / thâm niên TB" value={`${t.avg_age ?? '—'} / ${t.avg_seniority ?? '—'}`} sub="năm" />
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
        <div className="card"><h2>Theo công ty</h2><Bars items={data.by_company} /></div>
        <div className="card"><h2>Theo phòng ban (top 15)</h2><Bars items={data.by_department} /></div>
        <div className="card"><h2>Loại hình & giới tính</h2><Bars items={data.by_type} /><hr /><Bars items={data.by_gender} /></div>
        <div className="card"><h2><I n="cake" />Sinh nhật tháng này ({data.birthdays.length})</h2>
          {!data.birthdays.length ? <Empty /> : data.birthdays.map((x) => <div key={x.id} className="check-row"><Link to={`/hrm/employees/${x.id}`} style={{ flex: 1 }}>{x.full_name}</Link><small className="muted">{x.department_name}</small><b>{fmtDate(x.birth_date).slice(0, 5)}</b></div>)}</div>
        <div className="card"><h2><I n="file" />Hợp đồng hết hạn trong 45 ngày ({data.contracts_expiring.length})</h2>
          {!data.contracts_expiring.length ? <Empty /> : data.contracts_expiring.map((x) => <div key={x.id + x.end_date} className="check-row"><Link to={`/hrm/employees/${x.id}`} style={{ flex: 1 }}>{x.full_name}</Link><small>{CONTRACT[x.contract_type]}</small><b className="overdue">{fmtDate(x.end_date)}</b></div>)}</div>
        <div className="card"><h2><I n="hourglass" />Sắp hết thử việc ({data.probation_ending.length})</h2>
          {!data.probation_ending.length ? <Empty /> : data.probation_ending.map((x) => <div key={x.id} className="check-row"><Link to={`/hrm/employees/${x.id}`} style={{ flex: 1 }}>{x.full_name}</Link><b>{fmtDate(x.probation_end)}</b></div>)}</div>
        <div className="card"><h2><I n="leave" />Nghỉ hôm nay ({data.on_leave_today.length})</h2>
          {!data.on_leave_today.length ? <Empty /> : data.on_leave_today.map((x, i) => <div key={i} className="check-row"><span style={{ flex: 1 }}>{x.full_name}</span><small>{x.type_label} đến {fmtDate(x.to_date)}</small></div>)}</div>
        <div className="card"><h2>Tuyển mới 12 tháng</h2><Bars items={data.joins.map((x) => ({ label: x.month.split('-').reverse().join('/'), n: x.n }))} /></div>
      </div>
    </>
  );
}

/* =================== Form hồ sơ =================== */
const P_FIELDS = [
  ['Thông tin cá nhân', [['id_number', 'Số CCCD (= mã nhân viên)', 'cccd'], ['gender', 'Giới tính', 'gender'], ['birth_date', 'Ngày sinh', 'date'], ['birth_place', 'Nơi sinh'], ['id_issue_date', 'Ngày cấp', 'date'],
    ['id_issue_place', 'Nơi cấp'], ['id_expiry_date', 'Ngày hết hạn CCCD', 'date'], ['marital_status', 'Tình trạng hôn nhân', ['', 'Độc thân', 'Đã kết hôn', 'Đã ly hôn', 'Khác']], ['personal_email', 'Email cá nhân'],
    ['nationality', 'Quốc tịch'], ['ethnicity', 'Dân tộc'], ['religion', 'Tôn giáo'], ['hometown', 'Quê quán'], ['nickname', 'Biệt danh'], ['other_phone', 'Số điện thoại khác'], ['work_phone', 'Điện thoại công việc'],
    ['permanent_address', 'Địa chỉ thường trú', 'wide'], ['current_address', 'Địa chỉ tạm trú / chỗ ở hiện tại', 'wide']]],
  ['Công việc', [['hire_date', 'Ngày bắt đầu', 'date'], ['probation_end', 'Hết thử việc', 'date'], ['official_date', 'Ngày chính thức', 'date'],
    ['office', 'Văn phòng', 'dl:office'], ['work_schedule', 'Lịch làm việc', 'dl:work_schedule'], ['salary_policy', 'Chính sách lương', 'dl:salary_policy'], ['specialty', 'Khu vực / chuyên môn', 'dl:specialty'], ['employment_type', 'Loại hình', EMP_TYPE], ['employee_type', 'Phân loại nhân sự', 'dl:employee_type'], ['timesheet_code', 'Mã chấm công'], ['work_status', 'Trạng thái', Object.fromEntries(Object.entries(WORK_STATUS).map(([k, v]) => [k, v[0]]))],
    ['profile_kind', 'Loại hồ sơ', ['', 'Chính thức', 'Đang thử việc', 'Học việc', 'Nghỉ việc', 'Hết hạn hợp đồng', 'Nghỉ thai sản', 'Nhân viên ngoài']],
    ['probation_start', 'Bắt đầu thử việc', 'date'], ['probation_period', 'Thời gian thử việc'], ['apprentice_start', 'Bắt đầu học việc', 'date'], ['apprentice_period', 'Thời gian học việc'], ['apprentice_end', 'Kết thúc học việc', 'date'],
    ['old_employee_code', 'Mã NV cũ (Fastwork)'], ['branch', 'Chi nhánh / Bộ phận'], ['unit_tree', 'Cây đơn vị'], ['concurrent_positions', 'Kiêm nhiệm vị trí'], ['annual_leave_days', 'Số ngày phép năm'],
    ['job_level', 'Cấp bậc'], ['work_location', 'Địa bàn làm việc'], ['direct_manager_id', 'Quản lý trực tiếp', 'user'], ['resign_date', 'Ngày nghỉ việc', 'date'], ['resign_reason', 'Lý do nghỉ', 'wide']]],
  ['Học vấn', [['education_level', 'Trình độ đào tạo'], ['major', 'Chuyên ngành'], ['school', 'Trường'], ['training_certificates', 'Chứng chỉ bồi dưỡng', 'wide'], ['political_theory', 'Lý luận chính trị']]],
  ['Thuế và bảo hiểm', [['personal_tax_code', 'Mã số thuế'], ['dependents', 'Số người phụ thuộc (giảm trừ)'], ['social_insurance_no', 'Số sổ BHXH'], ['insurance_place', 'Nơi đăng ký BHXH'],
    ['salary_zone', 'Vùng lương', ['', 'Vùng I', 'Vùng II', 'Vùng III', 'Vùng IV']], ['health_insurance_no', 'Số thẻ BHYT']]],
  ['Tài khoản ngân hàng', [['bank_account', 'Số tài khoản'], ['bank_holder', 'Tên chủ tài khoản'], ['bank_name', 'Tên ngân hàng'], ['bank_branch', 'Chi nhánh'],
    ['pay_via_bank', 'Trả lương qua ngân hàng', { '': '', true: 'Có', false: 'Không' }], ['bank_salary', 'Lương trả qua ngân hàng', 'money']]],
  ['Khác', [['synology_account', 'Tài khoản Synology'], ['has_extra_info', 'Có bổ sung thông tin'], ['documents_note', 'Hồ sơ đã nộp', 'wide']]],
  ['Liên hệ khẩn cấp', [['emergency_name', 'Họ tên'], ['emergency_relation', 'Quan hệ'], ['emergency_phone', 'Điện thoại']]],
];
/** Các mục + trường hồ sơ theo cấu hình (ẩn trường có sẵn, thêm trường tùy chỉnh) */
export function profileSections(cfg) {
  const hidden = new Set(cfg?.hidden || []);
  const out = P_FIELDS.map(([t, fs]) => [t, fs.filter(([k]) => !hidden.has(k))]);
  for (const c of cfg?.custom || []) {
    const def = [`custom.${c.key}`, c.label, c.type === 'select' ? ['', ...c.options] : c.type === 'textarea' ? 'wide' : c.type === 'date' ? 'date' : c.type];
    const sec = out.find(([t]) => t === (c.section || 'Khác'));
    if (sec) sec[1].push(def); else out.push([c.section || 'Khác', [def]]);
  }
  return out.filter(([, fs]) => fs.length);
}
const getPV = (prof, k) => (k.startsWith('custom.') ? prof?.custom?.[k.slice(7)] : prof?.[k]);
export const useFieldConfig = () => useFetch(() => api.get('/hrm/field-config').catch(() => ({ hidden: [], custom: [] })), []);

const SELF_EDIT = ['current_address', 'personal_email', 'marital_status', 'bank_account', 'bank_name', 'emergency_name', 'emergency_phone', 'emergency_relation'];

function ProfileInput({ def, value, onChange, users, disabled }) {
  const [k, , t] = def;
  const v = value ?? '';
  if (t === 'date') return <input type="date" disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)} />;
  if (t === 'gender') return <select disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)}><option value="">—</option>{Object.entries(GENDER).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>;
  if (t === 'user') return <select disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)}><option value="">—</option>{(users || []).map((u) => <option key={u.id} value={u.id}>{u.full_name} – {u.department_name || ''}</option>)}</select>;
  if (Array.isArray(t)) return <select disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)}>{t.map((o) => <option key={o} value={o}>{o || '—'}</option>)}</select>;
  if (t && typeof t === 'object') return <select disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)}>{Object.entries(t).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>;
  if (typeof t === 'string' && t.startsWith('dl:')) return <input list={`dl-${t.slice(3)}`} disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)} />;
  if (t === 'cccd') return <input disabled={disabled} inputMode="numeric" value={v} onChange={(e) => onChange(k, e.target.value.replace(/\D/g, '').slice(0, 12))} />;
  if (t === 'money') return <MoneyInput disabled={disabled} value={v} onChange={(x) => onChange(k, x)} />;
  if (t === 'wide') return <textarea rows={2} disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)} />;
  return <input disabled={disabled} value={v} onChange={(e) => onChange(k, e.target.value)} />;
}

function EmployeeModal({ emp, onClose, onSaved }) {
  const { user } = useAuth();
  const perm = usePerm();
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const roles = useFetch(() => (user.role === 'admin' ? api.get('/hrm/roles') : Promise.resolve({ items: [] })), []);
  const meta = useFetch(() => api.get('/hrm/meta'), []);
  const full = !emp || emp.permissions.edit_full;
  const [f, setF] = useState(() => {
    const p = {};
    P_FIELDS.forEach(([, fs]) => fs.forEach(([k]) => { p[k] = emp?.[k] ?? ''; }));
    p.custom = { ...(emp?.custom || {}) };
    if (!emp) { p.employment_type = 'fulltime'; p.work_status = 'working'; p.hire_date = todayStr(); }
    return {
      employee_code: emp?.employee_code || '', full_name: emp?.full_name || '', email: emp?.email || '', phone: emp?.phone || '', position: emp?.position || '',
      company_id: emp?.company_id || (user.role !== 'admin' && user.role !== 'group_director' ? user.company_id : ''), department_id: emp?.department_id || '',
      role: emp?.role || 'employee', create_account: !!perm('account', 'create'), username: '', password: '', role_ids: [], profile: p,
    };
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const setP = (k, v) => setF((s) => (k.startsWith('custom.') ? { ...s, profile: { ...s.profile, custom: { ...s.profile.custom, [k.slice(7)]: v } } } : { ...s, profile: { ...s.profile, [k]: v } }));
  const fcfg = useFieldConfig();
  const depts = (orgs.data?.[1] || []).filter((d) => !f.company_id || String(d.company_id) === String(f.company_id));
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...f, company_id: f.company_id || null, department_id: f.department_id || null };
      if (!f.create_account || emp) { delete body.username; delete body.password; }
      if (emp) delete body.role_ids;
      const r = emp ? await api.put(`/hrm/employees/${emp.id}`, body) : await api.post('/hrm/employees', body);
      onSaved(r.id || emp.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const scanRef = useState(() => ({ current: null }))[0];
  const doScan = async (files) => {
    if (!files.length) return;
    setScanning(true); setScanMsg(''); setErr('');
    try {
      const d = await scanPerson([...files]);
      const filled = [];
      setF((s) => {
        const n = { ...s, profile: { ...s.profile } };
        const put = (k, v, label) => { if (v && !n[k]) { n[k] = v; filled.push(label); } };
        put('full_name', d.full_name, 'Họ tên'); put('phone', d.phone, 'Điện thoại'); put('position', d.position, 'Chức danh');
        if (d.company_id && !emp) { n.company_id = d.company_id; filled.push('Công ty'); }
        if (d.department_id && !emp) { n.department_id = d.department_id; filled.push('Phòng ban'); }
        Object.entries(d.profile).forEach(([k, v]) => { if (v && !n.profile[k]) { n.profile[k] = v; filled.push(k); } });
        return n;
      });
      setScanMsg(`Đã tự điền ${Object.keys(d.profile).length + [d.full_name, d.phone, d.position].filter(Boolean).length} trường`
        + (d.company_id ? ` · công ty: ${d.company_name}` : d.company_name ? ` · hồ sơ ghi công ty "${d.company_name}" (chưa có trong danh sách — dùng "Scan nhiều hồ sơ" để tự tạo)` : '')
        + (d.duplicate ? ` · CCCD trùng với ${d.duplicate.full_name}` : '') + '. Anh kiểm tra lại trước khi lưu.');
    } catch (e) { setErr(e.message); } finally { setScanning(false); }
  };
  const genUser = () => {
    const n = f.full_name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim().split(/\s+/);
    if (n.length) setF((s) => ({ ...s, username: `${n[n.length - 1]}.${n.slice(0, -1).map((w) => w[0]).join('')}`.replace(/[^a-z0-9.]/g, '') }));
  };
  return (
    <Modal wide title={emp ? `Sửa hồ sơ: ${emp.full_name}` : 'Thêm nhân sự'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      {['office', 'work_schedule', 'salary_policy', 'specialty', 'employee_type'].map((k) => <datalist key={k} id={`dl-${k}`}>{(meta.data?.options?.[k] || []).map((x) => <option key={x} value={x} />)}</datalist>)}
      {full && (
        <div className="row" style={{ background: 'var(--primary-50)', padding: '8px 12px', borderRadius: 8, marginBottom: 10 }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); doScan(e.dataTransfer.files); }}>
          <span style={{ flex: 1 }}><I n="scan" />Có hồ sơ giấy / ảnh CCCD? Kéo thả vào đây hoặc bấm để <b>scan & tự điền</b> các trường.</span>
          <button className="btn btn-sm" disabled={scanning} onClick={() => scanRef.current?.click()}>{scanning ? 'Đang đọc…' : 'Scan hồ sơ'}</button>
          <input ref={(el) => { scanRef.current = el; }} type="file" multiple hidden accept=".jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.pdf,.docx" onChange={(e) => { doScan(e.target.files); e.target.value = ''; }} />
        </div>
      )}
      {scanMsg && <div className="info">{scanMsg}</div>}
      {!full && <div className="info">Anh/chị chỉ tự sửa được thông tin liên hệ, chỗ ở, tài khoản ngân hàng, liên hệ khẩn cấp. Thông tin khác do phòng Nhân sự cập nhật.</div>}
      <div className="form-grid">
        <Field label="Mã nhân viên (= số CCCD)" required hint={f.profile.old_employee_code ? `Mã cũ: ${f.profile.old_employee_code}` : 'Nhập số CCCD 12 số, tự dùng làm mã nhân viên'}>
          <input disabled={!full} inputMode="numeric" value={f.profile.id_number} placeholder="0xxxxxxxxxxx" onChange={(e) => setP('id_number', e.target.value.replace(/\D/g, '').slice(0, 12))} /></Field>
        <Field label="Họ và tên" required><input disabled={!full} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} onBlur={() => !emp && !f.username && genUser()} /></Field>
        <Field label="Điện thoại"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email công việc"><input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        {full && <>
          <Field label="Công ty" required>
            <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })}>
              <option value="">— Chọn —</option>{(orgs.data?.[0] || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Phòng ban">
            <select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}>
              <option value="">— Chọn —</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Chức danh"><input value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })} /></Field>
        </>}
      </div>
      {!emp && (
        <div className="section-box">
          <label className="row"><input type="checkbox" checked={f.create_account} disabled={!perm('account', 'create')} onChange={(e) => setF({ ...f, create_account: e.target.checked })} /> <b>Tạo tài khoản đăng nhập</b></label>
          {f.create_account && (
            <div className="form-grid">
              <Field label="Vai trò (phạm vi dữ liệu)">
                <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
                  {Object.entries(ROLES).filter(([k]) => user.role === 'admin' || !['admin', 'group_director'].includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Tên đăng nhập" required><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
              <Field label="Mật khẩu" required hint="Tối thiểu 6 ký tự"><input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
              {user.role === 'admin' && <Field label="Nhóm quyền bổ sung"><UserMultiSelect users={(roles.data?.items || []).map((r) => ({ id: r.id, full_name: r.name }))} value={f.role_ids} onChange={(v) => setF({ ...f, role_ids: v })} placeholder="Không" /></Field>}
            </div>
          )}
        </div>
      )}
      {profileSections(fcfg.data).map(([title, fs]) => (
        <div key={title}>
          <h3 style={{ margin: '14px 0 6px' }}>{title}</h3>
          <div className="form-grid">
            {fs.filter((d) => d[0] !== 'id_number').map((d) => (
              <div key={d[0]} style={d[2] === 'wide' ? { gridColumn: '1 / -1' } : null}>
                <Field label={d[1]}><ProfileInput def={d} value={getPV(f.profile, d[0])} onChange={setP} users={dir.data} disabled={!full && !SELF_EDIT.includes(d[0])} /></Field>
              </div>
            ))}
          </div>
        </div>
      ))}
      <Field label="Ghi chú"><textarea rows={2} disabled={!full} value={f.profile.note || ''} onChange={(e) => setP('note', e.target.value)} /></Field>
    </Modal>
  );
}

/* =================== Danh sách nhân sự (các view kiểu Base) =================== */
const G = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const d = (v) => fmtDate(v) || '–';
const COLS = {
  code: ['Mã', (e) => <span style={{ color: '#1e7b3a' }}>{e.employee_code}</span>],
  account: ['Tài khoản', (e) => (e.is_active && !e.username.startsWith('nv_') ? `@${e.username}` : <small className="muted">chưa có</small>)],
  status: ['Trạng thái', (e) => <StatusDot v={e.work_status} />],
  position: ['Chức danh', (e) => e.position],
  schedule: ['Lịch làm việc', (e) => e.work_schedule],
  policy: ['Chính sách lương', (e) => e.salary_policy],
  start: ['Ngày bắt đầu', (e) => d(e.hire_date)],
  official: ['Ngày chính thức', (e) => d(e.official_date)],
  office: ['Văn phòng', (e) => e.office],
  salary: ['Lương', (e) => money(e.salary_total), 'num'],
  base: ['Lương cơ bản', (e) => money(e.base_salary), 'num'],
  ins: ['Lương đóng BH', (e) => money(e.insurance_salary), 'num'],
  allow: ['Phụ cấp', (e) => money(e.allowance), 'num'],
  ctype: ['Hợp đồng', (e) => (e.contract_code || e.contract_type ? <>{e.contract_code || e.contract_type}{e.contract_end && <><br /><small className={e.contract_end < todayStr() ? 'overdue' : 'muted'}>đến {fmtDate(e.contract_end)}</small></>}</> : <small className="overdue">Chưa có HĐ</small>)],
  cno: ['Mã hợp đồng', (e) => e.contract_no],
  idno: ['Số CCCD', (e) => e.id_number], iddate: ['Ngày cấp', (e) => d(e.id_issue_date)], idplace: ['Nơi cấp', (e) => e.id_issue_place],
  tax: ['MST cá nhân', (e) => e.personal_tax_code], bhxh: ['Số BHXH', (e) => e.social_insurance_no], bhyt: ['Số BHYT', (e) => e.health_insurance_no],
  bank: ['Tài khoản ngân hàng', (e) => (e.bank_account ? `${e.bank_account} – ${e.bank_name || ''}` : '')],
  emptype: ['Loại hình', (e) => EMP_TYPE[e.employment_type]], location: ['Nơi làm việc', (e) => e.work_location], spec: ['Khu vực / chuyên môn', (e) => e.specialty],
  company: ['Công ty', (e) => e.company_name], dept: ['Phòng ban', (e) => e.department_name], manager: ['Quản lý trực tiếp', (e) => e.direct_manager_name],
  level: ['Cấp bậc', (e) => e.job_level], role: ['Vai trò hệ thống', (e) => e.role_label],
  phone: ['Điện thoại', (e) => e.phone], email: ['Email công việc', (e) => e.email], pemail: ['Email cá nhân', (e) => e.personal_email],
  birth: ['Ngày sinh', (e) => d(e.birth_date)], gender: ['Giới tính', (e) => G[e.gender]], addr: ['Chỗ ở hiện tại', (e) => e.current_address],
  emerg: ['Liên hệ khẩn cấp', (e) => (e.emergency_name ? `${e.emergency_name} ${e.emergency_phone || ''}` : '')], edu: ['Trình độ', (e) => [e.education_level, e.major].filter(Boolean).join(' – ')],
  seniority: ['Thâm niên', (e) => (e.hire_date ? `${years(e.hire_date)} năm` : '')],
};
const VIEWS = [
  ['overview', 'Tổng quan', ['code', 'account', 'status', 'position', 'schedule', 'policy', 'start', 'official', 'office']],
  ['salary', 'Lương & đề nghị', ['code', 'status', 'position', 'ctype', 'cno', 'salary', 'base', 'ins', 'allow', 'policy', 'bank']],
  ['legal', 'Thuế & pháp lý', ['code', 'status', 'idno', 'iddate', 'idplace', 'tax', 'bhxh', 'bhyt', 'ctype']],
  ['time', 'Chấm công & lịch làm việc', ['code', 'status', 'schedule', 'office', 'location', 'emptype', 'start', 'official', 'seniority']],
  ['team', 'Đội nhóm & quản lý', ['code', 'status', 'company', 'dept', 'position', 'level', 'manager', 'role', 'spec']],
  ['contact', 'Hồ sơ & liên hệ', ['code', 'phone', 'email', 'pemail', 'birth', 'gender', 'addr', 'emerg', 'edu']],
];

/* ---------- Cấu hình trường hồ sơ ---------- */
const CF_TYPES = { text: 'Chữ (1 dòng)', textarea: 'Đoạn văn', number: 'Số', date: 'Ngày', select: 'Chọn từ danh sách' };
function FieldConfigModal({ onClose }) {
  const toast = useToast();
  const { data } = useFieldConfig();
  const [cfg, setCfg] = useState(null);
  if (data && !cfg) setCfg({ hidden: data.hidden, custom: data.custom.map((c) => ({ ...c, options: (c.options || []).join(', ') })) });
  const toggle = (k) => setCfg({ ...cfg, hidden: cfg.hidden.includes(k) ? cfg.hidden.filter((x) => x !== k) : [...cfg.hidden, k] });
  const setC = (i, patch) => setCfg({ ...cfg, custom: cfg.custom.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  const save = async () => {
    try {
      await api.put('/hrm/field-config', { hidden: cfg.hidden, custom: cfg.custom.filter((c) => c.label.trim()).map((c) => ({ ...c, key: c.key || slug(c.label), options: c.type === 'select' ? String(c.options).split(',').map((x) => x.trim()).filter(Boolean) : [] })) });
      toast('Đã lưu cấu hình trường'); onClose(true);
    } catch (e) { toast(e.message, 'err'); }
  };
  const sections = P_FIELDS.map(([t]) => t);
  return (
    <Modal wide title="Trường dữ liệu hồ sơ nhân sự" onClose={() => onClose(false)}
      footer={<><button className="btn btn-ghost" onClick={() => onClose(false)}>Hủy</button><button className="btn" disabled={!cfg} onClick={save}>Lưu</button></>}>
      {!cfg ? <Loading /> : <>
        <div className="muted" style={{ marginBottom: 8 }}>Bỏ tích để <b>ẩn</b> trường (ẩn khỏi form, hồ sơ, file nhập / xuất Excel — dữ liệu cũ vẫn giữ, tích lại là hiện). Số CCCD và Họ tên luôn hiện.</div>
        {P_FIELDS.map(([title, fs]) => (
          <div key={title} style={{ marginBottom: 10 }}>
            <b>{title}</b>
            <div className="row" style={{ flexWrap: 'wrap', gap: '4px 16px', marginTop: 4 }}>
              {fs.map(([k, l]) => <label key={k} className="row" style={{ minWidth: 0 }}><input type="checkbox" disabled={k === 'id_number'} checked={!cfg.hidden.includes(k)} onChange={() => toggle(k)} />{l}</label>)}
            </div>
          </div>
        ))}
        <h3 style={{ marginTop: 14 }}>Trường thêm mới</h3>
        {cfg.custom.map((c, i) => (
          <div key={i} className="row" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
            <input style={{ maxWidth: 220 }} placeholder="Tên trường, vd: Size áo" value={c.label} onChange={(e) => setC(i, { label: e.target.value })} />
            <select style={{ maxWidth: 170 }} value={c.type} onChange={(e) => setC(i, { type: e.target.value })}>{Object.entries(CF_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <select style={{ maxWidth: 190 }} value={c.section} onChange={(e) => setC(i, { section: e.target.value })}>{[...new Set([...sections, 'Khác'])].map((x) => <option key={x}>{x}</option>)}</select>
            {c.type === 'select' && <input style={{ maxWidth: 260 }} placeholder="Các lựa chọn, cách nhau dấu phẩy" value={c.options} onChange={(e) => setC(i, { options: e.target.value })} />}
            <button className="icon-btn" title="Xóa trường" onClick={() => confirm(`Xóa trường "${c.label}"? Dữ liệu đã nhập của trường này sẽ không hiển thị nữa.`) && setCfg({ ...cfg, custom: cfg.custom.filter((_, j) => j !== i) })}><I n="x" /></button>
          </div>
        ))}
        <button className="btn btn-ghost btn-sm" onClick={() => setCfg({ ...cfg, custom: [...cfg.custom, { key: '', label: '', type: 'text', section: 'Khác', options: '' }] })}><I n="plus" />Thêm trường</button>
        <div className="muted" style={{ marginTop: 6 }}>Trường thêm mới cũng có trong file mẫu / xuất Excel; khi nhập Excel, cột trùng tên trường sẽ tự được nhận.</div>
      </>}
    </Modal>
  );
}

/* ---------- Xóa hàng loạt ---------- */
function BulkDelete({ req, onClose, onDone }) {
  const toast = useToast();
  const [scope, setScope] = useState(req.scope);
  const [txt, setTxt] = useState('');
  const [busy, setBusy] = useState(false);
  const body = { scope, ids: req.ids || [] };
  const { data } = useFetch(() => api.post('/hrm/employees/bulk-delete', { ...body, dry_run: true }), [scope]);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post('/hrm/employees/bulk-delete', { ...body, confirm: txt }); toast(`Đã xóa ${r.deleted} nhân sự`); onDone(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Xóa nhân sự" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn btn-red" disabled={busy || txt !== 'XOA' || !data?.count} onClick={go}>{busy ? 'Đang xóa…' : `Xóa vĩnh viễn ${data?.count ?? ''} nhân sự`}</button></>}>
      {req.scope !== 'selected' && (
        <Field label="Xóa những ai">
          <label className="row"><input type="radio" checked={scope === 'not_synced'} onChange={() => setScope('not_synced')} /> Nhân sự <b>không</b> nhập từ Fastwork</label>
          <label className="row"><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Toàn bộ nhân sự</label>
        </Field>
      )}
      {!data ? <Loading /> : <>
        <p>Sẽ xóa <b>{data.count}</b> nhân sự{data.sample.length ? `: ${data.sample.join(', ')}${data.count > data.sample.length ? '…' : ''}` : ''}.</p>
        <div className="error">Xóa vĩnh viễn, không khôi phục được. Báo cáo, công việc, bình luận của những người này cũng bị xóa theo. Tài khoản quản trị và tài khoản của anh không bị xóa.</div>
      </>}
      <Field label='Gõ "XOA" để xác nhận'><input value={txt} onChange={(e) => setTxt(e.target.value.toUpperCase())} placeholder="XOA" /></Field>
    </Modal>
  );
}

/* ---------- Nhập nhân sự từ Fastwork / Excel ---------- */
function ImportEmployees({ companies, onClose, onDone }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [o, setO] = useState({ default_company_id: '', create_departments: true, overwrite_empty: false, create_accounts: false, default_password: '' });
  const [pv, setPv] = useState(null);
  const [orgMap, setOrgMap] = useState({});
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [bulkCo, setBulkCo] = useState('');
  const fcfg = useFieldConfig();
  const hideOld = (fcfg.data?.hidden || []).includes('old_employee_code');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (mode) => {
    setErr(''); setBusy(true);
    try {
      const body = { ...o, default_company_id: o.default_company_id ? Number(o.default_company_id) : null, data: await fileToBase64(files[0]), mode, org_map: orgMap };
      const r = await api.post('/hrm/employees/import', body);
      if (mode === 'preview') setPv(r);
      else {
        const msg = `Đã nhập: thêm ${r.done.created}, cập nhật ${r.done.updated}${r.done.companies ? `, tạo ${r.done.companies} công ty` : ''}${r.done.departments ? `, tạo ${r.done.departments} phòng ban` : ''}`;
        if (r.done.errors?.length) { toast(`${msg} · ${r.done.errors.length} người lỗi (xem danh sách)`, 'err'); setPv({ ...r, errors: r.done.errors.map((x) => `Lỗi khi ghi: ${x}`), create: 0, update: 0, committed: true }); }
        else { toast(msg); onDone(); }
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Nhập dữ liệu nhân sự (Fastwork HRM / Excel)" onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={() => download('/hrm/employees/fastwork-template', 'mau-nhap-nhan-su.xlsx')}><I n="download" />Tải file mẫu</button>
        <button className="btn btn-ghost right" onClick={onClose}>Hủy</button>
        {!pv ? <button className="btn" disabled={busy || !files.length} onClick={() => run('preview')}>{busy ? 'Đang đọc…' : 'Kiểm tra file'}</button>
          : <button className="btn" disabled={busy || !(pv.create + pv.update)} onClick={() => run('commit')}>{busy ? 'Đang nhập…' : `Nhập ${pv.create + pv.update} nhân sự`}</button>}
      </>}>
      <div className="muted" style={{ marginBottom: 8 }}>
        Bên Fastwork: <b>HRM → Quản lý nhân sự → Tiện ích → Xuất dữ liệu</b> (tích đủ các trường) → tải file Excel về rồi kéo vào đây.
        <b>Mã nhân viên = số CCCD</b> (mã Fastwork giữ ở ô "Mã NV cũ"). Khớp theo CCCD hoặc mã Fastwork: đã có thì cập nhật, chưa có thì thêm mới.
        File có cột <b>Công ty</b> thì mỗi người tự về đúng công ty đó (công ty / phòng ban chưa có sẽ tự tạo mới).
      </div>
      {err && <div className="error">{err}</div>}
      <FilePicker files={files} setFiles={(fn) => { setFiles((cur) => (typeof fn === 'function' ? fn(cur) : fn).slice(-1)); setPv(null); }} accept=".xlsx,.xls,.csv" title="Kéo thả file Excel nhân sự vào đây" hint="File .xlsx / .xls / .csv xuất từ Fastwork hoặc file mẫu" />
      <div className="form-grid" style={{ marginTop: 10 }}>
        <Field label="Công ty mặc định" hint="Chỉ dùng cho dòng không có cột Công ty">
          <select value={o.default_company_id} onChange={(e) => { setO({ ...o, default_company_id: e.target.value }); setPv(null); }}>
            <option value="">— Chọn công ty —</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </Field>
        <Field label="Tùy chọn">
          <label className="row"><input type="checkbox" checked={o.create_departments} onChange={(e) => setO({ ...o, create_departments: e.target.checked })} /> Tự tạo phòng ban chưa có</label>
          <label className="row"><input type="checkbox" checked={o.overwrite_empty} onChange={(e) => setO({ ...o, overwrite_empty: e.target.checked })} /> Ô trống trong file thì xóa dữ liệu cũ</label>
          <label className="row"><input type="checkbox" checked={o.create_accounts} onChange={(e) => setO({ ...o, create_accounts: e.target.checked })} /> Tạo tài khoản đăng nhập (tên = mã NV)</label>
        </Field>
        {o.create_accounts && <Field label="Mật khẩu mặc định" hint="Tối thiểu 6 ký tự, nhân viên tự đổi sau"><input value={o.default_password} onChange={(e) => setO({ ...o, default_password: e.target.value })} autoComplete="new-password" /></Field>}
      </div>
      {pv && <div className="card" style={{ marginTop: 10 }}>
        <div className="stats">
          <Stat label="Dòng trong file" value={pv.total} /><Stat label="Thêm mới" value={pv.create} /><Stat label="Cập nhật" value={pv.update} />
          <Stat label="Bỏ qua" value={pv.skip} tone={pv.skip ? 'red' : ''} />
        </div>
        {pv.merged > 0 && <div className="info">Gộp {pv.merged} dòng trùng CCCD / mã trong file (dòng sau bổ sung thông tin cho dòng trước).</div>}
        {pv.dept_groups?.length > 0 && (
          <div style={{ margin: '8px 0' }}>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <b>Phòng ban → Công ty</b>
              <small className="muted">({pv.dept_groups.filter((g) => !g.company_id).length} phòng ban chưa xác định được công ty)</small>
              <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Chỉ hiện chưa có công ty</label>
            </div>
            <div className="row" style={{ margin: '6px 0' }}>
              <span>Gán tất cả phòng ban chưa có công ty vào</span>
              <select value={bulkCo} onChange={(e) => setBulkCo(e.target.value)} style={{ maxWidth: 320 }}><option value="">— Chọn công ty —</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <button className="btn btn-sm" disabled={!bulkCo} onClick={() => { const m = { ...orgMap }; pv.dept_groups.filter((g) => !g.company_id && m[g.key] === undefined).forEach((g) => { m[g.key] = Number(bulkCo); }); setOrgMap(m); }}>Gán</button>
            </div>
            <div className="table-wrap" style={{ maxHeight: 260 }}><table>
              <thead><tr><th>Phòng ban trong file</th><th>Số người</th><th>Công ty</th></tr></thead>
              <tbody>{pv.dept_groups.filter((g) => !onlyMissing || !g.company_id || orgMap[g.key] !== undefined).map((g) => {
                const v = orgMap[g.key] ?? g.company_id ?? '';
                return (
                  <tr key={g.key} style={!v ? { background: 'var(--red-bg)' } : null}>
                    <td>{g.department}</td><td>{g.count}</td>
                    <td><select value={typeof v === 'string' && v.startsWith('new:') ? 'new' : v} style={{ maxWidth: 360 }} onChange={(e) => {
                      let val = e.target.value;
                      if (val === 'new') { const n = prompt('Tên công ty mới (đầy đủ)'); if (!n?.trim()) return; val = `new:${n.trim()}`; } else val = val ? Number(val) : undefined;
                      const m = { ...orgMap }; if (val === undefined) delete m[g.key]; else m[g.key] = val; setOrgMap(m);
                    }}>
                      <option value="">— Chưa xác định —</option>
                      {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      <option value="new">{typeof v === 'string' && v.startsWith('new:') ? `+ Tạo mới: ${v.slice(4)}` : '+ Tạo công ty mới…'}</option>
                    </select>{!orgMap[g.key] && g.company_id ? <small className="muted"> tự nhận</small> : null}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
            {Object.keys(orgMap).length > 0 && <button className="btn btn-sm" style={{ marginTop: 6 }} disabled={busy} onClick={() => run('preview')}><I n="refresh" />Áp dụng & kiểm tra lại</button>}
          </div>
        )}
        <div><b>Cột nhận được ({pv.matched_columns.length}):</b> <small>{pv.matched_columns.join(', ')}</small></div>
        {pv.no_cccd > 0 && <div style={{ color: 'var(--amber)' }}><b>{pv.no_cccd} người chưa có số CCCD</b> trong file: tạm dùng mã Fastwork làm mã nhân viên, khi bổ sung CCCD sẽ tự đổi.</div>}
        {pv.unknown_columns.length > 0 && <div><b>Cột không dùng:</b> <small className="muted">{pv.unknown_columns.join(', ')}</small></div>}
        {Object.keys(pv.by_company || {}).length > 0 && <div style={{ marginTop: 6 }}><b>Theo công ty:</b> <small>{Object.entries(pv.by_company).map(([k, v]) => `${k}: ${v}`).join(' · ')}</small></div>}
        {pv.new_companies?.length > 0 && <div style={{ marginTop: 6 }}><b>Công ty mới sẽ tạo ({pv.new_companies.length}):</b> <small>{pv.new_companies.join(', ')}</small></div>}
        {pv.new_departments.length > 0 && <div style={{ marginTop: 6 }}><b>Phòng ban mới sẽ tạo ({pv.new_departments.length}):</b> <small>{pv.new_departments.join(', ')}</small></div>}
        {pv.errors.length > 0 && <div className="error" style={{ marginTop: 6, maxHeight: 140, overflow: 'auto' }}>{pv.errors.slice(0, 50).map((e, i) => <div key={i}>{e}</div>)}{pv.errors.length > 50 && <div>… và {pv.errors.length - 50} lỗi khác</div>}</div>}
        <table style={{ width: '100%', marginTop: 8 }}><thead><tr><th>Mã NV (CCCD)</th>{!hideOld && <th>Mã Fastwork</th>}<th>Họ tên</th><th>Công ty</th><th>Phòng ban</th><th>Vị trí</th><th /></tr></thead>
          <tbody>{pv.sample.map((r) => <tr key={r.employee_code}><td>{r.employee_code}</td>{!hideOld && <td><small className="muted">{r.fw_code !== r.employee_code ? r.fw_code : ''}</small></td>}<td>{r.full_name}</td><td><small>{r.company}</small></td><td>{r.department}</td><td>{r.position}</td><td><Badge color={r.action === 'Thêm mới' ? 'green' : 'blue'}>{r.action}</Badge></td></tr>)}</tbody></table>
        {pv.total > pv.sample.length && <small className="muted">Hiển thị {pv.sample.length} dòng đầu</small>}
      </div>}
    </Modal>
  );
}

export function Employees() {
  const { user } = useAuth();
  const perm = usePerm();
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') || 'overview';
  const [f, setF] = useState({ q: '', company_id: '', department_id: '', work_status: 'active', employment_type: '', office: '', work_schedule: '' });
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [ipp, setIpp] = useState(30);
  const { data, loading, reload } = useFetch(() => api.get('/hrm/employees' + qs(f)), [JSON.stringify(f)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const meta = useFetch(() => api.get('/hrm/meta'), []);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sel, setSel] = useState([]);
  const [scanOpen, setScanOpen] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const canFields = user.role === 'admin' || (user.app_admin || []).includes('hrm');
  const [del, setDel] = useState(null); // {scope, ids}
  const canBulk = user.role === 'admin' || perm('hrm_profile', 'delete') === 'group';
  const setFilter = (o) => { setF({ ...f, ...o }); setPage(1); };
  const cols = (VIEWS.find((v) => v[0] === view) || VIEWS[0])[2];
  const rows = [...(data || [])];
  if (sort) {
    const [k, dir] = sort.split(':');
    const val = { name: (e) => e.full_name.split(' ').pop() + e.full_name, code: (e) => e.employee_code, start: (e) => e.hire_date || '', official: (e) => e.official_date || '' }[k];
    rows.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * (dir === 'desc' ? -1 : 1));
  }
  const pageRows = rows.slice((page - 1) * ipp, page * ipp);
  const sc = perm('hrm_profile', 'view');
  return (
    <>
      <div className="page-head">
        <div><h1>Danh sách nhân sự</h1></div>
        <div className="row">
          {perm('hrm_profile', 'export') && <button className="btn btn-ghost" onClick={() => download('/hrm/employees/export' + qs(f), 'nhan-su.xlsx').catch((e) => toast(e.message, 'err'))}><I n="download" />Xuất Excel</button>}
          {perm('hrm_profile', 'export') && <button className="btn btn-ghost" title="Đủ toàn bộ trường giống Fastwork" onClick={() => download('/hrm/employees/export-full' + qs(f), 'nhan-su-day-du.xlsx').catch((e) => toast(e.message, 'err'))}><I n="download" />Xuất đầy đủ</button>}
          {perm('hrm_profile', 'create') && <button className="btn btn-ghost" onClick={() => setImporting(true)}><I n="upload" />Nhập dữ liệu</button>}
          {perm('hrm_profile', 'create') && <button className="btn btn-ghost" onClick={() => setScanOpen(true)}><I n="scan" />Scan hồ sơ</button>}
          {canFields && <button className="btn btn-ghost" onClick={() => setFieldsOpen(true)}><I n="settings" />Trường dữ liệu</button>}
          {canBulk && <button className="btn btn-ghost" style={{ color: 'var(--red)' }} onClick={() => setDel({ scope: 'not_synced' })}><I n="trash" />Xóa nhân sự</button>}
          {perm('hrm_profile', 'create') && <button className="btn" onClick={() => setAdding(true)}>Tạo mới</button>}
        </div>
      </div>
      <div className="tabs">
        {VIEWS.map(([k, l]) => <button key={k} className={`tab ${view === k ? 'active' : ''}`} onClick={() => setSp({ view: k })}>{l.toUpperCase()}</button>)}
      </div>
      <div className="card">
        <div className="filters">
          <input placeholder="Tìm kiếm nhân viên" value={f.q} onChange={(e) => setFilter({ q: e.target.value })} />
          <select value={f.work_status} onChange={(e) => setFilter({ work_status: e.target.value })}>
            <option value="active">Đang làm việc</option><option value="">Tất cả</option>
            {Object.entries(WORK_STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}
          </select>
          {(sc === 'group' || sc === 'company') && <OrgFilter user={{ ...user, role: sc === 'group' ? 'admin' : 'company_director' }} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={(v) => setFilter(v)} />}
          <select value={f.office} onChange={(e) => setFilter({ office: e.target.value })}><option value="">Mọi văn phòng</option>{(meta.data?.options?.office || []).map((x) => <option key={x}>{x}</option>)}</select>
          <select value={f.work_schedule} onChange={(e) => setFilter({ work_schedule: e.target.value })}><option value="">Mọi lịch làm việc</option>{(meta.data?.options?.work_schedule || []).map((x) => <option key={x}>{x}</option>)}</select>
          <select value={f.employment_type} onChange={(e) => setFilter({ employment_type: e.target.value })}><option value="">Mọi loại hình</option>{Object.entries(EMP_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="">Sắp xếp: theo đơn vị</option><option value="name:asc">Tên A → Z</option><option value="code:asc">Mã nhân viên</option>
            <option value="start:desc">Ngày bắt đầu mới nhất</option><option value="start:asc">Ngày bắt đầu cũ nhất</option><option value="official:desc">Ngày chính thức mới nhất</option>
          </select>
        </div>
        {canBulk && sel.length > 0 && (
          <div className="row" style={{ background: 'var(--red-bg)', padding: '8px 12px', borderRadius: 8, marginBottom: 8 }}>
            <b>Đã chọn {sel.length} nhân sự</b>
            <button className="btn btn-red btn-sm" onClick={() => setDel({ scope: 'selected', ids: sel })}><I n="trash" />Xóa đã chọn</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setSel([])}>Bỏ chọn</button>
          </div>
        )}
        {loading && !data ? <Loading /> : !rows.length ? <Empty>Không có nhân sự</Empty> : (
          <>
            <div className="table-wrap" style={{ maxHeight: '68vh' }}>
              <table className="emp-table">
                <thead><tr>{canBulk && <th style={{ width: 32 }}><input type="checkbox" title="Chọn tất cả theo bộ lọc" checked={rows.length > 0 && rows.every((r) => sel.includes(r.id))}
                  onChange={(ev) => setSel(ev.target.checked ? rows.map((r) => r.id) : [])} /></th>}<th className="sticky-col">Nhân sự</th>{cols.map((c) => <th key={c} className={COLS[c][2] || ''}>{COLS[c][0]}</th>)}</tr></thead>
                <tbody>{pageRows.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => nav(`/hrm/employees/${e.id}`)}>
                    {canBulk && <td onClick={(ev) => ev.stopPropagation()}><input type="checkbox" checked={sel.includes(e.id)} onChange={(ev) => setSel(ev.target.checked ? [...sel, e.id] : sel.filter((x) => x !== e.id))} /></td>}
                    <td className="sticky-col"><Person id={e.id} name={e.full_name} /></td>
                    {cols.map((c) => <td key={c} className={COLS[c][2] || ''}>{COLS[c][1](e) || ''}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <Pager page={page} ipp={ipp} total={rows.length} onPage={setPage} onIpp={(n) => { setIpp(n); setPage(1); }} />
          </>
        )}
      </div>
      {fieldsOpen && <FieldConfigModal onClose={(saved) => { setFieldsOpen(false); if (saved) location.reload(); }} />}
      {scanOpen && <BatchScan companies={orgs.data?.[0] || []} departments={orgs.data?.[1] || []} onClose={() => { setScanOpen(false); reload(); }} onDone={() => { setScanOpen(false); reload(); }} />}
      {del && <BulkDelete req={del} onClose={() => setDel(null)} onDone={() => { setDel(null); setSel([]); reload(); }} />}
      {importing && <ImportEmployees companies={orgs.data?.[0] || []} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
      {adding && <EmployeeModal onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); toast('Đã thêm nhân sự'); reload(); nav(`/hrm/employees/${id}`); }} />}
    </>
  );
}

/* =================== Chi tiết nhân sự =================== */
function AccountModal({ emp, onClose, onSaved }) {
  const { user } = useAuth();
  const roles = useFetch(() => (user.role === 'admin' ? api.get('/hrm/roles') : Promise.resolve({ items: [] })), []);
  const RANK = { employee: 1, manager: 2, company_director: 3, group_director: 4, admin: 5 };
  const [f, setF] = useState({ username: emp.username.startsWith('nv_') ? '' : emp.username, password: '', is_active: emp.is_active || emp.username.startsWith('nv_'), role: emp.role, role_ids: emp.custom_roles.map((r) => r.id) });
  const [err, setErr] = useState('');
  const save = async () => {
    try { await api.put(`/hrm/employees/${emp.id}/account`, { ...f, role_ids: user.role === 'admin' ? f.role_ids : undefined }); onSaved(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Tài khoản & phân quyền" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <Field label="Tên đăng nhập" required><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
      <Field label="Mật khẩu mới" hint={emp.username.startsWith('nv_') ? 'Nhân sự chưa có tài khoản – nhập mật khẩu để cấp' : 'Bỏ trống nếu không đổi'}><input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      <Field label="Vai trò (phạm vi dữ liệu)" hint="Nhân viên: dữ liệu của mình · Trưởng phòng: cả phòng · GĐ công ty: cả công ty · Ban TGĐ: toàn tập đoàn">
        <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          {Object.entries(ROLES).filter(([k]) => user.role === 'admin' || RANK[k] <= RANK[emp.permissions.grant_max || 'employee']).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      {user.role === 'admin' && (
        <Field label="Nhóm quyền bổ sung" hint="Quyền chức năng thêm: nhân sự, chấm công, công nợ… (cấu hình ở Quản trị › Nhóm quyền)">
          <UserMultiSelect users={(roles.data?.items || []).map((r) => ({ id: r.id, full_name: r.name, department_name: SCOPE[r.scope] }))} value={f.role_ids} onChange={(v) => setF({ ...f, role_ids: v })} placeholder="Không" />
        </Field>
      )}
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Cho phép đăng nhập</label>
    </Modal>
  );
}

export function EmployeeDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: e, loading, error, reload } = useFetch(() => api.get(`/hrm/employees/${id}`), [id]);
  const fcfg = useFieldConfig();
  const [tab, setTab] = useState('info');
  const [modal, setModal] = useState(null);
  const [rw, setRw] = useState(null);
  if (loading && !e) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const p = e.permissions;
  const hasAcc = !e.username.startsWith('nv_');
  const show = (k, t) => { const v = k.startsWith('custom.') ? e.custom?.[k.slice(7)] : e[k]; if (v === null || v === undefined || v === '') return '—'; if (t === 'date') return fmtDate(v); if (t === 'gender') return GENDER[v]; if (t === 'user') return e.direct_manager_name; if (t === 'money') return Number(v).toLocaleString('vi-VN'); if (t && typeof t === 'object' && !Array.isArray(t)) return t[v] || v; return v; };
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/hrm/employees">← Hồ sơ nhân sự</Link></div>
          <h1>{e.full_name} <SB v={e.work_status} map={WORK_STATUS} /></h1>
          <div className="sub">{[e.employee_code, e.position, e.department_name, e.company_name].filter(Boolean).join(' · ')}</div></div>
        <div className="row">
          {p.edit && <button className="btn btn-ghost" onClick={() => setModal('edit')}>Sửa hồ sơ</button>}
          {p.account && <button className="btn btn-ghost" onClick={() => setModal('account')}><I n="key" />{hasAcc ? 'Tài khoản & quyền' : 'Cấp tài khoản'}</button>}
          {p.delete && <button className="btn btn-red" onClick={async () => { if (!confirm(`Xóa nhân sự ${e.full_name}?`)) return; const r = await api.del(`/hrm/employees/${e.id}`); toast(r.message || 'Đã xóa'); r.deactivated ? reload() : nav('/hrm/employees'); }}>Xóa</button>}
        </div>
      </div>
      <div className="stats">
        <Stat label="Thâm niên" value={e.hire_date ? `${years(e.hire_date)} năm` : '—'} sub={e.hire_date && `Vào làm ${fmtDate(e.hire_date)}`} />
        <Stat label={`Phép năm ${e.leave_balance.year}`} value={`${e.leave_balance.remain} / ${e.leave_balance.total}`} sub={`Đã dùng/chờ duyệt ${e.leave_balance.used} ngày`} />
        <Stat label="Tài khoản" value={hasAcc ? (e.is_active ? 'Hoạt động' : 'Đã khóa') : 'Chưa có'} sub={hasAcc ? `${e.username} · ${e.role_label}` : ''} />
        {e.custom_roles.length > 0 && <Stat label="Nhóm quyền" value={e.custom_roles.length} sub={e.custom_roles.map((r) => r.name).join(', ')} />}
      </div>
      <div className="tabs">
        {[['info', 'Thông tin cá nhân'], ...(p.contract_view ? [['contracts', `Hợp đồng (${e.contracts.length})`]] : []), ...PROFILE_SECTIONS.map(([k, l]) => [k, l]), ['rewards', `Khen thưởng / kỷ luật (${e.rewards.length})`], ['leaves', 'Lịch làm việc & nghỉ phép'], ...(p.payroll_view ? [['pay', 'Lương']] : [])].map(([k, l]) =>
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'info' && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16 }}>
          <div className="card"><h2>Liên hệ</h2><dl className="kv" style={{ gridTemplateColumns: '130px 1fr' }}><dt>Điện thoại</dt><dd>{e.phone || '—'}</dd><dt>Email</dt><dd>{e.email || '—'}</dd><dt>Đăng nhập gần nhất</dt><dd>{fmtDateTime(e.last_login_at) || '—'}</dd></dl></div>
          {profileSections(fcfg.data).map(([title, fs]) => (
            <div key={title} className="card"><h2>{title}</h2>
              <dl className="kv" style={{ gridTemplateColumns: '130px 1fr' }}>{fs.map(([k, l, t]) => <Fragment key={k}><dt>{l}</dt><dd className="pre">{show(k, t)}</dd></Fragment>)}</dl>
            </div>
          ))}
          {e.note && <div className="card"><h2>Ghi chú</h2><div className="pre">{e.note}</div></div>}
        </div>
      )}
      {tab === 'pay' && <EmployeePayslips uid={e.id} />}
      {tab === 'contracts' && (
        <div className="card">
          {p.contract_edit && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm" onClick={() => setModal({ contract: null })}><I n="plus" />Thêm hợp đồng</button></div>}
          {!e.contracts.length ? <Empty>Chưa có hợp đồng</Empty> : (
            <table><thead><tr><th>Mã HĐ</th><th>Phân loại</th><th>Hiệu lực</th><th className="num">Lương</th><th>Trạng thái</th><th>Ký</th><th>File</th></tr></thead>
              <tbody>{e.contracts.map((k) => (
                <tr key={k.id} className="clickable" onClick={() => nav(`/hrm/contracts/${k.id}`)}><td>{k.contract_no || '—'}</td><td>{k.type_code || CONTRACT[k.contract_type]}</td><td>{fmtDate(k.start_date)} → {k.end_date ? fmtDate(k.end_date) : 'không thời hạn'}</td>
                  <td className="num">{money(k.salary_total || k.base_salary)}</td>
                  <td><Badge color={{ active: 'green', draft: 'gray', expired: 'amber', terminated: 'red' }[k.status]}>{{ active: 'Hiệu lực', draft: 'Dự thảo', expired: 'Hết hạn', terminated: 'Chấm dứt' }[k.status]}</Badge></td>
                  <td>{{ signed: 'Đã ký', pending: 'Chờ ký', unsigned: 'Chưa ký' }[k.sign_status]}</td>
                  <td>{k.file_count > 0 && <><I n="clip" />{k.file_count}</>}</td></tr>
              ))}</tbody></table>
          )}
        </div>
      )}
      {PROFILE_SECTIONS.some(([k]) => k === tab) && <ProfileSection key={tab} userId={e.id} modules={PROFILE_SECTIONS.find(([k]) => k === tab)[2]} />}
      {tab === 'rewards' && (
        <div className="card">
          {p.reward_edit && (rw ? (
            <div className="section-box">
              <div className="form-grid">
                <Field label="Loại"><select value={rw.kind} onChange={(x) => setRw({ ...rw, kind: x.target.value })}><option value="reward">Khen thưởng</option><option value="discipline">Kỷ luật</option></select></Field>
                <Field label="Số quyết định"><input value={rw.decision_no} onChange={(x) => setRw({ ...rw, decision_no: x.target.value })} /></Field>
                <Field label="Ngày quyết định"><input type="date" value={rw.decision_date} onChange={(x) => setRw({ ...rw, decision_date: x.target.value })} /></Field>
                <Field label="Số tiền"><MoneyInput value={rw.amount} onChange={(v) => setRw({ ...rw, amount: v })} /></Field>
              </div>
              <Field label="Nội dung" required><input value={rw.title} onChange={(x) => setRw({ ...rw, title: x.target.value })} /></Field>
              <div className="row"><button className="btn btn-sm" onClick={async () => { try { await api.post(`/hrm/employees/${e.id}/rewards`, rw); setRw(null); reload(); } catch (er) { toast(er.message, 'err'); } }}>Lưu</button><button className="btn btn-ghost btn-sm" onClick={() => setRw(null)}>Hủy</button></div>
            </div>
          ) : <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm" onClick={() => setRw({ kind: 'reward', decision_no: '', decision_date: todayStr(), amount: '', title: '' })}><I n="plus" />Thêm</button></div>)}
          {!e.rewards.length ? <Empty /> : (
            <table><thead><tr><th>Ngày</th><th>Loại</th><th>Số QĐ</th><th>Nội dung</th><th className="num">Số tiền</th><th></th></tr></thead>
              <tbody>{e.rewards.map((r) => <tr key={r.id}><td>{fmtDate(r.decision_date)}</td><td>{r.kind === 'reward' ? <Badge color="green">Khen thưởng</Badge> : <Badge color="red">Kỷ luật</Badge>}</td><td>{r.decision_no}</td><td>{r.title}</td><td className="num">{money(r.amount)}</td>
                <td>{p.reward_edit && <button className="link" onClick={async () => { if (confirm('Xóa?')) { await api.del(`/hrm/rewards/${r.id}`); reload(); } }}>Xóa</button>}</td></tr>)}</tbody></table>
          )}
        </div>
      )}
      {tab === 'leaves' && (
        <div className="card">{!e.leaves.length ? <Empty /> : (
          <table><thead><tr><th>Loại</th><th>Thời gian</th><th className="num">Số ngày</th><th>Trạng thái</th></tr></thead>
            <tbody>{e.leaves.map((l) => <tr key={l.id}><td>{LEAVE[l.leave_type]}</td><td>{fmtDate(l.from_date)}{l.to_date !== l.from_date && ` → ${fmtDate(l.to_date)}`}</td><td className="num">{l.days}</td><td><SB v={l.status} map={LEAVE_ST} /></td></tr>)}</tbody></table>
        )}</div>
      )}
      {modal === 'edit' && <EmployeeModal emp={e} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã lưu hồ sơ'); reload(); }} />}
      {modal === 'account' && <AccountModal emp={e} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã cập nhật tài khoản'); reload(); }} />}
      {modal?.contract !== undefined && <ContractModal empId={e.id} empName={e.full_name} item={modal.contract} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã lưu hợp đồng'); reload(); }} />}
    </>
  );
}

/* =================== Nghỉ phép =================== */
export function Leave() {
  const perm = usePerm();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'mine';
  const [st, setSt] = useState(tab === 'approve' ? 'pending' : '');
  const { data, loading, reload } = useFetch(() => api.get('/hrm/leave' + qs({ mine: tab === 'mine' ? 1 : '', status: tab === 'approve' ? st : '' })), [tab, st]);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');
  const canApprove = perm('leave', 'approve');
  const act = async (l, action) => {
    const note = action === 'reject' ? prompt('Lý do từ chối:') : action === 'approve' ? '' : null;
    if (action === 'reject' && note === null) return;
    if (action === 'cancel' && !confirm('Hủy đơn này?')) return;
    try { await api.post(`/hrm/leave/${l.id}/${action}`, { note }); toast('Đã cập nhật'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const submit = async () => {
    setErr('');
    try { const r = await api.post('/hrm/leave', form); toast(`Đã gửi đơn (${r.days} ngày) – chờ duyệt`); setForm(null); reload(); } catch (e) { setErr(e.message); }
  };
  const b = data?.balance;
  return (
    <>
      <div className="page-head">
        <div><h1>Nghỉ phép & đơn từ</h1><div className="sub">Xin nghỉ, công tác, làm từ xa – duyệt xong tự ghi vào bảng chấm công</div></div>
        <button className="btn" onClick={() => setForm({ leave_type: 'annual', from_date: todayStr(), to_date: todayStr(), half: 'full', reason: '', handover_to: '' })}><I n="plus" />Tạo đơn</button>
      </div>
      {b && <div className="stats"><Stat label={`Phép năm ${b.year}`} value={`${b.remain} ngày`} sub={`Tổng ${b.total} · đã dùng/chờ ${b.used}`} /></div>}
      <div className="tabs">
        <button className={`tab ${tab === 'mine' ? 'active' : ''}`} onClick={() => setSp({ tab: 'mine' })}>Đơn của tôi</button>
        {canApprove && <button className={`tab ${tab === 'approve' ? 'active' : ''}`} onClick={() => setSp({ tab: 'approve' })}>Duyệt đơn</button>}
      </div>
      <div className="card">
        {tab === 'approve' && <div className="filters"><select value={st} onChange={(e) => setSt(e.target.value)}><option value="pending">Chờ duyệt</option><option value="">Tất cả</option><option value="approved">Đã duyệt</option><option value="rejected">Từ chối</option></select></div>}
        {loading && !data ? <Loading /> : !data.items.length ? <Empty>Không có đơn</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr>{tab === 'approve' && <th>Nhân sự</th>}<th>Loại</th><th>Thời gian</th><th className="num">Ngày</th><th>Lý do</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>{data.items.map((l) => (
              <tr key={l.id}>
                {tab === 'approve' && <td><b>{l.full_name}</b><br /><small className="muted">{l.department_name}</small></td>}
                <td>{l.type_label}{l.half !== 'full' && <small> ({l.half === 'morning' ? 'sáng' : 'chiều'})</small>}</td>
                <td>{fmtDate(l.from_date)}{l.to_date !== l.from_date && ` → ${fmtDate(l.to_date)}`}</td>
                <td className="num">{l.days}</td>
                <td className="pre">{l.reason}{l.handover_name && <><br /><small className="muted">Bàn giao: {l.handover_name}</small></>}</td>
                <td><SB v={l.status} map={LEAVE_ST} />{l.approver_name && <><br /><small className="muted">{l.approver_name}{l.approver_note ? `: ${l.approver_note}` : ''}</small></>}</td>
                <td className="row" style={{ minWidth: 0 }}>
                  {l.can_approve && <><button className="btn btn-green btn-sm" onClick={() => act(l, 'approve')}>Duyệt</button><button className="btn btn-ghost btn-sm" onClick={() => act(l, 'reject')}>Từ chối</button></>}
                  {tab === 'mine' && ['pending', 'approved'].includes(l.status) && l.from_date > todayStr() && <button className="link" onClick={() => act(l, 'cancel')}>Hủy</button>}
                  {tab === 'mine' && l.status === 'pending' && l.from_date <= todayStr() && <button className="link" onClick={() => act(l, 'cancel')}>Hủy</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {form && (
        <Modal title="Tạo đơn" onClose={() => setForm(null)} footer={<><button className="btn btn-ghost" onClick={() => setForm(null)}>Hủy</button><button className="btn" onClick={submit}>Gửi đơn</button></>}>
          {err && <div className="error">{err}</div>}
          <Field label="Loại đơn"><select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>{Object.entries(LEAVE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <div className="form-grid">
            <Field label="Từ ngày"><input type="date" value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value, to_date: form.to_date < e.target.value ? e.target.value : form.to_date })} /></Field>
            <Field label="Đến ngày"><input type="date" value={form.to_date} min={form.from_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} /></Field>
          </div>
          {form.from_date === form.to_date && <Field label="Thời gian"><select value={form.half} onChange={(e) => setForm({ ...form, half: e.target.value })}><option value="full">Cả ngày</option><option value="morning">Buổi sáng</option><option value="afternoon">Buổi chiều</option></select></Field>}
          <Field label="Lý do" required><textarea rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <Field label="Bàn giao công việc cho"><select value={form.handover_to} onChange={(e) => setForm({ ...form, handover_to: e.target.value })}><option value="">—</option>{(dir.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name} – {u.department_name || ''}</option>)}</select></Field>
          <small className="muted">Đơn được gửi tới trưởng phòng / quản lý trực tiếp để duyệt. Chủ nhật không tính; thứ 7 tính theo cấu hình.</small>
        </Modal>
      )}
    </>
  );
}

/* =================== Chấm công =================== */
const CODE_STYLE = { x: ['X', '#e3f5e8', '#1e7b3a'], late: ['M', '#fff1d6', '#a15c00'], half: ['½', '#e8f0fb', '#302e6d'], leave: ['P', '#e8f0fb', '#302e6d'], unpaid: ['KL', '#f3e8fb', '#6c2a91'],
  absent: ['V', '#fde2e2', '#c0392b'], business: ['CT', '#e0f4f4', '#0b6b6b'], remote: ['TX', '#e0f4f4', '#0b6b6b'], holiday: ['L', '#f2f2f2', '#555'], off: ['–', '#f7f7f7', '#999'] };
export function Attendance() {
  const { user } = useAuth();
  const perm = usePerm();
  const toast = useToast();
  const [f, setF] = useState({ month: todayStr().slice(0, 7), company_id: '', department_id: '' });
  const { data, loading, reload } = useFetch(() => api.get('/hrm/attendance' + qs(f)), [JSON.stringify(f)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const [pick, setPick] = useState(null); // {user, date, cell}
  const [importing, setImporting] = useState(false);
  const td = todayStr();
  const set = async (code, extra = {}) => {
    try { await api.put('/hrm/attendance', { cells: [{ user_id: pick.user.id, work_date: pick.date, code, ...extra }] }); setPick(null); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const doImport = async (file) => {
    if (!file) return;
    setImporting(true);
    try {
      const r = await api.post('/hrm/attendance/import', { month: f.month, content: await fileToBase64(file) });
      toast(`Đã nhập ${r.saved} ô chấm công${r.errors.length ? ` · ${r.errors.length} dòng lỗi` : ''}`);
      if (r.errors.length) alert(r.errors.join('\n'));
      reload();
    } catch (e) { toast(e.message, 'err'); } finally { setImporting(false); }
  };
  const scope = perm('attendance', 'view');
  return (
    <>
      <div className="page-head">
        <div><h1>Bảng chấm công</h1><div className="sub">{data && `Công chuẩn tháng: ${data.standard} · bấm vào ô để chấm`}</div></div>
        <div className="row">
          {data?.can_edit && <button className="btn btn-ghost" onClick={async () => { if (!confirm('Đánh dấu "Đi làm" cho tất cả ô còn trống (ngày làm việc tới hôm nay)?')) return; const r = await api.post('/hrm/attendance/fill', { month: f.month, user_ids: data.rows.map((x) => x.id) }); toast(`Đã điền ${r.saved} ô`); reload(); }}><I n="check" />Điền nhanh "Đi làm"</button>}
          {data?.can_edit && <button className="btn btn-ghost" onClick={() => setImporting(true)}><I n="upload" />Nhập file công (theo tên)</button>}
          {perm('attendance', 'export') && <button className="btn btn-ghost" onClick={() => download('/hrm/attendance/export' + qs(f), `bang-cong-${f.month}.xlsx`)}><I n="download" />Xuất Excel</button>}
        </div>
      </div>
      {importing && <ImportAttendance month={f.month} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
      <div className="card">
        <div className="filters">
          <input type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} />
          {(scope === 'group' || scope === 'company') && <OrgFilter user={{ ...user, role: scope === 'group' ? 'admin' : 'company_director' }} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />}
          <span className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{Object.entries(CODE_STYLE).map(([k, [s, bg, c]]) => <span key={k} className="heat" style={{ background: bg, color: c, width: 'auto', padding: '0 4px' }} title={data?.codes?.[k]?.[0]}>{s} <small>{data?.codes?.[k]?.[0]}</small></span>)}</span>
        </div>
        {data?.can_edit && <small className="muted">File Excel nhập: cột <b>Mã NV | Ngày | Giờ vào | Giờ ra | Ghi chú</b> (mỗi dòng 1 ngày, đi sau {`giờ vào làm`} tự tính muộn) — hoặc bảng công tháng <b>Mã NV | 1 | 2 | … | 31</b> với ký hiệu X, P, KL, V, CT, L, ½.</small>}
        {loading && !data ? <Loading /> : !data.rows.length ? <Empty /> : (
          <div className="table-wrap" style={{ maxHeight: '70vh' }}>
            <table className="timesheet">
              <thead><tr><th style={{ position: 'sticky', left: 0, background: 'var(--card)', zIndex: 2 }}>Nhân sự</th>
                {data.days.map((d) => { const w = new Date(`${d}T00:00:00`).getDay(); return <th key={d} className={w === 0 ? 'sun' : w === 6 ? 'sat' : ''} style={{ textAlign: 'center', padding: 2 }}>{Number(d.slice(8))}<br /><small>{['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][w]}</small></th>; })}
                <th className="num">Công</th><th className="num">P</th><th className="num">KL</th><th className="num">V</th><th className="num">Muộn</th></tr></thead>
              <tbody>{data.rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ position: 'sticky', left: 0, background: 'var(--card)', whiteSpace: 'nowrap' }}><b>{r.full_name}</b><br /><small className="muted">{r.employee_code} · {r.department_name}</small></td>
                  {data.days.map((d) => {
                    const c = r.cells[d]; const s = c ? CODE_STYLE[c.code] : null;
                    const w = new Date(`${d}T00:00:00`).getDay();
                    return <td key={d} style={{ padding: 1, textAlign: 'center', background: w === 0 ? '#f6f6f6' : undefined, cursor: data.can_edit ? 'pointer' : 'default', outline: d === td ? '2px solid #e67e22' : undefined }}
                      title={c ? `${data.codes[c.code][0]}${c.check_in ? ` · ${c.check_in.slice(0, 5)}–${(c.check_out || '').slice(0, 5)}` : ''}${c.late_minutes ? ` · muộn ${c.late_minutes}′` : ''}${c.note ? ` · ${c.note}` : ''}` : ''}
                      onClick={() => data.can_edit && setPick({ user: r, date: d, cell: c })}>
                      {s && <span className="heat" style={{ background: s[1], color: s[2] }}>{s[0]}</span>}
                    </td>;
                  })}
                  <td className="num"><b>{r.total_work}</b></td><td className="num">{r.paid_leave || ''}</td><td className="num">{r.unpaid || ''}</td><td className={`num ${r.absent ? 'overdue' : ''}`}>{r.absent || ''}</td><td className="num">{r.late ? `${r.late} (${r.late_minutes}′)` : ''}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      {pick && <PickModal pick={pick} codes={data.codes} onClose={() => setPick(null)} onSet={set} />}
    </>
  );
}
function PickModal({ pick, codes, onClose, onSet }) {
  const [t, setT] = useState({ check_in: pick.cell?.check_in?.slice(0, 5) || '', check_out: pick.cell?.check_out?.slice(0, 5) || '', note: pick.cell?.note || '' });
  return (
    <Modal title={`${pick.user.full_name} · ${fmtDate(pick.date)}`} onClose={onClose}>
      <div className="form-grid">
        <Field label="Giờ vào"><input type="time" value={t.check_in} onChange={(e) => setT({ ...t, check_in: e.target.value })} /></Field>
        <Field label="Giờ ra"><input type="time" value={t.check_out} onChange={(e) => setT({ ...t, check_out: e.target.value })} /></Field>
      </div>
      <Field label="Ghi chú"><input value={t.note} onChange={(e) => setT({ ...t, note: e.target.value })} /></Field>
      <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {Object.entries(codes).map(([k, [l]]) => <button key={k} className="btn btn-ghost btn-sm" style={{ background: CODE_STYLE[k][1], color: CODE_STYLE[k][2] }}
          onClick={() => onSet(k, { check_in: t.check_in || null, check_out: t.check_out || null, note: t.note || null })}>{CODE_STYLE[k][0]} · {l}</button>)}
        {pick.cell && <button className="btn btn-red btn-sm" onClick={() => onSet(null)}>Xóa ô</button>}
      </div>
    </Modal>
  );
}

/* =================== Nhóm quyền =================== */
export function Roles() {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/hrm/roles'), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [edit, setEdit] = useState(null);
  const save = async () => {
    try {
      const body = { name: edit.name, description: edit.description, scope: edit.scope, permissions: edit.permissions, user_ids: edit.user_ids };
      if (edit.id) await api.put(`/hrm/roles/${edit.id}`, body); else await api.post('/hrm/roles', body);
      toast('Đã lưu nhóm quyền'); setEdit(null); reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const toggle = (m, a) => {
    const cur = edit.permissions[m] || [];
    setEdit({ ...edit, permissions: { ...edit.permissions, [m]: cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] } });
  };
  if (loading) return <Loading />;
  const { modules, actions } = data;
  return (
    <>
      <div className="page-head">
        <div><h1>Nhóm quyền</h1><div className="sub">Vai trò gốc (Nhân viên → Ban TGĐ) quyết định phạm vi xem báo cáo/công việc. Nhóm quyền cấp thêm quyền chức năng (nhân sự, chấm công, công nợ…) cho từng người.</div></div>
        <button className="btn" onClick={() => setEdit({ name: '', description: '', scope: 'company', permissions: {}, user_ids: [] })}><I n="plus" />Tạo nhóm quyền</button>
      </div>
      <div className="card">
        <table><thead><tr><th>Nhóm quyền</th><th>Phạm vi</th><th>Quyền</th><th>Thành viên</th><th></th></tr></thead>
          <tbody>{data.items.map((r) => (
            <tr key={r.id}>
              <td><b>{r.name}</b><br /><small className="muted">{r.description}</small></td>
              <td>{SCOPE[r.scope]}</td>
              <td><small>{Object.entries(r.permissions).map(([m, a]) => `${modules[m]?.label}: ${a.map((x) => actions[x]).join(', ')}`).join(' · ')}</small></td>
              <td><small>{r.users.map((u) => u.full_name).join(', ') || '—'}</small></td>
              <td className="row" style={{ minWidth: 0 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ ...r, user_ids: r.users.map((u) => u.id) })}>Sửa</button>
                <button className="btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Xóa nhóm "${r.name}"?`)) { await api.del(`/hrm/roles/${r.id}`); reload(); } }}>Xóa</button>
              </td>
            </tr>
          ))}</tbody></table>
      </div>
      <div className="card">
        <h2>Quyền mặc định theo vai trò gốc</h2>
        <ul className="muted" style={{ margin: 0 }}>
          <li><b>Nhân viên</b>: xem hồ sơ, hợp đồng, chấm công, đơn nghỉ của chính mình; tự sửa thông tin liên hệ/ngân hàng.</li>
          <li><b>Trưởng phòng</b>: xem hồ sơ & chấm công cả phòng, duyệt đơn nghỉ của nhân viên phòng mình.</li>
          <li><b>Giám đốc công ty</b>: xem toàn công ty, duyệt đơn nghỉ, xem công nợ công ty.</li>
          <li><b>Ban TGĐ</b>: xem toàn tập đoàn. <b>Quản trị</b>: toàn quyền.</li>
        </ul>
      </div>
      {edit && (
        <Modal wide title={edit.id ? 'Sửa nhóm quyền' : 'Tạo nhóm quyền'} onClose={() => setEdit(null)} footer={<><button className="btn btn-ghost" onClick={() => setEdit(null)}>Hủy</button><button className="btn" disabled={!edit.name.trim()} onClick={save}>Lưu</button></>}>
          <div className="form-grid">
            <Field label="Tên nhóm" required><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Phạm vi dữ liệu" hint="Áp dụng cho các quyền trong nhóm"><select value={edit.scope} onChange={(e) => setEdit({ ...edit, scope: e.target.value })}>{Object.entries(SCOPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          </div>
          <Field label="Mô tả"><input value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <table style={{ marginTop: 8 }}><thead><tr><th>Chức năng</th>{Object.entries(actions).map(([a, l]) => <th key={a} style={{ textAlign: 'center' }}>{l}</th>)}<th></th></tr></thead>
            <tbody>{Object.entries(modules).map(([m, def]) => (
              <tr key={m}><td>{def.label}</td>
                {Object.keys(actions).map((a) => <td key={a} style={{ textAlign: 'center' }}>{def.actions.includes(a) ? <input type="checkbox" checked={(edit.permissions[m] || []).includes(a)} onChange={() => toggle(m, a)} /> : ''}</td>)}
                <td><button className="link" onClick={() => setEdit({ ...edit, permissions: { ...edit.permissions, [m]: (edit.permissions[m] || []).length === def.actions.length ? [] : def.actions } })}>Tất cả</button></td></tr>
            ))}</tbody></table>
          <Field label="Thành viên nhóm"><UserMultiSelect users={dir.data} value={edit.user_ids} onChange={(v) => setEdit({ ...edit, user_ids: v })} /></Field>
        </Modal>
      )}
    </>
  );
}
