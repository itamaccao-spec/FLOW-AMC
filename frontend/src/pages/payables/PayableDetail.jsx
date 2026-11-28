import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, blobUrl } from '../../api';
import { useFetch, Loading, StatusBadge, Progress, useToast, Badge } from '../../components/ui';
import { PAYABLE_STATUS, PAY_METHOD, PAYABLE_SOURCE, money, fmtDate, fmtDateTime } from '../../constants';
import { PayableFormModal, PaymentModal, DnttModal, FilePicker, filesToPayload } from './PayableModals';
import I from '../../components/Icon';

function Attachments({ p, reload, toast }) {
  const [urls, setUrls] = useState({});
  const [adding, setAdding] = useState([]);
  const [busy, setBusy] = useState(false);
  const imgs = (p.attachments || []).filter((a) => /^image\//.test(a.mime));
  useEffect(() => {
    let alive = true;
    const made = [];
    Promise.all(imgs.map(async (a) => [a.id, await blobUrl(`/payables/attachments/${a.id}`).catch(() => null)]))
      .then((pairs) => { if (alive) { pairs.forEach(([, u]) => u && made.push(u)); setUrls(Object.fromEntries(pairs)); } });
    return () => { alive = false; made.forEach(URL.revokeObjectURL); };
  }, [p.attachments]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (a) => window.open(await blobUrl(`/payables/attachments/${a.id}`), '_blank');
  const upload = async () => {
    setBusy(true);
    try { await api.post(`/payables/${p.id}/attachments`, { files: await filesToPayload(adding) }); setAdding([]); toast('Đã thêm chứng từ'); reload(); }
    catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="card-head"><h2>Chứng từ kèm theo ({(p.attachments || []).length})</h2></div>
      {(p.attachments || []).length > 0 ? (
        <div className="file-list" style={{ marginTop: 0, marginBottom: 12 }}>
          {p.attachments.map((a) => (
            <div key={a.id} className="file-item" title={a.file_name}>
              <a href="#" onClick={(e) => { e.preventDefault(); open(a); }}>
                {urls[a.id] ? <img src={urls[a.id]} alt="" /> : <div className="file-ico">{(a.file_name.split('.').pop() || '').toUpperCase().slice(0, 4)}</div>}
                <small>{a.file_name}</small>
              </a>
              {p.can_edit && <button type="button" className="file-x" onClick={async () => {
                if (!confirm(`Xóa chứng từ "${a.file_name}"?`)) return;
                await api.del(`/payables/attachments/${a.id}`); reload();
              }}><I n="x" /></button>}
            </div>
          ))}
        </div>
      ) : <p className="muted" style={{ marginTop: 0 }}>Chưa có chứng từ – thêm ảnh hóa đơn, phiếu đề nghị, biên bản giao hàng…</p>}
      {p.can_edit && (
        <>
          <FilePicker files={adding} setFiles={setAdding} hint="Ảnh, PDF, Excel, XML… (Ctrl+V để dán ảnh chụp màn hình)" />
          {adding.length > 0 && <div className="row mt"><button className="btn" disabled={busy} onClick={upload}>{busy ? 'Đang tải lên…' : `Lưu ${adding.length} tệp`}</button></div>}
        </>
      )}
    </div>
  );
}

export default function PayableDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: p, loading, error, reload } = useFetch(() => api.get(`/payables/${id}`), [id]);
  const [sp, setSp] = useSearchParams();
  const [modal, setModal] = useState(sp.get('dntt') ? 'dntt' : null);
  const initialAmount = sp.get('dntt') ? Number(sp.get('dntt')) : null;

  const act = async (fn, msg) => {
    try { await fn(); toast(msg); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  if (loading) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const open = ['unpaid', 'partial'].includes(p.status);
  const pct = Math.round((p.paid_amount / p.amount) * 100);
  const gmailLink = p.source === 'gmail' && p.source_ref
    ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(p.source_ref.replace(/[<>]/g, ''))}` : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{p.description}</h1>
          <div className="sub"><Link to={`/payables?tab=list&supplier_id=${p.supplier_id}`}>{p.supplier_name}</Link> → {p.company_name}</div>
        </div>
        <div className="row">
          <StatusBadge map={PAYABLE_STATUS} value={p.status} />
          {p.can_edit && open && <button className="btn" onClick={() => setModal('dntt')}><I n="print" />Lập ĐNTT</button>}
          {p.can_edit && open && <button className="btn btn-green" onClick={() => setModal('pay')}><I n="plus" />Ghi thanh toán</button>}
          {p.can_edit && p.status !== 'cancelled' && <button className="btn btn-ghost" onClick={() => setModal('edit')}>Sửa</button>}
          {p.can_edit && open && <button className="btn btn-ghost" onClick={() => confirm('Hủy khoản công nợ này?') && act(() => api.post(`/payables/${p.id}/cancel`), 'Đã hủy')}>Hủy</button>}
          {p.can_edit && p.status === 'cancelled' && <button className="btn btn-ghost" onClick={() => act(() => api.post(`/payables/${p.id}/cancel`, { restore: true }), 'Đã khôi phục')}>Khôi phục</button>}
          {p.can_edit && p.paid_amount === 0 && <button className="btn btn-red" onClick={async () => {
            if (!confirm('Xóa khoản công nợ này?')) return;
            try { await api.del(`/payables/${p.id}`); toast('Đã xóa'); nav('/payables?tab=list'); } catch (e) { toast(e.message, 'err'); }
          }}>Xóa</button>}
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="stat-label">Phải trả</div><div className="stat-value">{money(p.amount)}</div><div className="stat-sub">{p.vat_amount ? `gồm VAT ${money(p.vat_amount)}` : 'VNĐ'}</div></div>
        <div className="stat stat-green"><div className="stat-label">Đã trả</div><div className="stat-value">{money(p.paid_amount)}</div><div className="stat-sub">{p.payments.length} đợt</div></div>
        <div className={`stat ${open ? 'stat-red' : ''}`}><div className="stat-label">Còn nợ</div><div className="stat-value">{open ? money(p.remaining) : 0}</div><div className="stat-sub"><Progress value={pct} /></div></div>
        <div className={`stat ${p.is_overdue ? 'stat-red' : ''}`}><div className="stat-label">Hạn thanh toán</div><div className="stat-value" style={{ fontSize: 22 }}>{fmtDate(p.due_date) || '—'}</div>
          <div className="stat-sub">{p.is_overdue ? <span className="overdue">Quá hạn {p.days_overdue} ngày</span> : open && p.days_overdue != null ? `Còn ${-p.days_overdue} ngày` : ''}</div></div>
      </div>

      <div className="grid detail-grid">
        <div>
          <div className="card">
            <div className="card-head"><h2>Lịch sử thanh toán</h2></div>
            {p.payments.length ? (
              <div className="table-wrap"><table>
                <thead><tr><th>Ngày</th><th className="num">Số tiền</th><th>Hình thức</th><th>Số UNC/Phiếu chi</th><th>Ghi chú</th><th>Người nhập</th>{p.can_edit && <th></th>}</tr></thead>
                <tbody>{p.payments.map((x) => (
                  <tr key={x.id}>
                    <td>{fmtDate(x.pay_date)}</td><td className="num"><b>{money(x.amount)}</b></td><td>{PAY_METHOD[x.method]}</td>
                    <td>{x.reference}</td><td>{x.note}</td><td><small>{x.created_by_name}<br />{fmtDateTime(x.created_at)}</small></td>
                    {p.can_edit && <td><button className="link" onClick={() => confirm('Xóa đợt thanh toán này?') && act(() => api.del(`/payables/payments/${x.id}`), 'Đã xóa đợt thanh toán')}>Xóa</button></td>}
                  </tr>))}
                </tbody>
              </table></div>
            ) : <div className="empty">Chưa thanh toán đợt nào</div>}
          </div>
          <Attachments p={p} reload={reload} toast={toast} />
          {p.requests?.length > 0 && (
            <div className="card">
              <h2>Đề nghị chuyển khoản đã lập</h2>
              <div className="table-wrap"><table>
                <thead><tr><th>Ngày lập</th><th className="num">Số tiền đề nghị</th><th>Nội dung</th><th>Người đề nghị</th></tr></thead>
                <tbody>{p.requests.map((r) => (
                  <tr key={r.id}><td>{fmtDateTime(r.created_at)}</td><td className="num">{money(r.amount)}</td><td>{r.content}</td><td>{r.requester}</td></tr>))}
                </tbody>
              </table></div>
            </div>
          )}
          {p.items?.length > 0 && (
            <div className="card">
              <h2>Hàng hóa / dịch vụ trên hóa đơn</h2>
              <div className="table-wrap"><table>
                <thead><tr><th>#</th><th>Tên hàng hóa, dịch vụ</th><th>ĐVT</th><th className="num">SL</th><th className="num">Đơn giá</th><th className="num">Thành tiền</th><th>Thuế</th></tr></thead>
                <tbody>{p.items.map((it, i) => (
                  <tr key={i}><td className="muted">{i + 1}</td><td>{it.name}</td><td>{it.unit}</td><td className="num">{it.qty || ''}</td>
                    <td className="num">{it.price ? money(it.price) : ''}</td><td className="num">{it.amount ? money(it.amount) : ''}</td><td>{it.vat_rate}</td></tr>))}
                </tbody>
              </table></div>
            </div>
          )}
        </div>
        <div>
          <div className="card">
            <h2>Thông tin</h2>
            <dl className="kv" style={{ gridTemplateColumns: '120px 1fr' }}>
              <dt>Nhà cung cấp</dt><dd>{p.supplier_name}</dd>
              <dt>Công ty nợ</dt><dd>{p.company_name}</dd>
              {p.department_name && <><dt>Phòng ban</dt><dd>{p.department_name}</dd></>}
              <dt>Số HĐ</dt><dd>{p.doc_no || '—'}</dd>
              <dt>Ngày HĐ</dt><dd>{fmtDate(p.invoice_date) || '—'}</dd>
              {p.lookup_code && <><dt>Mã tra cứu</dt><dd style={{ wordBreak: 'break-all' }}>{p.lookup_code}</dd></>}
              <dt>Nguồn</dt><dd><Badge color="blue">{PAYABLE_SOURCE[p.source]}</Badge>{gmailLink && <> <a href={gmailLink} target="_blank" rel="noreferrer">Mở email gốc <I n="external" size={13} /></a></>}</dd>
              {p.note && <><dt>Ghi chú</dt><dd className="pre">{p.note}</dd></>}
              <dt>Tạo lúc</dt><dd>{fmtDateTime(p.created_at)}</dd>
            </dl>
          </div>
        </div>
      </div>
      {modal === 'pay' && <PaymentModal payable={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã ghi nhận thanh toán'); reload(); }} />}
      {modal === 'dntt' && <DnttModal payable={p} initialAmount={initialAmount} onClose={() => { setModal(null); if (sp.get('dntt')) setSp({}); }} onDone={() => { toast('Đã tạo Giấy đề nghị chuyển khoản'); reload(); }} />}
      {modal === 'edit' && <PayableFormModal item={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Đã cập nhật'); reload(); }} />}
    </>
  );
}
