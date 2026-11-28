import { useRef, useState, useEffect } from 'react';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Modal, Field, Badge, useToast, Empty, OrgFilter } from '../../components/ui';
import { ROLES, fmtDateTime, timeAgo } from '../../constants';
import I from '../../components/Icon';
import { AccessEditor, emptyAccess, ROLE_INFO } from '../../components/AccessEditor';

const NEED_COMPANY = ['company_director', 'manager', 'employee'];
const NEED_DEPT = ['manager', 'employee'];

export const STD_DEPTS = [
  'Ban Giám đốc', 'Phòng Hành chính – Nhân sự', 'Phòng Kế toán – Tài chính', 'Phòng Kinh doanh', 'Phòng Marketing',
  'Phòng Kỹ thuật', 'Phòng Dự án', 'Phòng Kế hoạch – Đầu tư', 'Phòng Mua hàng – Vật tư', 'Phòng Công nghệ thông tin',
  'Phòng Pháp chế', 'Phòng Quản lý chất lượng (QA/QC)', 'Phòng An toàn – Môi trường', 'Phòng Sản xuất', 'Phòng Vận hành',
  'Phòng Thiết kế', 'Phòng Thi công', 'Phòng Chăm sóc khách hàng', 'Kho vận', 'Bộ phận Bảo vệ',
];

export function UserModal({ item, companies, departments, onClose, onSaved }) {
  const [f, setF] = useState(item ? { ...item, password: '' } : {
    employee_code: '', username: '', full_name: '', email: '', phone: '', position: '', role: 'employee',
    company_id: companies[0]?.id || '', department_id: '', is_active: true, password: '',
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  // Phân quyền ứng dụng / nhóm quyền
  const meta = useFetch(() => api.get('/account/access-meta'), []);
  const cur = useFetch(() => (item?.id ? api.get(`/account/users/${item.id}/access`) : Promise.resolve(null)), [item?.id]);
  const [acc, setAcc] = useState(null);
  if (!acc && meta.data && (!item?.id || cur.data)) {
    setAcc(cur.data ? { apps: cur.data.apps.map((a) => ({ code: a.code, access: a.access, is_admin: a.is_admin })), role_ids: cur.data.role_ids || [], group_ids: cur.data.group_ids } : emptyAccess(meta.data));
  }
  const depts = departments.filter((d) => String(d.company_id) === String(f.company_id));
  const [deptText, setDeptText] = useState(() => departments.find((d) => d.id === Number(item?.department_id))?.name || '');
  const created = useRef(null);
  const save = async () => {
    setErr('');
    const dt = deptText.replace(/\s+/g, ' ').trim();
    const match = depts.find((d) => d.name.toLowerCase() === dt.toLowerCase());
    const needDept = NEED_DEPT.includes(f.role);
    const body = {
      ...f,
      company_id: NEED_COMPANY.includes(f.role) && f.company_id ? Number(f.company_id) : null,
      department_id: needDept && match ? match.id : null,
      department_name: needDept && !match && dt ? dt : null,
      password: f.password || undefined,
    };
    setBusy(true);
    try {
      // đã tạo ở lần bấm Lưu trước (vd phân quyền lỗi) -> lần sau chỉ cập nhật, không tạo trùng
      const prev = item?.id || created.current;
      const id = prev || (await api.post('/users', body)).id;
      created.current = id;
      if (prev) await api.put(`/users/${prev}`, body);
      if (acc && f.role !== 'admin') {
        try { await api.put(`/account/users/${id}/access`, acc); } catch (e) { throw new Error(`Đã lưu tài khoản nhưng chưa lưu được phân quyền: ${e.message}`); }
      }
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={item ? `Sửa người dùng: ${item.full_name}` : 'Thêm người dùng'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Họ và tên" required><input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="Mã nhân viên" required hint="Có thể dùng số CCCD hoặc mã HRM"><input value={f.employee_code} onChange={(e) => set('employee_code', e.target.value)} /></Field>
        <Field label="Tên đăng nhập" required hint="Chữ không dấu, số, dấu . _ -"><input value={f.username} onChange={(e) => set('username', e.target.value)} /></Field>
        <Field label={item ? 'Mật khẩu mới' : 'Mật khẩu'} required={!item} hint={item ? 'Để trống nếu không đổi' : 'Tối thiểu 6 ký tự'}>
          <input type="text" value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Email"><input type="email" value={f.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Điện thoại"><input value={f.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Chức vụ"><input value={f.position || ''} onChange={(e) => set('position', e.target.value)} /></Field>
        <Field label="Vai trò trong hệ thống" required>
          <select value={f.role} onChange={(e) => set('role', e.target.value)}>
            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {NEED_COMPANY.includes(f.role) && (
          <Field label="Công ty" required>
            <select value={f.company_id || ''} onChange={(e) => { setF({ ...f, company_id: e.target.value, department_id: '' }); setDeptText(''); }}>
              <option value="">— Chọn —</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        {NEED_DEPT.includes(f.role) && (
          <Field label="Phòng ban" required
            hint={deptText.trim() && !depts.some((d) => d.name.toLowerCase() === deptText.trim().toLowerCase()) ? 'Phòng ban mới — sẽ tự tạo trong công ty này khi lưu' : 'Chọn trong danh sách hoặc gõ tên phòng ban mới'}>
            <input list="dept-options" value={deptText} placeholder="Chọn hoặc gõ tên phòng ban…" onChange={(e) => setDeptText(e.target.value)} />
            <datalist id="dept-options">
              {depts.map((d) => <option key={d.id} value={d.name}>Đã có</option>)}
              {STD_DEPTS.filter((n) => !depts.some((d) => d.name.toLowerCase() === n.toLowerCase())).map((n) => <option key={n} value={n}>Tiêu chuẩn</option>)}
            </datalist>
          </Field>
        )}
      </div>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Tài khoản đang hoạt động</label>
      <div className="info" style={{ margin: 0 }}><b>Quyền của vai trò "{ROLES[f.role]}":</b> {ROLE_INFO[f.role]}</div>
      <div className="acc-box">
        <h2 style={{ margin: '0 0 8px' }}>Phân quyền ứng dụng</h2>
        {meta.loading || (item?.id && cur.loading) ? <Loading /> : meta.error ? <div className="error">{meta.error}</div>
          : <AccessEditor meta={meta.data} value={acc} onChange={setAcc} role={f.role} />}
      </div>
    </Modal>
  );
}

/* ---------- Ai đang online ---------- */
const PAGES = [['/workplus', 'Work+'], ['/payables', 'Công nợ'], ['/suppliers', 'Nhà cung cấp'], ['/ai-tools', 'Tài khoản AI'], ['/dntt-templates', 'Mẫu ĐNTT'],
  ['/hrm', 'Nhân sự'], ['/office', 'Office'], ['/assets', 'Tài sản'], ['/sales', 'Bán hàng'], ['/chat', 'Tin nhắn'], ['/overview', 'Tổng quan công việc'],
  ['/tasks', 'Công việc'], ['/projects', 'Dự án'], ['/workload', 'Khối lượng công việc'], ['/work', 'Công việc'], ['/my-reports', 'Báo cáo của tôi'], ['/reports', 'Báo cáo'],
  ['/dept-reports', 'Báo cáo phòng ban'], ['/report-forms', 'Mẫu báo cáo'], ['/submission', 'Tình hình nộp'], ['/admin', 'Quản trị'], ['/account', 'Tài khoản & phân quyền'],
  ['/profile', 'Tài khoản của tôi'], ['/settings', 'Cài đặt giao diện']];
const VIEWS = { finance: 'Báo cáo tài chính', contracts: 'Hợp đồng mua / bán', flow: 'Quy trình', whatsapp: 'WhatsApp', 'wa-group': 'WhatsApp nhóm', projects: 'Dự án' };
function pageLabel(p) {
  if (!p) return '';
  const [path, q] = p.split('?');
  if (path === '/') return 'Bảng tin';
  const hit = PAGES.find(([x]) => path === x || path.startsWith(x + '/'));
  const view = new URLSearchParams(q || '').get('view');
  return hit ? `${hit[1]}${view && VIEWS[view] ? ` · ${VIEWS[view]}` : ''}` : path;
}
function deviceOf(ua) {
  if (!ua) return '';
  const dev = /iPad|Tablet/i.test(ua) ? 'Máy tính bảng' : /Mobile|Android|iPhone/i.test(ua) ? 'Điện thoại' : 'Máy tính';
  const os = /Windows/i.test(ua) ? 'Windows' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS' : /Android/i.test(ua) ? 'Android' : /Mac OS/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /Zalo/i.test(ua) ? 'Zalo' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [dev, os, br].filter(Boolean).join(' · ');
}

export default function AdminUsers() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ company_id: '', department_id: '', q: '', active: 'all' });
  const users = useFetch(() => api.get('/users' + qs(f)), [JSON.stringify(f)]);
  const [onlyOn, setOnlyOn] = useState(false);
  // tự cập nhật trạng thái online mỗi 30 giây (không hiện "đang tải")
  useEffect(() => {
    const t = setInterval(() => { api.get('/users' + qs(f)).then((d) => users.setData(d)).catch(() => {}); }, 30000);
    return () => clearInterval(t);
  }, [JSON.stringify(f)]); // eslint-disable-line react-hooks/exhaustive-deps
  const onlineN = (users.data || []).filter((u) => u.online).length;
  const shown = (users.data || []).filter((u) => !onlyOn || u.online);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const [edit, setEdit] = useState(null);

  return (
    <>
      <div className="page-head">
        <div><h1>Người dùng</h1><div className="sub">{users.data?.length ?? 0} tài khoản · <span className="online-dot" /><b>{onlineN}</b> người đang online <small className="muted">(hoạt động trong 5 phút, tự cập nhật 30 giây)</small></div></div>
        <button className="btn" disabled={!orgs.data} onClick={() => setEdit({})}><I n="plus" />Thêm người dùng</button>
      </div>
      <div className="card">
        <div className="filters">
          <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />
          <select value={f.active} onChange={(e) => setF({ ...f, active: e.target.value })}>
            <option value="all">Tất cả</option><option value="">Đang hoạt động</option>
          </select>
          <input placeholder="Tìm tên, mã, tài khoản…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} />Chỉ người đang online ({onlineN})</label>
        </div>
        {users.loading ? <Loading /> : !shown.length ? <Empty>{onlyOn ? 'Không có ai đang online' : undefined}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Họ tên</th><th>Mã NV</th><th>Tài khoản</th><th>Vai trò</th><th>Công ty / Phòng ban</th><th>Online</th><th>Thiết bị / IP</th><th>Đang xem</th><th>Trạng thái</th><th></th></tr></thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id}>
                    <td>{u.full_name}<br /><small>{u.position}</small></td>
                    <td>{u.employee_code}</td>
                    <td>{u.username}</td>
                    <td><Badge color={u.role === 'employee' ? 'gray' : 'blue'}>{u.role_label}</Badge></td>
                    <td>{u.department_name || '—'}<br /><small>{u.company_name || 'Tập đoàn'}</small></td>
                    <td className="nowrap" title={`Đăng nhập gần nhất: ${fmtDateTime(u.last_login_at) || 'chưa'}`}>
                      {u.online ? <><span className="online-dot" /><b style={{ color: '#15803d' }}>Đang online</b></>
                        : u.last_seen_at ? <><span className="online-dot off" /><span className="muted">{timeAgo(u.last_seen_at)}</span></> : <span className="muted">Chưa đăng nhập</span>}</td>
                    <td><small>{deviceOf(u.last_ua)}</small>{u.last_ip && <><br /><small className="muted">{u.last_ip}</small></>}</td>
                    <td><small>{u.online || u.last_page ? pageLabel(u.last_page) : ''}</small></td>
                    <td>{u.is_active ? <Badge color="green">Hoạt động</Badge> : <Badge color="red">Khóa</Badge>}</td>
                    <td><button className="link" onClick={() => setEdit(u)}>Sửa</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && orgs.data && (
        <UserModal item={edit.id ? edit : null} companies={orgs.data[0]} departments={orgs.data[1]}
          onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Đã lưu người dùng'); users.reload(); }} />
      )}
    </>
  );
}
