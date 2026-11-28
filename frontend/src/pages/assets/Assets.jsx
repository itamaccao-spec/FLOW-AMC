/**
 * Quản lý tài sản / thiết bị: tổng quan, danh sách, cho mượn – trả, bảo trì, kiểm kê, loại tài sản, tem QR.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { api, qs, download, blobUrl } from '../../api';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, fileToBase64, MoneyInput } from '../../components/ui';
import { money, fmtDate, todayStr } from '../../constants';
import { ZoomCard } from '../../components/DashKit';
import I from '../../components/Icon';

const ST_COLOR = { ready: 'green', in_use: 'blue', lent: 'amber', repair: 'amber', broken: 'red', lost: 'red', disposed: 'gray' };
const ST_FILL = { ready: '#16a34a', in_use: '#2f80ed', lent: '#f59e0b', repair: '#e8772e', broken: '#d4382c', lost: '#9d2820', disposed: '#94a3b8' };
const useMeta = () => useFetch(() => api.get('/assets/meta'), []);
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }; // theo giờ máy, không lệch múi giờ

/** Thu nhỏ ảnh chụp từ điện thoại (≤1600px, JPEG) – nhẹ khi gửi & lưu, OCR vẫn đọc tốt */
function shrinkImage(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL('image/jpeg', 0.85); URL.revokeObjectURL(img.src);
      resolve({ url, content: url.split(',')[1], name: (file.name || 'anh').replace(/\.\w+$/, '') + '.jpg' });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- chọn người ---------- */
function UserPick({ users, value, onChange, placeholder = '— Bấm để chọn, gõ tên để tìm —' }) {
  // ô chọn dài tự có khung tìm kiếm (selectSearch.js) – gõ không dấu, theo từng chữ
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{placeholder}</option>
      {(users || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` – ${u.department_name}` : ''}{u.company_code ? ` (${u.company_code})` : ''}</option>)}
    </select>
  );
}

/* ---------- thêm / sửa tài sản ---------- */
function AssetForm({ asset, meta, onClose, onSaved }) {
  const toast = useToast();
  const comps = useFetch(() => api.get('/companies'), []);
  const users = useFetch(() => api.get('/users/directory'), []);
  const [f, setF] = useState(asset ? { ...asset, price: asset.price ?? '', photo: null } : { name: '', code: '', category_id: '', kind: 'unit', qty_total: 1, unit: 'cái', company_id: '', department_id: '', location: '', holder_id: null, serial: '', model: '', supplier: '', purchase_date: '', price: '', warranty_until: '', status: 'ready', note: '', photo: null });
  const depts = useFetch(() => (f.company_id ? api.get('/departments' + qs({ company_id: f.company_id })) : Promise.resolve([])), [f.company_id]);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const pickCat = (id) => { const c = meta.categories.find((x) => String(x.id) === String(id)); setF((s) => ({ ...s, category_id: id, ...(c && !asset ? { kind: c.kind } : {}) })); };
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, photo: f.photo ? { name: f.photo.name, content: await fileToBase64(f.photo) } : null };
      if (asset) await api.put(`/assets/${asset.id}`, body); else body.id = (await api.post('/assets', body)).id;
      toast(asset ? 'Đã lưu tài sản' : 'Đã thêm tài sản'); onSaved(body.id || asset.id);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const lentLock = asset?.kind === 'unit' && asset?.open_loans;
  return (
    <Modal wide title={asset ? `Sửa tài sản ${asset.code}` : 'Thêm tài sản'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !f.name} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button></>}>
      <div className="form-grid">
        <Field label="Tên tài sản" required><input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Laptop Dell Latitude 5440" autoFocus /></Field>
        <Field label="Loại"><select value={f.category_id || ''} onChange={(e) => pickCat(e.target.value)}><option value="">— Chọn loại —</option>{meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Mã tài sản" hint={asset ? '' : 'Bỏ trống để tự sinh theo loại (VD: LT-0001)'}><input value={f.code || ''} onChange={(e) => set('code', e.target.value)} /></Field>
        <Field label="Kiểu quản lý">
          <div className="seg">{Object.entries(meta.kinds).map(([k, l]) => <button key={k} type="button" className={f.kind === k ? 'active' : ''} disabled={!!asset?.open_loans} onClick={() => set('kind', k)}>{l}</button>)}</div>
        </Field>
        {f.kind === 'qty' && <><Field label="Tổng số lượng"><input type="number" min={0} value={f.qty_total} onChange={(e) => set('qty_total', e.target.value)} /></Field>
          <Field label="Đơn vị tính"><input value={f.unit} onChange={(e) => set('unit', e.target.value)} placeholder="cái, bộ, chiếc…" /></Field></>}
        <Field label="Công ty"><select value={f.company_id || ''} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })}><option value="">— Công ty của tôi —</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Phòng ban quản lý"><select value={f.department_id || ''} onChange={(e) => set('department_id', e.target.value)}><option value="">—</option>{(depts.data || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="Vị trí đặt"><input value={f.location || ''} onChange={(e) => set('location', e.target.value)} placeholder="Phòng IT, tủ kỹ thuật…" /></Field>
        <Field label="Người giữ / sử dụng thường xuyên"><UserPick users={users.data} value={f.holder_id} onChange={(v) => set('holder_id', v)} placeholder="— Không giao cho ai —" /></Field>
        {f.kind === 'unit' && <Field label="Serial"><input value={f.serial || ''} onChange={(e) => set('serial', e.target.value)} /></Field>}
        <Field label="Model / cấu hình"><input value={f.model || ''} onChange={(e) => set('model', e.target.value)} /></Field>
        <Field label="Nhà cung cấp"><input value={f.supplier || ''} onChange={(e) => set('supplier', e.target.value)} /></Field>
        <Field label="Ngày mua"><input type="date" value={f.purchase_date || ''} onChange={(e) => set('purchase_date', e.target.value)} /></Field>
        <Field label="Nguyên giá (đ)"><MoneyInput value={f.price} onChange={(v) => set('price', v)} /></Field>
        <Field label="Bảo hành đến"><input type="date" value={f.warranty_until || ''} onChange={(e) => set('warranty_until', e.target.value)} /></Field>
        <Field label="Trạng thái" hint={lentLock ? 'Đang cho mượn – trạng thái tự đổi khi nhận trả' : ''}>
          <select value={f.status} disabled={lentLock} onChange={(e) => set('status', e.target.value)}>{Object.entries(meta.status).filter(([k]) => k !== 'lent' || lentLock).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Ảnh">
          <input type="file" accept="image/*" capture="environment" onChange={(e) => set('photo', e.target.files[0] || null)} />
          {asset?.has_photo && !f.photo && <label className="row"><input type="checkbox" checked={!!f.remove_photo} onChange={(e) => set('remove_photo', e.target.checked)} /> Xóa ảnh hiện tại</label>}
        </Field>
      </div>
      <Field label="Ghi chú"><textarea value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></Field>
    </Modal>
  );
}

/* ---------- cho mượn / nhận trả ---------- */
function LendModal({ asset, onClose, onDone }) {
  const toast = useToast();
  const users = useFetch(() => api.get('/users/directory'), []);
  const [f, setF] = useState({ borrower_id: null, borrower_name: '', ext: true, qty: 1, lent_at: todayStr(), due_date: addDays(todayStr(), 7), purpose: '', cond_out: 'Bình thường' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const save = async () => {
    try { await api.post(`/assets/${asset.id}/lend`, { ...f, borrower_id: f.ext ? null : f.borrower_id, borrower_name: f.ext ? f.borrower_name : null }); toast('Đã ghi cho mượn'); onDone(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal title={`Cho mượn: ${asset.name} (${asset.code})`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={f.ext ? !f.borrower_name : !f.borrower_id} onClick={save}><I n="check" />Ghi cho mượn</button></>}>
      <div className="seg"><button type="button" className={f.ext ? 'active' : ''} onClick={() => set('ext', true)}><I n="plus" size={14} />Gõ tên mới</button><button type="button" className={!f.ext ? 'active' : ''} onClick={() => set('ext', false)}>Chọn người có sẵn</button></div>
      {f.ext ? <Field label="Tên người mượn" hint="Người chưa có tài khoản trong app"><input value={f.borrower_name} autoFocus onChange={(e) => set('borrower_name', e.target.value)} placeholder="Họ tên – đơn vị" /></Field>
        : <Field label="Người mượn" required><UserPick users={users.data} value={f.borrower_id} onChange={(v) => set('borrower_id', v)} /></Field>}
      <div className="form-grid">
        {asset.kind === 'qty' && <Field label={`Số lượng (còn ${asset.qty_available} ${asset.unit})`}><input type="number" min={1} max={asset.qty_available} value={f.qty} onChange={(e) => set('qty', e.target.value)} /></Field>}
        <Field label="Ngày mượn"><input type="date" value={f.lent_at} onChange={(e) => set('lent_at', e.target.value)} /></Field>
        <Field label="Hạn trả">
          <input type="date" value={f.due_date || ''} onChange={(e) => set('due_date', e.target.value)} />
          <div className="fin-qr" style={{ marginTop: 4 }}>{[[1, '1 ngày'], [3, '3 ngày'], [7, '1 tuần'], [30, '1 tháng']].map(([n, l]) => <button key={n} type="button" onClick={() => set('due_date', addDays(f.lent_at || todayStr(), n))}>{l}</button>)}<button type="button" onClick={() => set('due_date', '')}>Không hạn</button></div>
        </Field>
        <Field label="Tình trạng khi giao"><input value={f.cond_out} onChange={(e) => set('cond_out', e.target.value)} /></Field>
      </div>
      <Field label="Mục đích"><input value={f.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="VD: đi công tác, họp khách hàng…" /></Field>
    </Modal>
  );
}
function ReturnModal({ loan, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ returned_at: todayStr(), cond_in: 'Bình thường', return_note: '', status: 'ready' });
  const save = async () => { try { await api.post(`/assets/loans/${loan.id}/return`, f); toast('Đã nhận trả'); onDone(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal title={`Nhận trả: ${loan.name || ''} ${loan.code ? `(${loan.code})` : ''}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn btn-green" onClick={save}><I n="check" />Xác nhận đã trả</button></>}>
      <div className="info" style={{ margin: 0 }}>{loan.borrower || loan.borrower_full || loan.borrower_name} mượn {loan.qty > 1 ? `${loan.qty} ` : ''}từ {fmtDate(loan.lent_at)}{loan.due_date ? ` · hạn ${fmtDate(loan.due_date)}` : ''}{loan.cond_out ? ` · khi giao: ${loan.cond_out}` : ''}</div>
      <div className="form-grid">
        <Field label="Ngày trả"><input type="date" value={f.returned_at} onChange={(e) => setF({ ...f, returned_at: e.target.value })} /></Field>
        <Field label="Sau khi trả"><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="ready">Bình thường – sẵn sàng cho mượn</option><option value="repair">Cần sửa chữa</option><option value="broken">Hỏng</option><option value="lost">Mất (không trả được)</option></select></Field>
      </div>
      <Field label="Tình trạng khi nhận lại"><input value={f.cond_in} onChange={(e) => setF({ ...f, cond_in: e.target.value })} /></Field>
      <Field label="Ghi chú"><input value={f.return_note} onChange={(e) => setF({ ...f, return_note: e.target.value })} /></Field>
    </Modal>
  );
}
function MaintModal({ asset, meta, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ work_date: todayStr(), kind: 'repair', description: '', cost: '', vendor: '', set_status: '' });
  const save = async () => { try { await api.post(`/assets/${asset.id}/maintenance`, f); toast('Đã ghi sửa chữa / bảo trì'); onDone(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal title={`Sửa chữa / bảo trì: ${asset.code}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.description} onClick={save}>Lưu</button></>}>
      <div className="form-grid">
        <Field label="Ngày"><input type="date" value={f.work_date} onChange={(e) => setF({ ...f, work_date: e.target.value })} /></Field>
        <Field label="Loại công việc"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(meta.mkinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Chi phí (đ)"><MoneyInput value={f.cost} onChange={(v) => setF({ ...f, cost: v })} /></Field>
        <Field label="Đơn vị thực hiện"><input value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>
      </div>
      <Field label="Nội dung" required><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="VD: thay pin, vệ sinh quạt…" /></Field>
      <Field label="Cập nhật trạng thái tài sản"><select value={f.set_status} onChange={(e) => setF({ ...f, set_status: e.target.value })}>
        <option value="">Giữ nguyên</option><option value="repair">Đang sửa chữa</option><option value="ready">Đã sửa xong – sẵn sàng</option><option value="broken">Hỏng</option><option value="disposed">Thanh lý</option></select></Field>
    </Modal>
  );
}

/* ---------- tem QR ---------- */
export function AssetLabels() {
  const [sp] = useSearchParams();
  const ids = (sp.get('ids') || '').split(',').map(Number).filter(Boolean);
  const { data, loading, error } = useFetch(() => api.post('/assets/labels', { ids, base: window.location.origin }), [sp.get('ids')]);
  return (
    <div className="as-labels-page">
      <div className="page-head no-print"><div><h1>In tem QR ({ids.length})</h1><div className="sub">Khổ A4, 3 cột. Dán tem lên thiết bị – quét bằng điện thoại để mở thông tin, cho mượn / nhận trả nhanh.</div></div>
        <button className="btn" onClick={() => window.print()}><I n="print" />In tem</button></div>
      {error && <div className="error">{error}</div>}
      {loading ? <Loading /> : <div className="as-labels">{(data || []).map((x) => (
        <div key={x.id} className="as-label"><img src={x.qr} alt={x.code} /><div><b>{x.code}</b><span>{x.name}</span>{x.serial && <small>SN: {x.serial}</small>}<small>{x.company_name}</small></div></div>
      ))}</div>}
    </div>
  );
}

/* ---------- chi tiết tài sản (mở từ QR) ---------- */
export function AssetDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const meta = useMeta();
  const { data: a, loading, error, reload } = useFetch(() => api.get(`/assets/${id}`), [id]);
  const [modal, setModal] = useState(null);
  const [photo, setPhoto] = useState(null);
  useEffect(() => { let u; if (a?.has_photo) blobUrl(`/assets/${a.id}/photo`).then((x) => { u = x; setPhoto(x); }).catch(() => {}); return () => u && URL.revokeObjectURL(u); }, [a?.id, a?.updated_at]);
  if (loading || !meta.data) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const open = a.loans.filter((l) => !l.returned_at);
  const del = async () => { if (!confirm(`Xóa tài sản ${a.code}? Lịch sử mượn và sửa chữa cũng bị xóa.`)) return; try { await api.del(`/assets/${a.id}`); toast('Đã xóa'); nav('/assets?tab=list'); } catch (e) { toast(e.message, 'err'); } };
  const done = () => { setModal(null); reload(); };
  return (
    <>
      <div className="page-head">
        <div><Link to="/assets?tab=list" className="muted"><I n="left" size={14} />Danh sách tài sản</Link>
          <h1 style={{ marginTop: 4 }}>{a.name}</h1>
          <div className="sub">{a.code} · {a.category_name || 'Chưa phân loại'} · <Badge color={ST_COLOR[a.status]}>{a.status_label}</Badge></div></div>
        <div className="row">
          {a.can.lend && a.qty_available > 0 && <button className="btn" onClick={() => setModal({ t: 'lend' })}><I n="send" />Cho mượn</button>}
          {a.can.lend && open.length === 1 && <button className="btn btn-green" onClick={() => setModal({ t: 'return', loan: { ...open[0], name: a.name, code: a.code } })}><I n="check" />Nhận trả</button>}
          {a.can.edit && <button className="btn btn-ghost" onClick={() => setModal({ t: 'maint' })}><I n="settings" />Sửa chữa / bảo trì</button>}
          <Link className="btn btn-ghost" to={`/assets/labels?ids=${a.id}`}><I n="print" />Tem QR</Link>
          {a.can.edit && <button className="btn btn-ghost" onClick={() => setModal({ t: 'edit' })}><I n="pen" />Sửa</button>}
          {a.can.delete && <button className="btn btn-ghost" onClick={del}><I n="trash" /></button>}
        </div>
      </div>
      <div className="grid as-detail">
        <div className="card">
          <div className="as-info">
            {photo && <img className="as-photo" src={photo} alt={a.name} />}
            <dl className="kv">
              {a.kind === 'qty' ? <><dt>Số lượng</dt><dd><b>{a.qty_total}</b> {a.unit} · đang cho mượn {a.qty_lent} · <b style={{ color: 'var(--green)' }}>còn {a.qty_available}</b></dd></> : null}
              <dt>Công ty / phòng</dt><dd>{a.company_name || '—'}{a.department_name ? ` · ${a.department_name}` : ''}</dd>
              <dt>Vị trí</dt><dd>{a.location || '—'}</dd>
              <dt>Người giữ</dt><dd>{a.holder_name || '—'}</dd>
              {a.serial && <><dt>Serial</dt><dd>{a.serial}</dd></>}
              {a.model && <><dt>Model / cấu hình</dt><dd>{a.model}</dd></>}
              {a.supplier && <><dt>Nhà cung cấp</dt><dd>{a.supplier}</dd></>}
              <dt>Ngày mua</dt><dd>{fmtDate(a.purchase_date) || '—'}</dd>
              <dt>Nguyên giá</dt><dd>{a.price != null ? `${money(a.price)} đ` : '—'}</dd>
              <dt>Bảo hành đến</dt><dd>{a.warranty_until ? <span className={a.warranty_until < todayStr() ? 'muted' : ''}>{fmtDate(a.warranty_until)}{a.warranty_until < todayStr() ? ' (hết hạn)' : ''}</span> : '—'}</dd>
              {a.note && <><dt>Ghi chú</dt><dd className="pre">{a.note}</dd></>}
            </dl>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h2>Lịch sử mượn ({a.loans.length})</h2></div>
          {!a.loans.length ? <Empty>Chưa cho mượn lần nào</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Người mượn</th><th>Mượn</th><th>Hạn / trả</th><th>Tình trạng</th><th /></tr></thead>
              <tbody>{a.loans.map((l) => {
                const late = !l.returned_at && l.due_date && l.due_date < todayStr();
                return (
                  <tr key={l.id}>
                    <td><b>{l.borrower_full || l.borrower_name}</b>{l.qty > 1 && <small> · {l.qty} {a.unit}</small>}{l.purpose && <><br /><small className="muted">{l.purpose}</small></>}</td>
                    <td className="nowrap">{fmtDate(l.lent_at)}<br /><small className="muted">{l.lent_by_name}</small></td>
                    <td className="nowrap">{l.returned_at ? <>Đã trả {fmtDate(l.returned_at)}</> : <span className={late ? 'overdue' : ''}>{l.due_date ? `Hạn ${fmtDate(l.due_date)}` : 'Không hạn'}{late ? ' · quá hạn' : ''}</span>}</td>
                    <td><small>{l.cond_out && `Giao: ${l.cond_out}`}{l.cond_in && <><br />Nhận: {l.cond_in}</>}{l.return_note && <><br />{l.return_note}</>}</small></td>
                    <td>{!l.returned_at && a.can.lend && <button className="btn btn-sm btn-green" onClick={() => setModal({ t: 'return', loan: { ...l, name: a.name, code: a.code } })}>Nhận trả</button>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
          <div className="card-head" style={{ marginTop: 18 }}><h2>Sửa chữa / bảo trì ({a.maintenance.length})</h2></div>
          {!a.maintenance.length ? <Empty>Chưa có</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Ngày</th><th>Nội dung</th><th className="num">Chi phí</th></tr></thead>
              <tbody>{a.maintenance.map((m) => <tr key={m.id}><td className="nowrap">{fmtDate(m.work_date)}<br /><small className="muted">{meta.data.mkinds[m.kind]}</small></td><td>{m.description}{m.vendor && <><br /><small className="muted">{m.vendor}</small></>}</td><td className="num">{m.cost != null ? money(m.cost) : ''}</td></tr>)}</tbody>
            </table></div>
          )}
        </div>
      </div>
      {modal?.t === 'edit' && <AssetForm asset={a} meta={meta.data} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.t === 'lend' && <LendModal asset={a} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'return' && <ReturnModal loan={modal.loan} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'maint' && <MaintModal asset={a} meta={meta.data} onClose={() => setModal(null)} onDone={done} />}
    </>
  );
}

/* ---------- các tab ---------- */
function Overview({ go }) {
  const { data: d, loading } = useFetch(() => api.get('/assets/overview'), []);
  if (loading) return <Loading />;
  const st = d.by_status.filter((x) => x.n);
  return (
    <>
      <div className="grid grid-4">
        <div className="stat clickable" onClick={() => go('list', {})}><div className="stat-label">Tổng tài sản</div><div className="stat-value">{d.total.n}</div><div className="stat-sub">Nguyên giá {money(d.total.value)} đ</div></div>
        <div className="stat clickable" onClick={() => go('loans', { status: 'open' })}><div className="stat-label">Đang cho mượn</div><div className="stat-value" style={{ color: 'var(--amber)' }}>{d.lent}</div><div className="stat-sub">lượt chưa trả · xem danh sách ›</div></div>
        <div className="stat clickable" onClick={() => go('loans', { status: 'overdue' })}><div className="stat-label">Quá hạn trả</div><div className="stat-value" style={{ color: d.overdue.length ? 'var(--red)' : 'var(--green)' }}>{d.overdue.length}</div><div className="stat-sub">tự nhắc người mượn mỗi ngày</div></div>
        <div className="stat clickable" onClick={() => go('list', { status: 'repair' })}><div className="stat-label">Đang sửa / hỏng</div><div className="stat-value">{(d.by_status.find((x) => x.key === 'repair')?.n || 0) + (d.by_status.find((x) => x.key === 'broken')?.n || 0)}</div><div className="stat-sub">Sắp hết bảo hành (60 ngày): {d.warranty.length}</div></div>
      </div>
      <div className="grid grid-2 mt">
        <ZoomCard title="Theo trạng thái" hint="bấm để lọc" render={(h) => (
          <PieChart><Pie data={st} dataKey="n" nameKey="label" innerRadius={h * 0.2} outerRadius={h * 0.36} paddingAngle={2} label={({ label, n }) => `${label}: ${n}`} style={{ cursor: 'pointer' }} onClick={(e) => go('list', { status: e.payload?.key || e.key })}>
            {st.map((x) => <Cell key={x.key} fill={ST_FILL[x.key]} />)}</Pie><Tooltip /></PieChart>
        )} />
        <ZoomCard title="Theo loại tài sản" hint="bấm để lọc" height={Math.max(260, d.by_category.length * 30 + 40)} render={() => (
          <BarChart data={d.by_category} layout="vertical" margin={{ left: 10 }} style={{ cursor: 'pointer' }} onClick={(e) => e?.activePayload && go('list', { category_id: e.activePayload[0].payload.key || '' })}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="label" width={170} fontSize={12} />
            <Tooltip formatter={(v, n, p) => [p.payload.qty !== v ? `${v} mã · ${p.payload.qty} chiếc` : v, 'Tài sản']} /><Bar dataKey="n" fill="var(--primary)" radius={[0, 4, 4, 0]} /></BarChart>
        )} />
      </div>
      <div className="grid grid-2 mt">
        <div className="card" style={{ margin: 0 }}><div className="card-head"><h2>Quá hạn trả</h2></div>
          {!d.overdue.length ? <Empty>Không có thiết bị quá hạn</Empty> : <div className="table-wrap"><table><tbody>{d.overdue.map((l) => (
            <tr key={l.id}><td><Link to={`/assets/${l.asset_id}`}><b>{l.name}</b></Link><br /><small className="muted">{l.code}</small></td><td>{l.borrower}</td><td className="overdue nowrap">{fmtDate(l.due_date)}</td></tr>))}</tbody></table></div>}
        </div>
        <div className="card" style={{ margin: 0 }}><div className="card-head"><h2>Theo công ty</h2></div>
          <div className="table-wrap"><table><thead><tr><th>Công ty</th><th className="num">Số TS</th><th className="num">Nguyên giá</th></tr></thead><tbody>{d.by_company.map((c) => (
            <tr key={c.label} className="fin-click" onClick={() => go('list', { company_id: c.key || '' })}><td>{c.label}</td><td className="num">{c.n}</td><td className="num">{money(c.value)}</td></tr>))}</tbody></table></div>
        </div>
      </div>
    </>
  );
}

function List({ meta, f, setF }) {
  const nav = useNavigate();
  const toast = useToast();
  const comps = useFetch(() => api.get('/companies'), []);
  const { data, loading, reload } = useFetch(() => api.get('/assets' + qs(f)), [JSON.stringify(f)]);
  const [sel, setSel] = useState([]);
  const [modal, setModal] = useState(null);
  const file = useRef(null);
  const P = meta.perms;
  const imp = async (fl) => {
    try {
      const r = await api.post('/assets/import', { content: await fileToBase64(fl) });
      toast(`Đã nhập: ${r.created} mới, ${r.updated} cập nhật${r.errors.length ? ` · ${r.errors.length} dòng lỗi: ${r.errors.slice(0, 3).join('; ')}` : ''}`, r.errors.length ? 'err' : undefined);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const items = data?.items || [];
  return (
    <div className="card">
      <div className="filters">
        <input placeholder="Tìm mã, tên, serial, vị trí, người giữ…" value={f.q || ''} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select value={f.category_id || ''} onChange={(e) => setF({ ...f, category_id: e.target.value })}><option value="">Mọi loại</option>{meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={f.status || ''} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Mọi trạng thái</option><option value="available">Còn cho mượn được</option><option value="active">Đang dùng (trừ thanh lý / mất)</option>{Object.entries(meta.status).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {(comps.data || []).length > 1 && <select value={f.company_id || ''} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">Mọi công ty</option>{comps.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={f.mine === '1'} onChange={(e) => setF({ ...f, mine: e.target.checked ? '1' : '' })} />Tôi đang giữ / mượn</label>
      </div>
      <div className="row" style={{ marginBottom: 10 }}>
        {P.create && <button className="btn" onClick={() => setModal({ t: 'new' })}><I n="plus" />Thêm tài sản</button>}
        <button className="btn btn-ghost" onClick={() => download('/assets/export' + qs(f), `tai-san-${todayStr()}.xlsx`).catch((e) => toast(e.message, 'err'))}><I n="download" />Xuất Excel</button>
        {P.create && <><button className="btn btn-ghost" onClick={() => file.current?.click()}><I n="upload" />Nhập Excel</button>
          <button className="link" onClick={() => download('/assets/import-template', 'mau-nhap-tai-san.xlsx')}>Tải file mẫu nhập</button>
          <input ref={file} type="file" hidden accept=".xlsx" onChange={(e) => { if (e.target.files[0]) imp(e.target.files[0]); e.target.value = ''; }} /></>}
        {sel.length > 0 && <button className="btn btn-ghost right" onClick={() => nav(`/assets/labels?ids=${sel.join(',')}`)}><I n="print" />In tem QR ({sel.length})</button>}
      </div>
      {!P.create && <div className="info" style={{ margin: '0 0 10px' }}><I n="info" /> Tài khoản của bạn chưa có quyền <b>thêm / cho mượn</b> tài sản. Nhờ quản trị vào <b>Quản trị → Tài khoản & phân quyền → Phân quyền</b>, tick <b>Quản trị</b> ở ứng dụng Tài sản hoặc cấp ở mục <b>Quyền chức năng → Tài sản, thiết bị</b>.</div>}
      {loading ? <Loading /> : !items.length ? <Empty>Chưa có tài sản{P.create ? ' – bấm Thêm tài sản hoặc Nhập Excel' : ''}</Empty> : (
        <>
          <div className="row muted" style={{ marginBottom: 8, gap: 16, fontSize: 13 }}><span>{data.sum.total} tài sản</span><span>Nguyên giá {money(data.sum.value)} đ</span><span>Đang mượn {data.sum.lent}</span>{data.sum.overdue > 0 && <span className="overdue">Quá hạn {data.sum.overdue}</span>}</div>
          <div className="table-wrap"><table>
            <thead><tr><th><input type="checkbox" checked={sel.length === items.length} onChange={(e) => setSel(e.target.checked ? items.map((x) => x.id) : [])} title="Chọn để in tem QR" /></th><th>Mã</th><th>Tài sản</th><th>Loại</th><th>Đơn vị · vị trí</th><th>Người giữ / mượn</th><th>Còn</th><th>Trạng thái</th></tr></thead>
            <tbody>{items.map((a) => (
              <tr key={a.id} className="clickable" onClick={() => nav(`/assets/${a.id}`)}>
                <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.includes(a.id)} onChange={(e) => setSel(e.target.checked ? [...sel, a.id] : sel.filter((x) => x !== a.id))} /></td>
                <td className="nowrap"><b>{a.code}</b></td>
                <td>{a.name}{a.serial && <><br /><small className="muted">SN {a.serial}</small></>}</td>
                <td><small>{a.category_name}</small></td>
                <td><small>{a.company_name}{a.department_name ? ` · ${a.department_name}` : ''}{a.location ? <><br />{a.location}</> : ''}</small></td>
                <td><small>{a.holder_name}{a.borrowers && <><br /><span style={{ color: 'var(--amber)' }}>Mượn: {a.borrowers}</span></>}</small></td>
                <td className="nowrap">{a.kind === 'qty' ? <><b>{a.qty_available}</b>/{a.qty_total} <small>{a.unit}</small></> : (a.qty_available ? <Badge color="green">Sẵn</Badge> : '—')}</td>
                <td><Badge color={ST_COLOR[a.status]}>{a.status_label}</Badge>{a.overdue_loans > 0 && <><br /><small className="overdue">quá hạn trả</small></>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
      {modal?.t === 'new' && <AssetForm meta={meta} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); nav(`/assets/${id}`); }} />}
    </div>
  );
}

/** Ghi cho mượn nhanh: chọn tài sản có sẵn hoặc gõ thiết bị mới; công ty người mượn tự điền */
function QuickLend({ meta, onClose, onDone }) {
  const toast = useToast();
  const users = useFetch(() => api.get('/users/directory'), []);
  const comps = useFetch(() => api.get('/companies'), []);
  const av = useFetch(() => api.get('/assets?status=available'), []);
  const prev = useFetch(() => api.get('/assets/borrowers'), []);
  const [f, setF] = useState({ asset_id: '', isNew: true, name: '', category_id: '', kind: 'qty', qty_total: 1, unit: 'cái', serial: '',
    ext: true, borrower_id: null, borrower_name: '', borrower_company_id: '', borrower_company_name: '', qty: 1,
    lent_at: todayStr(), due_date: addDays(todayStr(), 7), purpose: '', cond_out: 'Bình thường' });
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState(null); // { url, content, name, reading, result }
  const camRef = useRef(null);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const asset = (av.data?.items || []).find((a) => String(a.id) === String(f.asset_id));
  const snap = async (file) => {
    if (!file) return;
    try {
      const im = await shrinkImage(file);
      setPhoto({ ...im, reading: true });
      setF((s) => ({ ...s, isNew: true }));
      const r = await api.post('/assets/photo-read', { content: im.content });
      setPhoto({ ...im, reading: false, result: r });
      setF((s) => ({ ...s, isNew: true, name: r.name || s.name || '', serial: r.serial || s.serial || '', model: r.model || s.model,
        ...(r.category_id ? { category_id: String(r.category_id) } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.unit ? { unit: r.unit } : {}),
        ...(r.count > 1 ? { qty_total: Math.max(r.count, Number(s.qty_total) || 1) } : {}), ...(r.note && s.cond_out === 'Bình thường' ? { cond_out: r.note } : {}) }));
    } catch (e) { setPhoto((p) => (p ? { ...p, reading: false, result: { found: false, error: e.message } } : null)); }
  };
  const isQty = f.isNew ? f.kind === 'qty' : asset?.kind === 'qty';
  const pickUser = (id) => { const u = (users.data || []).find((x) => x.id === id); setF((s) => ({ ...s, borrower_id: id, borrower_company_id: u?.company_id ? String(u.company_id) : s.borrower_company_id })); };
  const pickCat = (id) => set('category_id', id); // giữ kiểu quản lý đang chọn (mặc định: theo số lượng)
  const ok = (f.isNew ? f.name.trim() : f.asset_id) && (f.ext ? f.borrower_name.trim() : f.borrower_id);
  const save = async () => {
    setBusy(true);
    try {
      const body = {
        asset_id: f.isNew ? null : Number(f.asset_id),
        new_asset: f.isNew ? { name: f.name, category_id: f.category_id || null, kind: f.kind, qty_total: f.kind === 'qty' ? Math.max(Number(f.qty_total) || 1, Number(f.qty) || 1) : 1, unit: f.unit, serial: f.serial, model: f.model || null,
          photo: photo ? { name: photo.name, content: photo.content } : null } : null,
        borrower_id: f.ext ? null : f.borrower_id, borrower_name: f.ext ? f.borrower_name : null,
        borrower_company_id: f.borrower_company_id || null, borrower_company_name: f.ext && !f.borrower_company_id ? f.borrower_company_name : null,
        qty: isQty ? Number(f.qty) || 1 : 1, lent_at: f.lent_at, due_date: f.due_date || null, purpose: f.purpose, cond_out: f.cond_out,
      };
      const r = await api.post('/assets/loans', body);
      toast(`Đã ghi cho mượn${f.isNew ? ` – thêm thiết bị mới ${r.code}` : ''}`); onDone();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Ghi cho mượn thiết bị" onClose={onClose}
      footer={<>{!ok && <small className="muted" style={{ marginRight: 'auto' }}>Còn thiếu: {[!(f.isNew ? f.name.trim() : f.asset_id) && 'thiết bị', !(f.ext ? f.borrower_name.trim() : f.borrower_id) && (f.ext ? 'tên người mượn' : 'người mượn (bấm vào ô và chọn tên, hoặc "Gõ tên mới")')].filter(Boolean).join(', ')}</small>}
        <button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!ok || busy} onClick={save}><I n="check" />{busy ? 'Đang lưu…' : 'Ghi cho mượn'}</button></>}>
      <div className="ql-sec"><b>1. Tài sản</b>
        <div className="row">
          <button type="button" className="btn btn-sm ql-cam" onClick={() => camRef.current?.click()}><I n="camera" size={15} />Chụp ảnh</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { snap(e.target.files[0]); e.target.value = ''; }} />
          <div className="seg"><button type="button" className={f.isNew ? 'active' : ''} onClick={() => set('isNew', true)}><I n="plus" size={14} />Thiết bị mới</button><button type="button" className={!f.isNew ? 'active' : ''} onClick={() => set('isNew', false)}>Chọn thiết bị có sẵn</button></div>
        </div>
      </div>
      {photo && (
        <div className="ql-photo">
          <img src={photo.url} alt="Ảnh thiết bị" />
          <div>
            {photo.reading ? <span className="muted">Đang đọc chữ trên ảnh…</span>
              : photo.result?.found ? <><b style={{ color: 'var(--green)' }}>{photo.result.source === 'ai' ? '✓ AI nhận diện' : '✓ Đã đọc tem / nhãn'}: {photo.result.name}</b> – đã điền {[photo.result.name && 'tên', photo.result.serial && 'serial', photo.result.category && `loại ${photo.result.category}`, photo.result.kind && (photo.result.kind === 'qty' ? 'theo số lượng' : 'từng chiếc')].filter(Boolean).join(', ')}. Kiểm tra lại giúp.
                {photo.result.ai_error && <small className="muted"> (AI lỗi: {photo.result.ai_error} – đã dùng đọc chữ)</small>}
                {photo.result.source === 'ai' && <small className="muted"> · {photo.result.ai_key_name}{photo.result.remaining != null ? ` còn ~${photo.result.remaining} lượt hôm nay` : ''}</small>}
                {photo.result.existing && <div className="warn" style={{ margin: '6px 0 0' }}>Serial này đã có: <b>{photo.result.existing.code} – {photo.result.existing.name}</b>. <button type="button" className="link" onClick={() => setF((s) => ({ ...s, isNew: false, asset_id: String(photo.result.existing.id) }))}>Dùng thiết bị đó</button></div>}</>
                : <span>Không nhận ra thiết bị{photo.result?.error ? ` (${photo.result.error})` : ''}{photo.result?.ai_error ? ` – AI lỗi: ${photo.result.ai_error}` : ''} – <b>gõ tên thiết bị</b> giúp. Ảnh vẫn được lưu làm ảnh thiết bị.
                  {photo.result?.source === 'ocr' && !photo.result?.ai_error && <small className="muted"><br />Mẹo: quản trị kết nối Google Gemini (miễn phí) ở Quản trị → Cấu hình để app nhận ra cả đồ không có chữ.</small>}</span>}
            {photo.result?.text && <details><summary className="muted" style={{ cursor: 'pointer', fontSize: 12 }}>Chữ đọc được</summary><pre className="ql-ocr">{photo.result.text}</pre></details>}
            <div><button type="button" className="link" onClick={() => setPhoto(null)}>Bỏ ảnh</button> · <button type="button" className="link" onClick={() => camRef.current?.click()}>Chụp lại</button></div>
          </div>
        </div>
      )}
      {!f.isNew ? (
        <div className="form-grid">
          <Field label="Thiết bị còn cho mượn được" required hint={av.data && !av.data.items.length ? 'Chưa có thiết bị sẵn sàng – chọn "Thiết bị mới"' : 'Bấm vào ô rồi gõ tên / mã để tìm'}>
            <select value={f.asset_id} onChange={(e) => set('asset_id', e.target.value)}>
              <option value="">— Chọn thiết bị —</option>
              {meta.categories.map((c) => { const list = (av.data?.items || []).filter((a) => a.category_id === c.id); return list.length ? (
                <optgroup key={c.id} label={c.name}>{list.map((a) => <option key={a.id} value={a.id}>{a.code} – {a.name}{a.kind === 'qty' ? ` (còn ${a.qty_available} ${a.unit})` : ''}{a.serial ? ` · SN ${a.serial}` : ''}</option>)}</optgroup>) : null; })}
              {(av.data?.items || []).filter((a) => !a.category_id).map((a) => <option key={a.id} value={a.id}>{a.code} – {a.name}</option>)}
            </select>
          </Field>
          {asset && <Field label="Thông tin"><div className="muted" style={{ fontSize: 13, paddingTop: 6 }}>{asset.category_name || ''}{asset.location ? ` · ${asset.location}` : ''}{asset.company_name ? ` · ${asset.company_name}` : ''}</div></Field>}
        </div>
      ) : (
        <div className="form-grid">
          <Field label="Tên thiết bị" required><input autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Tô vít dẹt, Bút chiếu Logitech…" /></Field>
          <Field label="Loại"><select value={f.category_id} onChange={(e) => pickCat(e.target.value)}><option value="">— Chọn loại —</option>{meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Kiểu quản lý"><div className="seg">{['qty', 'unit'].map((k) => <button key={k} type="button" className={f.kind === k ? 'active' : ''} onClick={() => set('kind', k)}>{meta.kinds[k]}</button>)}</div></Field>
          {f.kind === 'qty' ? <Field label="Tổng số trong kho"><div className="row" style={{ flexWrap: 'nowrap' }}><input type="number" min={1} value={f.qty_total} onChange={(e) => set('qty_total', e.target.value)} /><input value={f.unit} onChange={(e) => set('unit', e.target.value)} style={{ maxWidth: 90 }} placeholder="ĐVT" /></div></Field>
            : <Field label="Serial (nếu có)"><input value={f.serial} onChange={(e) => set('serial', e.target.value)} /></Field>}
        </div>
      )}
      <div className="ql-sec"><b>2. Người mượn</b>
        <div className="seg"><button type="button" className={f.ext ? 'active' : ''} onClick={() => set('ext', true)}><I n="plus" size={14} />Gõ tên mới</button><button type="button" className={!f.ext ? 'active' : ''} onClick={() => set('ext', false)}>Chọn người có sẵn</button></div>
      </div>
      <div className="form-grid">
        {f.ext ? <Field label="Tên người mượn" required hint="Người chưa có tài khoản trong app (cộng tác viên, thợ, khách…). Tên đã gõ trước đây sẽ được gợi ý.">
            <input list="ql-borrowers" value={f.borrower_name} onChange={(e) => { const v = e.target.value; const o = (prev.data || []).find((x) => x.name === v); setF((s) => ({ ...s, borrower_name: v, ...(o ? { borrower_company_id: o.company_id ? String(o.company_id) : '', borrower_company_name: o.company_id ? '' : (o.company || '') } : {}) })); }} placeholder="Họ tên người mượn" />
            <datalist id="ql-borrowers">{(prev.data || []).map((x) => <option key={x.name} value={x.name}>{x.company || ''}</option>)}</datalist>
          </Field>
          : <Field label="Người mượn" required hint={'Không có trong danh sách? Bấm "Gõ tên mới"'}><UserPick users={users.data} value={f.borrower_id} onChange={pickUser} /></Field>}
        <Field label="Công ty" hint={!f.ext ? 'Tự điền theo nhân viên – sửa được' : 'Chọn trong danh sách hoặc gõ tên công ty ngoài'}>
          <select value={f.borrower_company_id} onChange={(e) => set('borrower_company_id', e.target.value)}>
            <option value="">{f.ext ? '— Công ty ngoài (gõ bên dưới) —' : '— Chọn công ty —'}</option>
            {(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {f.ext && !f.borrower_company_id && <input style={{ marginTop: 6 }} value={f.borrower_company_name} onChange={(e) => set('borrower_company_name', e.target.value)} placeholder="Tên công ty / đơn vị ngoài" />}
        </Field>
      </div>
      <div className="ql-sec"><b>3. Thời gian</b></div>
      <div className="form-grid">
        {isQty && <Field label={`Số lượng mượn${asset ? ` (còn ${asset.qty_available} ${asset.unit})` : ''}`}><input type="number" min={1} max={asset?.qty_available} value={f.qty} onChange={(e) => set('qty', e.target.value)} /></Field>}
        <Field label="Ngày mượn"><input type="date" value={f.lent_at} onChange={(e) => set('lent_at', e.target.value)} /></Field>
        <Field label="Hẹn ngày trả" hint="Có hẹn ngày trả thì app tự nhắc trước 1 ngày và nhắc hằng ngày khi quá hạn">
          <input type="date" value={f.due_date || ''} onChange={(e) => set('due_date', e.target.value)} />
          <div className="fin-qr" style={{ marginTop: 4 }}>{[[1, '1 ngày'], [3, '3 ngày'], [7, '1 tuần'], [30, '1 tháng']].map(([n, l]) => <button key={n} type="button" onClick={() => set('due_date', addDays(f.lent_at || todayStr(), n))}>{l}</button>)}<button type="button" className={!f.due_date ? 'on' : ''} onClick={() => set('due_date', '')}>Không hẹn</button></div>
        </Field>
        <Field label="Tình trạng khi giao"><input value={f.cond_out} onChange={(e) => set('cond_out', e.target.value)} /></Field>
      </div>
      <Field label="Mục đích / ghi chú"><input value={f.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="VD: đi công tác, sửa máy phòng kế toán…" /></Field>
    </Modal>
  );
}

/** Sửa lượt mượn */
function EditLoan({ loan, onClose, onDone }) {
  const toast = useToast();
  const users = useFetch(() => api.get('/users/directory'), []);
  const comps = useFetch(() => api.get('/companies'), []);
  const [f, setF] = useState({ ...loan, ext: !loan.borrower_id, borrower_name: loan.borrower_name || '', borrower_company_id: loan.borrower_company_id ? String(loan.borrower_company_id) : '',
    borrower_company_name: loan.borrower_company_name || '', due_date: loan.due_date || '', purpose: loan.purpose || '', cond_out: loan.cond_out || '', cond_in: loan.cond_in || '', returned_at: loan.returned_at || '' });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const save = async () => {
    try {
      await api.put(`/assets/loans/${loan.id}`, { ...f, borrower_id: f.ext ? null : f.borrower_id, borrower_name: f.ext ? f.borrower_name : null,
        borrower_company_id: f.borrower_company_id || null, borrower_company_name: f.ext && !f.borrower_company_id ? f.borrower_company_name : null, due_date: f.due_date || null, returned_at: f.returned_at || null });
      toast('Đã lưu'); onDone();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal wide title={`Sửa lượt mượn: ${loan.name} (${loan.code})`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={f.ext ? !f.borrower_name.trim() : !f.borrower_id} onClick={save}>Lưu</button></>}>
      <div className="seg"><button type="button" className={!f.ext ? 'active' : ''} onClick={() => set('ext', false)}>Chọn người có sẵn</button><button type="button" className={f.ext ? 'active' : ''} onClick={() => set('ext', true)}>Gõ tên</button></div>
      <div className="form-grid">
        {f.ext ? <Field label="Tên người mượn"><input value={f.borrower_name} onChange={(e) => set('borrower_name', e.target.value)} /></Field>
          : <Field label="Người mượn"><UserPick users={users.data} value={f.borrower_id} onChange={(id) => { const u = (users.data || []).find((x) => x.id === id); setF((s) => ({ ...s, borrower_id: id, borrower_company_id: u?.company_id ? String(u.company_id) : s.borrower_company_id })); }} /></Field>}
        <Field label="Công ty">
          <select value={f.borrower_company_id} onChange={(e) => set('borrower_company_id', e.target.value)}><option value="">{f.ext ? '— Công ty ngoài (gõ bên dưới) —' : '—'}</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          {f.ext && !f.borrower_company_id && <input style={{ marginTop: 6 }} value={f.borrower_company_name} onChange={(e) => set('borrower_company_name', e.target.value)} placeholder="Tên công ty / đơn vị ngoài" />}
        </Field>
        {loan.kind === 'qty' && <Field label={`Số lượng (${loan.unit})`}><input type="number" min={1} value={f.qty} onChange={(e) => set('qty', e.target.value)} /></Field>}
        <Field label="Ngày mượn"><input type="date" value={f.lent_at} onChange={(e) => set('lent_at', e.target.value)} /></Field>
        <Field label="Hẹn ngày trả"><input type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
        {loan.returned_at && <Field label="Ngày đã trả"><input type="date" value={f.returned_at} onChange={(e) => set('returned_at', e.target.value)} /></Field>}
        <Field label="Tình trạng khi giao"><input value={f.cond_out} onChange={(e) => set('cond_out', e.target.value)} /></Field>
        {loan.returned_at && <Field label="Tình trạng khi nhận lại"><input value={f.cond_in} onChange={(e) => set('cond_in', e.target.value)} /></Field>}
      </div>
      <Field label="Mục đích / ghi chú"><input value={f.purpose} onChange={(e) => set('purpose', e.target.value)} /></Field>
    </Modal>
  );
}

function Loans({ meta, f, setF }) {
  const comps = useFetch(() => api.get('/companies'), []);
  const { data, loading, reload } = useFetch(() => api.get('/assets/loans' + qs({ status: f.status || 'open', q: f.q, company_id: f.company_id })), [f.status, f.q, f.company_id]);
  const [ret, setRet] = useState(null);
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState(null);
  const toast = useToast();
  const rows = data || [];
  const tick = async (l, on) => {
    try {
      if (on) { await api.post(`/assets/loans/${l.id}/return`, {}); toast(`Đã trả: ${l.name} – chuyển sang "Đã trả"`); }
      else { if (!confirm(`Bỏ đánh dấu đã trả – chuyển "${l.name}" về đang mượn?`)) return; await api.post(`/assets/loans/${l.id}/unreturn`); toast('Đã chuyển về đang mượn'); }
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const del = async (l) => {
    if (!confirm(`Xóa lượt mượn "${l.name}" của ${l.borrower}?${!l.returned_at ? '\nThiết bị sẽ trở lại trạng thái sẵn sàng.' : ''}`)) return;
    try { await api.del(`/assets/loans/${l.id}`); toast('Đã xóa lượt mượn'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const late = rows.filter((l) => l.is_overdue).length;
  return (
    <div className="card">
      <div className="filters">
        <div className="seg">{[['open', 'Đang mượn'], ['overdue', 'Quá hạn'], ['returned', 'Đã trả'], ['all', 'Tất cả']].map(([k, l]) => <button key={k} type="button" className={(f.status || 'open') === k ? 'active' : ''} onClick={() => setF({ ...f, status: k })}>{l}</button>)}</div>
        <input placeholder="Tìm thiết bị, người mượn, công ty…" value={f.q || ''} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select style={{ maxWidth: 300 }} value={f.company_id || ''} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">Mọi công ty người mượn</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {meta.perms.lend && <button className="btn right" onClick={() => setAdd(true)}><I n="plus" />Ghi cho mượn</button>}
      </div>
      {!loading && rows.length > 0 && <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>{rows.length} lượt{late ? <> · <b className="overdue">{late} quá hạn</b></> : ''} · có hẹn ngày trả thì app tự nhắc người mượn khi sắp đến hạn và khi quá hạn</div>}
      {loading ? <Loading /> : !rows.length ? <Empty>Không có lượt mượn{meta.perms.lend ? ' – bấm "Ghi cho mượn" để thêm' : ''}</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th title="Tick khi người mượn đã trả">Đã trả</th><th>Tài sản</th><th>Người mượn</th><th>Công ty</th><th>Ngày mượn</th><th>Hẹn trả</th><th>Ngày trả</th><th /></tr></thead>
          <tbody>{rows.map((l) => (
            <tr key={l.id} className={l.is_overdue ? 'ql-late' : ''}>
              <td><label className={`ql-tick ${l.returned_at ? 'on' : ''} ${!l.can_edit ? 'dis' : ''}`} title={l.returned_at ? 'Bỏ tick nếu đánh dấu nhầm' : 'Tick khi người mượn đã trả – tự chuyển sang mục Đã trả'}>
                <input type="checkbox" className="paid-check" checked={!!l.returned_at} disabled={!l.can_edit} onChange={(e) => tick(l, e.target.checked)} /><span>Đã trả</span></label></td>
              <td><Link to={`/assets/${l.asset_id}`}><b>{l.name}</b></Link><br /><small className="muted">{l.code}{l.category_name ? ` · ${l.category_name}` : ''}{l.qty > 1 || l.kind === 'qty' ? ` · ${l.qty} ${l.unit}` : ''}</small></td>
              <td>{l.borrower}{l.borrower_department && <><br /><small className="muted">{l.borrower_department}</small></>}{l.purpose && <><br /><small className="muted">{l.purpose}</small></>}</td>
              <td><small>{l.borrower_company || '—'}</small></td>
              <td className="nowrap">{fmtDate(l.lent_at)}<br /><small className="muted">{l.lent_by_name}</small></td>
              <td className="nowrap">{l.due_date ? <span className={l.is_overdue ? 'overdue' : ''}>{fmtDate(l.due_date)}{l.is_overdue ? <><br /><small>quá {l.days_overdue} ngày</small></> : ''}</span> : <small className="muted">Không hẹn</small>}</td>
              <td className="nowrap">{l.returned_at ? <><Badge color="green">{fmtDate(l.returned_at)}</Badge>{l.cond_in && <><br /><small className="muted">{l.cond_in}</small></>}</> : <small className="muted">—</small>}</td>
              <td className="nowrap"><div className="ql-act">
                {l.can_return && <button className="btn btn-sm btn-ghost" title="Nhận trả kèm ghi tình trạng (hỏng / mất…)" onClick={() => setRet(l)}>Nhận trả…</button>}
                {l.can_edit && <><button className="icon-btn" title="Sửa" onClick={() => setEdit(l)}><I n="pen" size={15} /></button>
                  <button className="icon-btn" title="Xóa" onClick={() => del(l)}><I n="trash" size={15} /></button></>}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {ret && <ReturnModal loan={ret} onClose={() => setRet(null)} onDone={() => { setRet(null); reload(); }} />}
      {edit && <EditLoan loan={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {add && <QuickLend meta={meta} onClose={() => setAdd(false)} onDone={() => { setAdd(false); setF({ ...f, status: 'open' }); reload(); }} />}
    </div>
  );
}

function Maint({ meta }) {
  const { data, loading } = useFetch(() => api.get('/assets/maintenance'), []);
  const total = (data || []).reduce((s, m) => s + (Number(m.cost) || 0), 0);
  return (
    <div className="card">
      <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>Ghi sửa chữa: mở tài sản → <b>Sửa chữa / bảo trì</b>. Tổng chi phí: <b>{money(total)} đ</b></div>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có lần sửa chữa / bảo trì nào</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Ngày</th><th>Thiết bị</th><th>Nội dung</th><th>Đơn vị</th><th className="num">Chi phí</th></tr></thead>
          <tbody>{data.map((m) => (
            <tr key={m.id}><td className="nowrap">{fmtDate(m.work_date)}<br /><small className="muted">{meta.mkinds[m.kind]}</small></td>
              <td><Link to={`/assets/${m.asset_id}`}>{m.name}</Link><br /><small className="muted">{m.code}</small></td>
              <td>{m.description}</td><td><small>{m.vendor}</small></td><td className="num">{m.cost != null ? money(m.cost) : ''}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function AuditRun({ id, onBack }) {
  const toast = useToast();
  const { data, loading, reload, setData } = useFetch(() => api.get(`/assets/audits/${id}`), [id]);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('todo');
  if (loading && !data) return <Loading />;
  const items = data.items;
  const open = data.status === 'open';
  const mark = async (a, result) => {
    try {
      await api.post(`/assets/audits/${id}/check`, { asset_id: a.id, result, qty_found: a.kind === 'qty' ? a.qty_total - a.qty_lent : null });
      setData({ ...data, items: items.map((x) => (x.id === a.id ? { ...x, result: result || null } : x)) });
    } catch (e) { toast(e.message, 'err'); }
  };
  const close = async (apply) => { try { await api.post(`/assets/audits/${id}/close`, { apply }); toast('Đã khóa đợt kiểm kê'); reload(); } catch (e) { toast(e.message, 'err'); } };
  const cnt = { all: items.length, todo: items.filter((x) => !x.result).length, ok: items.filter((x) => x.result === 'ok').length, bad: items.filter((x) => x.result && x.result !== 'ok').length };
  const list = items.filter((x) => (only === 'all' || (only === 'todo' ? !x.result : only === 'ok' ? x.result === 'ok' : x.result && x.result !== 'ok')))
    .filter((x) => !q || `${x.code} ${x.name} ${x.location || ''} ${x.holder_name || ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card">
      <div className="card-head"><div><button className="link" onClick={onBack}>‹ Các đợt kiểm kê</button><h2 style={{ margin: '4px 0 0' }}>{data.name}</h2><small className="muted">{data.company_name || 'Toàn tập đoàn'} · {open ? 'đang kiểm' : 'đã khóa'}</small></div>
        {open && <div className="row"><button className="btn btn-ghost" onClick={() => close(false)}>Khóa đợt</button><button className="btn" onClick={() => confirm(`Khóa đợt và cập nhật ${cnt.bad} tài sản thiếu → "Mất", hỏng → "Hỏng"?`) && close(true)}>Khóa & cập nhật trạng thái</button></div>}</div>
      <div className="grid grid-4" style={{ marginBottom: 12 }}>
        {[['all', 'Tổng', ''], ['todo', 'Chưa kiểm', 'amber'], ['ok', 'Đủ / tốt', 'green'], ['bad', 'Thiếu / hỏng', 'red']].map(([k, l, t]) => (
          <div key={k} className={`stat clickable ${only === k ? 'as-on' : ''}`} onClick={() => setOnly(k)}><div className="stat-label">{l}</div><div className="stat-value" style={{ color: t ? `var(--${t})` : undefined }}>{cnt[k]}</div></div>))}
      </div>
      <input placeholder="Tìm mã (gõ / quét), tên, vị trí, người giữ…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
      <div className="table-wrap"><table>
        <thead><tr><th>Tài sản</th><th>Vị trí · người giữ</th><th>Sổ sách</th><th>Kết quả</th></tr></thead>
        <tbody>{list.map((a) => (
          <tr key={a.id}>
            <td><b>{a.code}</b> {a.name}<br /><small className="muted">{a.category_name}</small></td>
            <td><small>{a.department_name}{a.location ? ` · ${a.location}` : ''}{a.holder_name ? <><br />{a.holder_name}</> : ''}</small></td>
            <td className="nowrap"><small>{a.kind === 'qty' ? `${a.qty_total} ${a.unit}${a.qty_lent ? ` (mượn ${a.qty_lent})` : ''}` : (a.status === 'lent' ? 'Đang cho mượn' : '1')}</small></td>
            <td className="nowrap">{open ? (
              <div className="as-audit-btns">{[['ok', 'Đủ', 'green'], ['missing', 'Thiếu', 'red'], ['broken', 'Hỏng', 'amber']].map(([k, l, c]) => (
                <button key={k} type="button" className={`as-ab ${c} ${a.result === k ? 'on' : ''}`} onClick={() => mark(a, a.result === k ? '' : k)}>{l}</button>))}</div>
            ) : (a.result ? <Badge color={a.result === 'ok' ? 'green' : 'red'}>{{ ok: 'Đủ', missing: 'Thiếu', broken: 'Hỏng' }[a.result]}</Badge> : <small className="muted">Chưa kiểm</small>)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {!list.length && <Empty>Không có tài sản</Empty>}
    </div>
  );
}
function Audits() {
  const toast = useToast();
  const comps = useFetch(() => api.get('/companies'), []);
  const { data, loading, reload } = useFetch(() => api.get('/assets/audits'), []);
  const [cur, setCur] = useState(null);
  const [f, setF] = useState({ name: `Kiểm kê tài sản ${new Date().toLocaleDateString('vi-VN', { month: '2-digit', year: 'numeric' })}`, company_id: '' });
  if (cur) return <AuditRun id={cur} onBack={() => { setCur(null); reload(); }} />;
  const create = async () => { try { const r = await api.post('/assets/audits', f); setCur(r.id); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="card">
      <div className="filters">
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Tên đợt kiểm kê" />
        <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">Toàn bộ phạm vi của tôi</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <button className="btn" onClick={create}><I n="plus" />Tạo đợt kiểm kê</button>
      </div>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có đợt kiểm kê</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Đợt</th><th>Phạm vi</th><th>Ngày tạo</th><th className="num">Đã kiểm</th><th className="num">Thiếu / hỏng</th><th>Trạng thái</th></tr></thead>
          <tbody>{data.map((x) => (
            <tr key={x.id} className="clickable" onClick={() => setCur(x.id)}><td><b>{x.name}</b><br /><small className="muted">{x.created_by_name}</small></td><td>{x.company_name || 'Toàn tập đoàn'}</td>
              <td>{fmtDate(x.created_at)}</td><td className="num">{x.checked}</td><td className="num">{x.issues ? <b className="overdue">{x.issues}</b> : 0}</td>
              <td><Badge color={x.status === 'open' ? 'amber' : 'gray'}>{x.status === 'open' ? 'Đang kiểm' : 'Đã khóa'}</Badge></td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function Cats({ meta, reload }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', prefix: '', kind: 'unit' });
  const [ed, setEd] = useState(null);
  const run = async (fn, msg) => { try { await fn(); toast(msg); reload(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="card">
      {meta.perms.create && <div className="filters">
        <input placeholder="Tên loại mới (VD: Loa, Micro, Máy hàn…)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input placeholder="Tiền tố mã (VD: LOA)" value={f.prefix} maxLength={10} onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase() })} style={{ maxWidth: 160 }} />
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} style={{ maxWidth: 200 }}>{Object.entries(meta.kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn" disabled={!f.name} onClick={() => run(() => api.post('/assets/categories', { ...f, prefix: f.prefix || 'TS' }), 'Đã thêm loại').then(() => setF({ name: '', prefix: '', kind: 'unit' }))}><I n="plus" />Thêm loại</button>
      </div>}
      <div className="table-wrap"><table>
        <thead><tr><th>Loại tài sản</th><th>Tiền tố mã</th><th>Kiểu quản lý mặc định</th><th className="num">Số tài sản</th><th /></tr></thead>
        <tbody>{meta.categories.map((c) => (ed?.id === c.id ? (
          <tr key={c.id}><td><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></td><td><input value={ed.prefix} onChange={(e) => setEd({ ...ed, prefix: e.target.value.toUpperCase() })} /></td>
            <td><select value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}>{Object.entries(meta.kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td><td />
            <td className="nowrap"><button className="btn btn-sm" onClick={() => run(() => api.put(`/assets/categories/${c.id}`, ed), 'Đã lưu').then(() => setEd(null))}>Lưu</button> <button className="link" onClick={() => setEd(null)}>Hủy</button></td></tr>
        ) : (
          <tr key={c.id}><td><b>{c.name}</b></td><td>{c.prefix}-0001</td><td>{meta.kinds[c.kind]}</td><td className="num">{c.n}</td>
            <td className="nowrap">{meta.perms.edit && <button className="icon-btn" title="Sửa" onClick={() => setEd(c)}><I n="pen" size={15} /></button>}
              {meta.perms.delete && <button className="icon-btn" title="Xóa" onClick={() => confirm(`Xóa loại "${c.name}"?`) && run(() => api.del(`/assets/categories/${c.id}`), 'Đã xóa')}><I n="trash" size={15} /></button>}</td></tr>
        )))}</tbody>
      </table></div>
    </div>
  );
}

export default function Assets() {
  const [sp, setSp] = useSearchParams();
  const meta = useMeta();
  const P = meta.data?.perms || {};
  const tabs = useMemo(() => [['overview', 'Tổng quan', P.view && P.view !== 'own'], ['list', 'Danh sách tài sản', true], ['loans', 'Cho mượn – trả', true], ['maint', 'Sửa chữa / bảo trì', P.edit], ['audits', 'Kiểm kê', P.audit], ['cats', 'Loại tài sản', P.create || P.edit]].filter((x) => x[2]), [meta.data]);
  if (meta.loading) return <Loading />;
  if (meta.error) return <div className="error">{meta.error}</div>;
  const tab = tabs.some((t) => t[0] === sp.get('tab')) ? sp.get('tab') : tabs[0][0];
  const f = Object.fromEntries([...sp.entries()].filter(([k]) => k !== 'tab'));
  const setF = (x) => setSp({ tab, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== '' && v != null)) });
  const go = (t, x) => setSp({ tab: t, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== '' && v != null)) });
  return (
    <>
      <div className="page-head"><div><h1>Quản lý tài sản</h1><div className="sub">Thiết bị văn phòng, dụng cụ, cho mượn – trả, sửa chữa, kiểm kê. Quét tem QR trên thiết bị để mở nhanh.</div></div></div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k })}>{l}</button>)}</div>
      {tab === 'overview' && <Overview go={go} />}
      {tab === 'list' && <List meta={meta.data} f={f} setF={setF} />}
      {tab === 'loans' && <Loans meta={meta.data} f={f} setF={setF} />}
      {tab === 'maint' && <Maint meta={meta.data} />}
      {tab === 'audits' && <Audits />}
      {tab === 'cats' && <Cats meta={meta.data} reload={meta.reload} />}
    </>
  );
}
