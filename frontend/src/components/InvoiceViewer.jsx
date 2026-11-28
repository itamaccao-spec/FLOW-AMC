/**
 * Xem hóa đơn đính kèm của khoản công nợ: PDF hiển thị ngay; nếu chỉ có XML thì dựng bản xem từ XML.
 * Có nút tải PDF / XML và đính kèm thêm file.
 */
import { useEffect, useRef, useState } from 'react';
import { api, blobUrl, download } from '../api';
import { Modal, Loading, useFetch, fileToBase64, useToast } from './ui';
import { money, fmtDate } from '../constants';
import I from './Icon';

const isPdf = (f) => f.mime === 'application/pdf' || /\.pdf$/i.test(f.name);
const isXml = (f) => /xml/.test(f.mime || '') || /\.xml$/i.test(f.name);

/** Bản xem hóa đơn dựng từ dữ liệu XML */
function XmlInvoice({ id }) {
  const { data: v, loading, error } = useFetch(() => api.get(`/payables/${id}/invoice-view`), [id]);
  if (loading) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const items = (v.items || []).filter((x) => x.kind !== '4');
  return (
    <div className="inv-sheet">
      <div className="inv-top">
        <div><h3>HÓA ĐƠN GIÁ TRỊ GIA TĂNG</h3><small>{v.from === 'xml' ? 'Bản xem dựng từ file XML hóa đơn điện tử' : 'Bản xem dựng từ dữ liệu đã lưu (chưa có file gốc)'}</small></div>
        <div className="inv-meta"><span>Ký hiệu: <b>{v.series || '—'}</b></span><span>Số: <b>{v.number || '—'}</b></span><span>Ngày: <b>{fmtDate(v.date)}</b></span></div>
      </div>
      <div className="inv-parties">
        {[['Đơn vị bán hàng', v.seller], ['Đơn vị mua hàng', v.buyer]].map(([t, x]) => (
          <div key={t}>
            <small>{t}</small>
            <b>{x?.name || '—'}</b>
            {x?.tax_code && <span>MST: {x.tax_code}</span>}
            {x?.address && <span>{x.address}</span>}
            {x?.bank_account && <span>STK: {x.bank_account}{x.bank_name ? ` – ${x.bank_name}` : ''}</span>}
          </div>
        ))}
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>#</th><th>Tên hàng hóa, dịch vụ</th><th>ĐVT</th><th className="num">SL</th><th className="num">Đơn giá</th><th className="num">Thành tiền</th><th>Thuế</th></tr></thead>
        <tbody>
          {items.map((x, i) => (
            <tr key={i}><td>{i + 1}</td><td>{x.name}</td><td>{x.unit}</td><td className="num">{x.qty ? x.qty.toLocaleString('vi-VN') : ''}</td>
              <td className="num">{x.price ? money(x.price) : ''}</td><td className="num">{x.amount ? money(x.amount) : ''}</td><td>{x.vat_rate}</td></tr>
          ))}
          {!items.length && <tr><td colSpan={7} className="muted">Không có chi tiết hàng hóa</td></tr>}
        </tbody>
      </table></div>
      <div className="inv-sum">
        {v.subtotal != null && <div><span>Cộng tiền hàng</span><b>{money(v.subtotal)}</b></div>}
        {v.vat != null && <div><span>Tiền thuế GTGT</span><b>{money(v.vat)}</b></div>}
        <div className="inv-total"><span>Tổng thanh toán</span><b>{money(v.total)} {v.currency && v.currency !== 'VND' ? v.currency : 'đ'}</b></div>
      </div>
      {v.lookup_code && <small className="muted">Mã tra cứu: {v.lookup_code}</small>}
    </div>
  );
}

export default function InvoiceViewer({ payable: p, canEdit, onClose, onChanged }) {
  const toast = useToast();
  const files = p.files || [];
  const pdfs = files.filter(isPdf);
  const xml = files.find(isXml);
  const [cur, setCur] = useState(pdfs[0] || null);
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState('');
  const inp = useRef(null);
  useEffect(() => {
    if (!cur) return undefined;
    let u = null; setUrl(null); setErr('');
    blobUrl(`/payables/attachments/${cur.id}`).then((x) => { u = x; setUrl(x); }).catch((e) => setErr(e.message));
    return () => u && URL.revokeObjectURL(u);
  }, [cur?.id]);
  const dl = (f) => download(`/payables/attachments/${f.id}?download=1`, f.name).catch((e) => toast(e.message, 'err'));
  const upload = async (list) => {
    try {
      const payload = await Promise.all([...list].map(async (f) => ({ name: f.name, content: await fileToBase64(f) })));
      await api.post(`/payables/${p.id}/attachments`, { files: payload });
      toast('Đã đính kèm hóa đơn'); onChanged?.(); onClose();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal wide title={`Hóa đơn ${p.doc_no || ''} – ${p.supplier_name}`} onClose={onClose}
      footer={<>
        {pdfs.map((f) => <button key={f.id} className="btn btn-ghost" onClick={() => dl(f)}><I n="download" />Tải PDF{pdfs.length > 1 ? ` (${f.name})` : ''}</button>)}
        {xml && <button className="btn btn-ghost" onClick={() => dl(xml)}><I n="download" />Tải XML</button>}
        {canEdit && <><button className="btn btn-ghost" onClick={() => inp.current?.click()}><I n="clip" />Đính kèm file</button>
          <input ref={inp} type="file" hidden multiple accept=".pdf,.xml,.zip,image/*" onChange={(e) => e.target.files.length && upload(e.target.files)} /></>}
        <button className="btn right" onClick={onClose}>Đóng</button>
      </>}>
      {pdfs.length > 1 && (
        <div className="fin-qr">{pdfs.map((f) => <button key={f.id} type="button" className={cur?.id === f.id ? 'on' : ''} onClick={() => setCur(f)}>{f.name}</button>)}</div>
      )}
      {cur ? (
        err ? <div className="error">{err}</div> : !url ? <Loading /> : <iframe className="inv-pdf" src={url} title={cur.name} />
      ) : <XmlInvoice id={p.id} />}
    </Modal>
  );
}

/** Ô "Hóa đơn" trong danh sách */
export function InvoiceCell({ p, onOpen }) {
  const files = p.files || [];
  const pdf = files.some(isPdf); const xml = files.some(isXml);
  if (!pdf && !xml) return <button type="button" className="inv-chip none" onClick={onOpen} title="Chưa có file hóa đơn – bấm để xem / đính kèm">Chưa có</button>;
  return (
    <button type="button" className="inv-chip" onClick={onOpen} title="Xem hóa đơn">
      {pdf && <b>PDF</b>}{xml && <b className="x">XML</b>}
    </button>
  );
}
