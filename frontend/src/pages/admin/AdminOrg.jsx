import { useState } from 'react';
import { api } from '../../api';
import { useFetch, Loading, Modal, Field, Badge, useToast, Empty } from '../../components/ui';
import I from '../../components/Icon';

function CompanyModal({ item, onClose, onSaved }) {
  const [f, setF] = useState(item || { code: '', name: '', tax_code: '', address: '', is_active: true, sort_order: 0 });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      item?.id ? await api.put(`/companies/${item.id}`, f) : await api.post('/companies', f);
      onSaved();
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={item?.id ? 'Sửa công ty' : 'Thêm công ty'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Mã công ty" required><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Thứ tự hiển thị"><input type="number" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: e.target.value })} /></Field>
      </div>
      <Field label="Tên công ty" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Mã số thuế" hint="Dùng để khớp người mua khi nhập hóa đơn điện tử"><input value={f.tax_code || ''} onChange={(e) => setF({ ...f, tax_code: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Người đại diện (ký hợp đồng)"><input value={f.representative || ''} onChange={(e) => setF({ ...f, representative: e.target.value })} /></Field>
        <Field label="Chức vụ người đại diện"><input value={f.representative_title || ''} onChange={(e) => setF({ ...f, representative_title: e.target.value })} placeholder="Tổng Giám đốc" /></Field>
        <Field label="Điện thoại"><input value={f.phone || ''} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Số tài khoản"><input value={f.bank_account || ''} onChange={(e) => setF({ ...f, bank_account: e.target.value })} /></Field>
      </div>
      <Field label="Ngân hàng" hint="Tự điền vào hợp đồng mua / bán (Work+)"><input value={f.bank_name || ''} onChange={(e) => setF({ ...f, bank_name: e.target.value })} /></Field>
      <Field label="Địa chỉ"><input value={f.address || ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Đang hoạt động</label>
    </Modal>
  );
}

function DeptModal({ item, companies, onClose, onSaved }) {
  const [f, setF] = useState(item || { company_id: companies[0]?.id, code: '', name: '', is_active: true, sort_order: 0 });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      item?.id ? await api.put(`/departments/${item.id}`, f) : await api.post('/departments', f);
      onSaved();
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={item?.id ? 'Sửa phòng ban' : 'Thêm phòng ban'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <Field label="Thuộc công ty" required>
        <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: Number(e.target.value) })}>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <div className="form-grid">
        <Field label="Mã phòng" required><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Thứ tự hiển thị"><input type="number" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: e.target.value })} /></Field>
      </div>
      <Field label="Tên phòng ban" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <label className="row"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Đang hoạt động</label>
    </Modal>
  );
}

export default function AdminOrg() {
  const toast = useToast();
  const companies = useFetch(() => api.get('/companies'), []);
  const depts = useFetch(() => api.get('/departments'), []);
  const [editC, setEditC] = useState(null);
  const [editD, setEditD] = useState(null);
  const reload = () => { companies.reload(); depts.reload(); };
  const del = async (path, name) => {
    if (!confirm(`Xóa "${name}"?`)) return;
    try { await api.del(path); toast('Đã xóa'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  if (companies.loading || depts.loading) return <Loading />;

  return (
    <>
      <div className="page-head"><div><h1>Công ty & Phòng ban</h1><div className="sub">Cơ cấu tổ chức: Tập đoàn → Công ty → Phòng ban</div></div></div>
      <div className="card">
        <div className="card-head"><h2>Công ty thành viên</h2><button className="btn btn-sm" onClick={() => setEditC({})}><I n="plus" />Thêm công ty</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Mã</th><th>Tên công ty</th><th>MST</th><th className="num">Phòng ban</th><th className="num">Nhân sự</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {companies.data.map((c) => (
                <tr key={c.id}>
                  <td>{c.code}</td><td>{c.name}<br /><small>{c.address}</small></td><td>{c.tax_code || <span className="muted">—</span>}</td>
                  <td className="num">{c.department_count}</td><td className="num">{c.user_count}</td>
                  <td>{c.is_active ? <Badge color="green">Hoạt động</Badge> : <Badge>Ngừng</Badge>}</td>
                  <td className="num"><button className="link" onClick={() => setEditC(c)}>Sửa</button> · <button className="link" onClick={() => del(`/companies/${c.id}`, c.name)}>Xóa</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!companies.data.length && <Empty>Chưa có công ty</Empty>}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h2>Phòng ban</h2><button className="btn btn-sm" disabled={!companies.data.length} onClick={() => setEditD({})}><I n="plus" />Thêm phòng ban</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Công ty</th><th>Mã</th><th>Tên phòng ban</th><th>Trưởng phòng</th><th className="num">Nhân sự</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>
              {depts.data.map((d) => (
                <tr key={d.id}>
                  <td>{d.company_code}</td><td>{d.code}</td><td>{d.name}</td><td>{d.managers || <span className="muted">Chưa có</span>}</td>
                  <td className="num">{d.user_count}</td>
                  <td>{d.is_active ? <Badge color="green">Hoạt động</Badge> : <Badge>Ngừng</Badge>}</td>
                  <td className="num"><button className="link" onClick={() => setEditD(d)}>Sửa</button> · <button className="link" onClick={() => del(`/departments/${d.id}`, d.name)}>Xóa</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!depts.data.length && <Empty>Chưa có phòng ban</Empty>}
        </div>
      </div>
      {editC && <CompanyModal item={editC.id ? editC : null} onClose={() => setEditC(null)} onSaved={() => { setEditC(null); toast('Đã lưu'); reload(); }} />}
      {editD && <DeptModal item={editD.id ? editD : null} companies={companies.data} onClose={() => setEditD(null)} onSaved={() => { setEditD(null); toast('Đã lưu'); reload(); }} />}
    </>
  );
}
