import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import PayAllSelect from '../../components/PayAllSelect';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, fileToBase64 } from '../../components/ui';
import { money } from '../../constants';
import { supplierShortName } from '../../supplierCode';
import I from '../../components/Icon';

function SupplierModal({ item, onClose, onSaved }) {
  const [f, setF] = useState(item || { code: '', name: '', tax_code: '', contact_name: '', phone: '', email: '', address: '', bank_account: '', bank_name: '', payment_terms_days: 30, note: '', is_active: true });
  const [err, setErr] = useState('');
  const [codeAuto, setCodeAuto] = useState(!item || !item.code || item.code === supplierShortName(item.name));
  const set = (k, v) => setF((s) => {
    const n = { ...s, [k]: v };
    if (k === 'name' && codeAuto) n.code = supplierShortName(v);
    return n;
  });
  const save = async () => {
    try { item ? await api.put(`/payables/suppliers/${item.id}`, f) : await api.post('/payables/suppliers', f); onSaved(); } catch (e) { setErr(e.message); }
  };
  const inp = (k) => <input value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} className={filled.includes(k) ? 'auto-filled' : ''} />;
  const [paste, setPaste] = useState('');
  const [filled, setFilled] = useState([]);
  const [info, setInfo] = useState(null);
  const [reading, setReading] = useState(false);
  const LABEL = { name: 'Tên', tax_code: 'MST', address: 'Địa chỉ', phone: 'ĐT', email: 'Email', contact_name: 'Liên hệ', bank_account: 'STK', bank_name: 'Ngân hàng', code: 'Mã' };
  const analyze = async (text, files = []) => {
    if (!text.trim() && !files.length) return;
    setReading(true); setErr('');
    try {
      const payload = await Promise.all(files.map(async (x) => ({ name: x.name || 'anh-dan.png', content: await fileToBase64(x) })));
      const r = await api.post('/payables/suppliers/parse', { text, files: payload });
      const keys = Object.keys(r.fields).filter((k) => k in LABEL);
      if (!keys.length) { setInfo({ warn: 'Không nhận ra thông tin nào — anh kiểm tra lại nội dung dán' }); return; }
      setF((s) => {
        const n = { ...s };
        keys.filter((k) => k !== 'code').forEach((k) => { n[k] = r.fields[k]; });
        if (codeAuto && n.name) n.code = supplierShortName(n.name);
        if (r.fields.account_holder && !n.note) n.note = `Chủ TK: ${r.fields.account_holder}`;
        return n;
      });
      setFilled(keys);
      setInfo({ keys, existing: !item && r.existing });
    } catch (e) { setErr(e.message); } finally { setReading(false); }
  };
  return (
    <Modal wide title={item ? 'Sửa nhà cung cấp' : 'Thêm nhà cung cấp'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="section-box" style={{ marginBottom: 12 }}>
        <b><I n="zap" />Dán nhanh thông tin</b> <small className="muted">— copy cả đoạn (email, Zalo, Word, Excel, chữ ký email, ảnh chụp…) rồi Ctrl+V vào ô dưới, app tự điền các ô</small>
        <textarea rows={3} style={{ width: '100%', marginTop: 6 }} value={paste} placeholder={'VD:\nCông ty TNHH ABC\nMST: 0101234567\nĐịa chỉ: …\nSTK: 123456789 tại Vietcombank CN Hà Nội'}
          onChange={(e) => setPaste(e.target.value)}
          onPaste={(e) => {
            const imgs = [...(e.clipboardData?.files || [])];
            if (imgs.length) { e.preventDefault(); analyze('', imgs); return; }
            const t = e.clipboardData.getData('text');
            setTimeout(() => analyze(t), 0);
          }} />
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={reading || !paste.trim()} onClick={() => analyze(paste)}>{reading ? 'Đang đọc…' : 'Nhận dạng'}</button>
          <label className="btn btn-ghost btn-sm"><I n="clip" />Chọn tệp / ảnh<input type="file" hidden multiple accept=".pdf,.xml,.zip,.docx,.xlsx,.txt,image/*" onChange={(e) => analyze('', [...e.target.files])} /></label>
          {info?.keys && <small className="ok-text"><I n="check" />Đã điền: {info.keys.map((k) => LABEL[k]).join(', ')} — anh kiểm tra lại rồi Lưu</small>}
          {info?.warn && <small className="overdue">{info.warn}</small>}
        </div>
        {info?.existing && <div className="warn mt">Đã có nhà cung cấp trùng MST/STK: <b>{info.existing.name}</b> — lưu tiếp sẽ báo trùng.</div>}
      </div>
      <div className="form-grid">
        <Field label="Mã NCC" hint={codeAuto ? 'Tự lấy theo tên công ty (bỏ CTCP/TNHH…)' : 'Đang nhập tay – xóa trống để tự lấy theo tên'}>
          <input value={f.code ?? ''} onChange={(e) => { setCodeAuto(!e.target.value); setF((s) => ({ ...s, code: e.target.value || supplierShortName(s.name) })); }} />
        </Field>
        <Field label="Mã số thuế" hint="Dùng để khớp khi nhập hóa đơn XML/Gmail">{inp('tax_code')}</Field>
      </div>
      <Field label="Tên nhà cung cấp" required>{inp('name')}</Field>
      <div className="form-grid">
        <Field label="Người liên hệ">{inp('contact_name')}</Field>
        <Field label="Điện thoại">{inp('phone')}</Field>
        <Field label="Email">{inp('email')}</Field>
        <Field label="Số ngày được nợ" hint="Hạn TT = ngày hóa đơn + số ngày này">
          <input type="number" min={0} max={365} value={f.payment_terms_days ?? ''} onChange={(e) => set('payment_terms_days', e.target.value)} />
        </Field>
        <Field label="Số tài khoản">{inp('bank_account')}</Field>
        <Field label="Ngân hàng">{inp('bank_name')}</Field>
      </div>
      <Field label="Địa chỉ">{inp('address')}</Field>
      <Field label="Ghi chú"><textarea rows={2} value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></Field>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Đang giao dịch</label>
    </Modal>
  );
}

export default function Suppliers() {
  const { user } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const { data, loading, reload } = useFetch(() => api.get('/payables/suppliers' + qs({ q, active: 'all' })), [q]);
  const [edit, setEdit] = useState(null);
  const isAdmin = user.role === 'admin' || !!user.perms?.payables?.edit;
  const del = async (s) => {
    if (!confirm(`Xóa nhà cung cấp "${s.name}"?`)) return;
    try {
      await api.del(`/payables/suppliers/${s.id}`);
      toast('Đã xóa nhà cung cấp'); reload();
    } catch (e) {
      if (e.status === 409) {
        const n = e.data?.payable_count;
        if (!confirm(`"${s.name}" đang có ${n} khoản công nợ.\n\nXóa luôn nhà cung cấp VÀ ${n} khoản công nợ này (kèm thanh toán, chứng từ, ĐNTT đã lập)?\nThao tác không hoàn tác được.`)) return;
        await api.del(`/payables/suppliers/${s.id}?force=1`);
        toast(`Đã xóa nhà cung cấp và ${n} khoản công nợ`); reload();
      } else toast(e.message, 'err');
    }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Nhà cung cấp</h1><div className="sub">Danh sách NCC và công nợ hiện tại</div></div>
        <div className="row"><PayAllSelect />{isAdmin && <button className="btn" onClick={() => setEdit({})}><I n="plus" />Thêm nhà cung cấp</button>}</div>
      </div>
      <div className="card">
        <div className="filters"><input placeholder="Tìm tên, mã, MST…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có nhà cung cấp</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mã</th><th>Tên nhà cung cấp</th><th>MST</th><th>Liên hệ</th><th>Tài khoản NH</th><th className="num">Được nợ</th><th className="num">Còn nợ</th><th className="num">Quá hạn</th><th></th></tr></thead>
            <tbody>{data.map((s) => (
              <tr key={s.id}>
                <td>{s.code}</td>
                <td><Link to={`/payables?tab=list&supplier_id=${s.id}`}>{s.name}</Link>{!s.is_active && <> <Badge>Ngừng</Badge></>}</td>
                <td>{s.tax_code}</td>
                <td><small>{s.contact_name}{s.phone ? ` · ${s.phone}` : ''}{s.email ? <><br />{s.email}</> : ''}</small></td>
                <td><small>{s.bank_account}{s.bank_name ? <><br />{s.bank_name}</> : ''}</small></td>
                <td className="num">{s.payment_terms_days != null ? `${s.payment_terms_days} ngày` : <span className="muted">mặc định</span>}</td>
                <td className="num"><b>{s.remaining ? money(s.remaining) : '—'}</b></td>
                <td className={`num ${s.overdue > 0 ? 'overdue' : ''}`}>{s.overdue > 0 ? money(s.overdue) : '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{isAdmin && <><button className="link" onClick={() => setEdit(s)}>Sửa</button>{' · '}<button className="link" style={{ color: 'var(--red)' }} onClick={() => del(s)}>Xóa</button></>}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && <SupplierModal item={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Đã lưu'); reload(); }} />}
    </>
  );
}
