import { useState } from 'react';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Field, useToast, useFetch, Loading } from '../../components/ui';
import { fmtDateTime } from '../../constants';
import I from '../../components/Icon';

export default function Profile() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ old_password: '', new_password: '', confirm: '' });
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (f.new_password !== f.confirm) return setErr('Mật khẩu nhập lại không khớp');
    try {
      await api.post('/auth/change-password', f);
      toast('Đã đổi mật khẩu');
      setF({ old_password: '', new_password: '', confirm: '' });
    } catch (ex) { setErr(ex.message); }
  };
  return (
    <>
      <div className="page-head"><h1>Tài khoản của tôi</h1></div>
      <div className="grid grid-2">
        <div className="card">
          <h2>Thông tin</h2>
          <dl className="kv">
            <dt>Họ tên</dt><dd>{user.full_name}</dd>
            <dt>Mã nhân viên</dt><dd>{user.employee_code}</dd>
            <dt>Tên đăng nhập</dt><dd>{user.username}</dd>
            <dt>Vai trò</dt><dd>{user.role_label}</dd>
            <dt>Chức vụ</dt><dd>{user.position || '—'}</dd>
            <dt>Công ty</dt><dd>{user.company_name || 'Tập đoàn'}</dd>
            <dt>Phòng ban</dt><dd>{user.department_name || '—'}</dd>
          </dl>
        </div>
        <form className="card" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2>Đổi mật khẩu</h2>
          {err && <div className="error">{err}</div>}
          <Field label="Mật khẩu hiện tại"><input type="password" value={f.old_password} onChange={(e) => setF({ ...f, old_password: e.target.value })} required /></Field>
          <Field label="Mật khẩu mới" hint="Tối thiểu 8 ký tự"><input type="password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required minLength={8} /></Field>
          <Field label="Nhập lại mật khẩu mới"><input type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></Field>
          <div><button className="btn">Đổi mật khẩu</button></div>
        </form>
      </div>
      <EmailNotify />
      <GmailConnect />
    </>
  );
}

/* ---------- Nhận thông báo qua email ---------- */
function EmailNotify() {
  const toast = useToast();
  const st = useFetch(() => api.get('/auth/email-notify'), []);
  const [f, setF] = useState(null);
  if (st.data && !f) setF({ email_notify: st.data.email_notify, email: st.data.email || '' });
  if (!f) return null;
  const save = async () => { try { await api.put('/auth/email-notify', f); toast('Đã lưu'); st.reload(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2><I n="bell" />Nhận thông báo qua email</h2>
      {!st.data.server_ready && <div className="warn-box">Máy chủ chưa cấu hình hộp thư gửi email – liên hệ quản trị.</div>}
      <div className="form-grid">
        <Field label="Email nhận thông báo"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ten@congty.vn" /></Field>
        <Field label="Gửi email khi">
          <select value={f.email_notify} onChange={(e) => setF({ ...f, email_notify: e.target.value })}>
            <option value="important">Việc quan trọng: được giao việc / nhiệm vụ, bị trả lại, chờ tôi duyệt, sắp / quá hạn</option>
            <option value="all">Mọi thông báo</option><option value="off">Không gửi email</option></select></Field>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn" onClick={save}>Lưu</button>
        {st.data.server_ready && <button className="btn btn-ghost" onClick={async () => { try { const r = await api.post('/auth/email-test', {}); toast(`Đã gửi email thử tới ${r.email}`); } catch (e) { toast(e.message, 'err'); } }}>Gửi email thử</button>}
      </div>
    </div>
  );
}

/* ---------- Kết nối email nhận hóa đơn: Gmail hoặc mail công ty (IMAP) ---------- */
const IMAP0 = { kind: 'imap', email: '', password: '', host: 'imap.hostvn.email', port: 993, folders: 'INBOX', insecure: false };
function GmailConnect() {
  const toast = useToast();
  const st = useFetch(() => api.get('/auth/gmail'), []);
  const [f, setF] = useState(IMAP0); // mặc định mail công ty
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [folders, setFolders] = useState(null); // thư mục trên máy chủ (sau khi kiểm tra)
  const g = st.data?.account;
  const run = async (k, fn, ok) => {
    setBusy(k); setErr('');
    try { const r = await fn(); if (r?.folders?.length) setFolders(r.folders); toast(ok); st.reload(); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const save = (e) => {
    e.preventDefault();
    const body = f.kind === 'imap' ? { ...f, port: Number(f.port) } : { kind: 'gmail', email: f.email, app_password: f.app_password };
    run('save', async () => { const r = await api.put('/auth/gmail', body); setEdit(false); return r; }, 'Đã kết nối email');
  };
  const startEdit = () => {
    setEdit(true); setErr('');
    setF(g?.kind === 'imap'
      ? { ...IMAP0, email: g.email, host: g.imap_host, port: g.imap_port || 993, folders: g.imap_folders || 'INBOX', insecure: !!g.tls_insecure }
      : { kind: 'gmail', email: g?.email || '', app_password: '' });
  };
  const setKind = (kind) => setF(kind === 'imap' ? { ...IMAP0, email: f.email.endsWith('@gmail.com') ? '' : f.email } : { kind: 'gmail', email: '', app_password: '' });
  const isImap = f.kind === 'imap';
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h2><I n="mail" />Kết nối email nhận hóa đơn</h2>{g && !edit && <span className="badge badge-green">Đã kết nối</span>}</div>
      <p className="muted" style={{ marginTop: 0 }}>Dùng để <b>đồng bộ hóa đơn điện tử</b> (file XML/PDF đính kèm email) từ hộp thư của bạn vào <b>Công nợ phải trả</b>. Dùng được <b>Gmail</b> hoặc <b>mail công ty</b> (@amaccao.vn – HostVN). App chỉ đọc thư, không gửi, không xóa.</p>
      {err && <div className="error">{err}</div>}
      {st.loading ? <Loading /> : g && !edit ? (
        <>
          <dl className="kv">
            <dt>Hộp thư</dt><dd><b>{g.email}</b> <small className="muted">({g.kind === 'imap' ? 'mail công ty' : 'Gmail'})</small></dd>
            {g.kind === 'imap' && <><dt>Máy chủ IMAP</dt><dd>{g.imap_host}:{g.imap_port}{g.tls_insecure ? ' (chấp nhận chứng chỉ không khớp tên)' : ''}</dd><dt>Thư mục quét</dt><dd>{g.imap_folders || 'INBOX'}</dd></>}
            <dt>Kiểm tra lần cuối</dt><dd>{fmtDateTime(g.verified_at) || '—'}</dd>
            <dt>Đồng bộ lần cuối</dt><dd>{fmtDateTime(g.last_sync_at) || 'Chưa đồng bộ'}</dd>
            {g.last_error && <><dt>Lỗi gần nhất</dt><dd className="overdue">{g.last_error}</dd></>}
          </dl>
          {folders && g.kind === 'imap' && <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Thư mục trên máy chủ: {folders.join(', ')}</div>}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => run('test', () => api.post('/auth/gmail/test', {}), 'Kết nối email hoạt động tốt')}><I n="check" />{busy === 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={startEdit}><I n="edit" />Sửa / đổi hộp thư</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => confirm('Ngắt kết nối email? Mật khẩu đã lưu sẽ bị xóa khỏi hệ thống.') && run('del', () => api.del('/auth/gmail'), 'Đã ngắt kết nối')}><I n="x" />Ngắt kết nối</button>
          </div>
        </>
      ) : (
        <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="seg">
            <button type="button" className={isImap ? 'active' : ''} onClick={() => setKind('imap')}>Mail công ty (@amaccao.vn)</button>
            <button type="button" className={!isImap ? 'active' : ''} onClick={() => setKind('gmail')}>Gmail</button>
          </div>
          {!isImap ? (
            <>
              <div className="info" style={{ margin: 0 }}>
                <b>Cách lấy Mật khẩu ứng dụng (1 lần, ~2 phút):</b>
                <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  <li>Vào <b>myaccount.google.com</b> → <b>Bảo mật</b> → bật <b>Xác minh 2 bước</b> (nếu chưa bật).</li>
                  <li>Mở <b>myaccount.google.com/apppasswords</b>, đặt tên "AMACCAO FLOW" → <b>Tạo</b> → chép 16 ký tự Google hiển thị.</li>
                  <li>Trong Gmail: <b>Cài đặt → Xem tất cả chế độ cài đặt → Chuyển tiếp và POP/IMAP → Bật IMAP</b> → Lưu.</li>
                </ol>
                <small>Đây không phải mật khẩu Gmail. Muốn thu hồi chỉ cần xóa nó ở trang apppasswords.</small>
              </div>
              <div className="form-grid">
                <Field label="Địa chỉ Gmail" required><input type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ten@gmail.com" required /></Field>
                <Field label="Mật khẩu ứng dụng (16 ký tự)" required><input type="password" autoComplete="new-password" value={f.app_password} onChange={(e) => setF({ ...f, app_password: e.target.value })} placeholder="xxxx xxxx xxxx xxxx" required /></Field>
              </div>
            </>
          ) : (
            <>
              <div className="info" style={{ margin: 0 }}>
                Dùng địa chỉ và <b>mật khẩu đăng nhập webmail</b> của bạn. Máy chủ IMAP: xem trong Outlook (<b>Tệp → Cài đặt tài khoản → chọn tài khoản → Thay đổi</b>, mục "Máy chủ thư đến") hoặc hỏi IT / HostVN.
                Mail @amaccao.vn (HostVN): <b>imap.hostvn.email</b>, cổng <b>993 (SSL)</b>.
              </div>
              <div className="form-grid">
                <Field label="Địa chỉ email" required><input type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ten@amaccao.vn" required /></Field>
                <Field label="Mật khẩu email" hint={g?.kind === 'imap' && g.email === f.email ? 'Để trống = giữ mật khẩu đã lưu' : undefined}>
                  <input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required={!(g?.kind === 'imap' && g.email === f.email)} /></Field>
                <Field label="Máy chủ IMAP" required><input value={f.host} onChange={(e) => setF({ ...f, host: e.target.value.trim() })} placeholder="imap.hostvn.email" required /></Field>
                <Field label="Cổng"><select value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })}><option value={993}>993 – SSL/TLS (khuyên dùng)</option><option value={143}>143 – STARTTLS</option></select></Field>
                <Field label="Thư mục quét" hint="Cách nhau dấu phẩy, vd: INBOX, Hoa don. Mặc định INBOX (Hộp thư đến)">
                  <input value={f.folders} onChange={(e) => setF({ ...f, folders: e.target.value })} placeholder="INBOX" /></Field>
              </div>
              {folders && <div className="muted" style={{ fontSize: 13 }}>Thư mục trên máy chủ: {folders.join(', ')}</div>}
              <label className="row"><input type="checkbox" checked={f.insecure} onChange={(e) => setF({ ...f, insecure: e.target.checked })} />
                Chấp nhận chứng chỉ SSL không khớp tên máy chủ <small className="muted">(chỉ tick khi báo lỗi chứng chỉ – hosting dùng chung hay gặp)</small></label>
            </>
          )}
          <div className="row">
            <button className="btn" disabled={!!busy}>{busy === 'save' ? 'Đang thử đăng nhập…' : 'Kết nối'}</button>
            {g && <button type="button" className="btn btn-ghost" onClick={() => { setEdit(false); setErr(''); }}>Hủy</button>}
          </div>
        </form>
      )}
    </div>
  );
}
