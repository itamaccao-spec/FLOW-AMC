import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth';

export default function Login() {
  const { user, login, verifyMfa } = useAuth();
  const nav = useNavigate();
  const saved = (() => { try { return localStorage.getItem('amc_remember_user') || ''; } catch { return ''; } })();
  const [f, setF] = useState({ username: saved, password: '', remember: !!saved });
  const [mfa, setMfa] = useState(null); // { mfa: 'verify'|'setup', ticket, qr?, secret? }
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;

  const run = async (fn) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await login(f.username, f.password, f.remember);
      try { if (f.remember) localStorage.setItem('amc_remember_user', f.username.trim()); else localStorage.removeItem('amc_remember_user'); } catch { /* bỏ qua */ }
      if (r) { setMfa(r); setCode(''); } else nav('/');
    });
  };
  const submitCode = (e) => {
    e.preventDefault();
    run(async () => {
      try { await verifyMfa(mfa.ticket, code, f.remember); nav('/'); } catch (ex) {
        if (/hết hạn|đăng nhập lại|khóa/i.test(ex.message)) setMfa(null);
        setCode('');
        throw ex;
      }
    });
  };

  const head = (
    <>
      <img className="login-full-logo" src="/logo-full.png" alt="AMACCAO" />
      <div>
        <h1>AMACCAO FLOW</h1>
        <p className="muted" style={{ textAlign: 'center', margin: '6px 0 0', letterSpacing: .5 }}>TẬP ĐOÀN AMACCAO</p>
      </div>
      {err && <div className="error">{err}</div>}
    </>
  );

  if (mfa) return (
    <div className="login-page">
      <form className="login-card" onSubmit={submitCode}>
        {head}
        {mfa.mfa === 'setup' ? (
          <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
            <b>Thiết lập xác thực 2 lớp (bắt buộc với tài khoản quản trị)</b>
            <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
              <li>Cài <b>Google Authenticator</b> hoặc <b>Microsoft Authenticator</b> trên điện thoại.</li>
              <li>Quét mã QR dưới đây (hoặc nhập khóa thủ công).</li>
              <li>Nhập mã 6 số ứng dụng hiển thị.</li>
            </ol>
            <div style={{ textAlign: 'center' }}><img src={mfa.qr} alt="QR" width={200} height={200} style={{ background: 'var(--card)', padding: 6, borderRadius: 8 }} /></div>
            <div style={{ textAlign: 'center' }}><small className="muted">Khóa: </small><code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{mfa.secret}</code></div>
          </div>
        ) : (
          <p style={{ margin: 0, textAlign: 'center' }}>Nhập mã 6 số trong ứng dụng xác thực trên điện thoại</p>
        )}
        <label className="field">
          <span className="field-label">Mã xác thực</span>
          <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required style={{ letterSpacing: 6, fontSize: 20, textAlign: 'center' }} />
        </label>
        <button className="btn" disabled={busy || code.length !== 6} style={{ justifyContent: 'center', padding: 11 }}>
          {busy ? 'Đang kiểm tra…' : 'Xác nhận'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => { setMfa(null); setErr(''); }} style={{ justifyContent: 'center' }}>Quay lại</button>
      </form>
    </div>
  );

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        {head}
        <label className="field">
          <span className="field-label">Tên đăng nhập</span>
          <input autoFocus={!saved} autoComplete="username" name="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required />
        </label>
        <label className="field">
          <span className="field-label">Mật khẩu</span>
          <input type="password" autoFocus={!!saved} autoComplete="current-password" name="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />
        </label>
        <label className="row" style={{ cursor: 'pointer', fontSize: 14 }}>
          <input type="checkbox" checked={f.remember} onChange={(e) => setF({ ...f, remember: e.target.checked })} />
          Ghi nhớ đăng nhập <small className="muted">(30 ngày, không dùng trên máy dùng chung)</small>
        </label>
        <button className="btn" disabled={busy} style={{ justifyContent: 'center', padding: 11 }}>
          {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </div>
  );
}
