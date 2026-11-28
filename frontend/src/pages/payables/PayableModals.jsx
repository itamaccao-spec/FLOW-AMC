import { useState, useEffect, useRef, useCallback } from 'react';
import { api, downloadPost } from '../../api';
import { Link } from 'react-router-dom';
import { Modal, Field, MoneyInput, useFetch, Badge, fileToBase64 } from '../../components/ui';
import { money, todayStr, PAY_METHOD, fmtDateTime, fmtDate } from '../../constants';
import I from '../../components/Icon';

const fileToBase64Many = (files) => Promise.all(files.map(async (f) => ({ name: f.name, content: await fileToBase64(f) })));

/* ---------- Thêm / sửa khoản công nợ ---------- */
export function PayableFormModal({ item, onClose, onSaved }) {
  const companies = useFetch(() => api.get('/companies'), []);
  const suppliers = useFetch(() => api.get('/payables/suppliers'), []);
  const departments = useFetch(() => api.get('/departments'), []);
  const [f, setF] = useState(item ? {
    company_id: item.company_id, supplier_id: item.supplier_id, department_id: item.department_id || '',
    doc_no: item.doc_no || '', description: item.description, invoice_date: item.invoice_date || '',
    due_date: item.due_date || '', amount: item.amount, note: item.note || '',
  } : { company_id: '', supplier_id: '', department_id: '', doc_no: '', description: '', invoice_date: todayStr(), due_date: '', amount: '', note: '', opening_paid: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));

  // Chọn NCC -> tự gợi ý hạn thanh toán theo số ngày được nợ
  const pickSupplier = (id) => {
    const s = suppliers.data?.find((x) => String(x.id) === String(id));
    let due = f.due_date;
    if (s?.payment_terms_days != null && f.invoice_date && !item) {
      const d = new Date(f.invoice_date + 'T00:00:00');
      d.setDate(d.getDate() + s.payment_terms_days);
      due = d.toISOString().slice(0, 10);
    }
    setF({ ...f, supplier_id: id, due_date: due });
  };

  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      const body = { ...f, opening_paid: f.opening_paid || 0 };
      const r = item ? await api.put(`/payables/${item.id}`, body) : await api.post('/payables', body);
      onSaved(r.id || item.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const depts = (departments.data || []).filter((d) => String(d.company_id) === String(f.company_id));
  return (
    <Modal wide title={item ? 'Sửa khoản công nợ' : 'Thêm khoản công nợ phải trả'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Nhà cung cấp" required>
          <select value={f.supplier_id} onChange={(e) => pickSupplier(e.target.value)}>
            <option value="">— Chọn —</option>
            {(suppliers.data || []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.tax_code ? ` (${s.tax_code})` : ''}</option>)}
          </select>
        </Field>
        <Field label="Công ty nợ (bên mua)" required>
          <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })}>
            <option value="">— Chọn —</option>
            {(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Số hóa đơn / hợp đồng"><input value={f.doc_no} onChange={(e) => set('doc_no', e.target.value)} /></Field>
        <Field label="Phòng ban phát sinh">
          <select value={f.department_id} onChange={(e) => set('department_id', e.target.value)}>
            <option value="">— Không —</option>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Nội dung" required><input value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Mua vật tư, dịch vụ…" /></Field>
      <div className="form-grid">
        <Field label="Số tiền phải trả (VNĐ)" required><MoneyInput value={f.amount} onChange={(v) => set('amount', v)} /></Field>
        {!item && <Field label="Đã trả trước (nếu có)" hint="Số đã trả trước khi đưa vào hệ thống"><MoneyInput value={f.opening_paid} onChange={(v) => set('opening_paid', v)} /></Field>}
        <Field label="Ngày hóa đơn / phát sinh"><input type="date" value={f.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} /></Field>
        <Field label="Hạn thanh toán"><input type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
      </div>
      <Field label="Ghi chú"><textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
    </Modal>
  );
}

/* ---------- Ghi nhận thanh toán ---------- */
export function PaymentModal({ payable, onClose, onSaved }) {
  const [f, setF] = useState({ pay_date: todayStr(), amount: payable.remaining, method: 'bank', reference: '', note: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try { await api.post(`/payables/${payable.id}/payments`, f); onSaved(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Ghi nhận thanh toán" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn btn-green" onClick={save}>Lưu thanh toán</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="info" style={{ margin: 0 }}>{payable.supplier_name} · Còn nợ <b>{money(payable.remaining)} đ</b></div>
      <div className="form-grid">
        <Field label="Ngày thanh toán" required><input type="date" value={f.pay_date} onChange={(e) => setF({ ...f, pay_date: e.target.value })} /></Field>
        <Field label="Số tiền (VNĐ)" required><MoneyInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} /></Field>
        <Field label="Hình thức">
          <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            {Object.entries(PAY_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Số UNC / phiếu chi"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
      <Field label="Ghi chú"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Modal>
  );
}

/* ---------- Kết quả nhập hóa đơn (dùng chung cho XML & Gmail) ---------- */
function ImportResult({ r }) {
  const Section = ({ title, list, color }) => list?.length ? (
    <details open={color !== 'gray'}>
      <summary><Badge color={color}>{list.length}</Badge> {title}</summary>
      <ul style={{ margin: '6px 0 0', paddingLeft: 20, maxHeight: 220, overflowY: 'auto' }}>
        {list.map((x, i) => <li key={i}><small>{x.message || `${x.subject} – ${x.from || ''}`}</small></li>)}
      </ul>
    </details>
  ) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="info" style={{ margin: 0 }}>
        Đã tạo <b>{r.created.length}</b> khoản công nợ mới, tổng <b>{money(r.total_amount)} đ</b>
        {r.duplicate.length > 0 && <> · {r.duplicate.length} hóa đơn đã có (bỏ qua)</>}
      </div>
      {r.new_companies?.length > 0 && (
        <div className="warn" style={{ margin: 0 }}>
          <b>Đã tự tạo {r.new_companies.length} công ty mới theo MST người mua:</b> {r.new_companies.join('; ')}.
          Vào <i>Quản trị → Công ty & Phòng ban</i> để đặt lại tên/mã hoặc gán MST cho công ty có sẵn trước khi nhập.
        </div>
      )}
      {r.new_suppliers?.length > 0 && <div className="muted"><small>Nhà cung cấp mới: {r.new_suppliers.join('; ')}</small></div>}
      <Section title="Đã tạo" list={r.created} color="green" />
      <Section title="Bỏ qua (cần xem lại)" list={r.skipped} color="amber" />
      <Section title="Lỗi" list={r.errors} color="red" />
      <Section title="Đã có trong hệ thống" list={r.duplicate} color="gray" />
      <Section title="Email hóa đơn KHÔNG kèm XML (chỉ có link tra cứu) – cần tải XML thủ công rồi nhập file" list={r.no_xml} color="gray" />
    </div>
  );
}

/* ---------- Nhập file XML ---------- */
export function ImportXmlModal({ onClose, onDone, forDntt }) {
  const [files, setFiles] = useState([]);
  const [dnttIds, setDnttIds] = useState(null);
  const [aiFile, setAiFile] = useState(null);
  const [doneAi, setDoneAi] = useState({});
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      const payload = await fileToBase64Many(files);
      const r = await api.post('/payables/import-xml', { files: payload });
      setRes(r);
      onDone?.();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={forDntt ? 'Lập ĐNTT từ hóa đơn – bước 1: chọn hóa đơn (XML / PDF)' : 'Nhập hóa đơn điện tử (XML / PDF)'} onClose={onClose}
      footer={res ? <>{(() => {
        const ids = [...(res.created || []), ...(res.duplicate || [])].map((x) => x.payable_id).filter(Boolean);
        return ids.length > 0 && <button className="btn btn-green" onClick={() => setDnttIds(ids)}><I n="print" />Lập ĐNTT cho {ids.length} hóa đơn này</button>;
      })()}<button className="btn btn-ghost" onClick={onClose}>Đóng</button></>
        : <><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!files.length || busy} onClick={run}>{busy ? 'Đang nhập…' : `Nhập ${files.length} file`}</button></>}>
      {err && <div className="error">{err}</div>}
      {!res && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            Chọn một hoặc nhiều file hóa đơn điện tử <b>.xml</b>, <b>.pdf</b> (bản thể hiện) hoặc <b>.zip</b>. Hệ thống tự đọc người bán, người mua,
            số hóa đơn, ngày, tổng tiền; <b>tự thêm nhà cung cấp</b> (kèm MST, địa chỉ, số tài khoản nếu có) và bỏ qua hóa đơn đã nhập.
            File PDF được lưu luôn làm chứng từ của khoản nợ.
          </p>
          <FilePicker files={files} setFiles={setFiles} accept=".xml,.zip,.pdf,.png,.jpg,.jpeg,.webp"
            title={<><b>Kéo thả các file hóa đơn vào đây</b> hoặc bấm để chọn (chọn được nhiều file cùng lúc)</>}
            hint="File hóa đơn điện tử .xml, bản PDF hóa đơn, file .zip tải từ cổng hóa đơn / email, hoặc ảnh chụp / PDF scan hóa đơn không có XML (đọc bằng AI)" />
          {files.length > 0 && <small>{files.length} file, {(files.reduce((a, f) => a + f.size, 0) / 1024).toFixed(0)} KB</small>}
        </>
      )}
      {forDntt && !res && <div className="info" style={{ margin: 0 }}>Số tiền ĐNTT = <b>tổng còn nợ của các hóa đơn</b>; thông tin chuyển khoản lấy theo <b>nhà cung cấp đã lưu</b> (NCC mới thì lấy từ hóa đơn). Hóa đơn đã nhập trước đây vẫn được đưa vào ĐNTT.</div>}
      {res && <ImportResult r={res} />}
      {res?.review?.length > 0 && (
        <div className="ai-review">
          <b><I n="zap" size={14} /> {res.review.length} hóa đơn không có XML – đọc bằng AI rồi anh/chị kiểm tra và lưu từng hóa đơn</b>
          {res.review.map((x) => (
            <div key={x.file} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <small>{x.message}</small>
              {doneAi[x.file] ? <Badge color="green">Đã lưu</Badge>
                : <button className="btn btn-sm" disabled={!files.find((f) => f.name === x.file)} onClick={() => setAiFile(files.find((f) => f.name === x.file))}>Đọc bằng AI & kiểm tra</button>}
            </div>
          ))}
        </div>
      )}
      {aiFile && <SellerRequestModal saveOnly initialFiles={[aiFile]} onClose={() => setAiFile(null)}
        onDone={(r) => { setDoneAi((d) => ({ ...d, [aiFile.name]: r.payable_id })); setAiFile(null); onDone?.(); }} />}
      {dnttIds && <BatchDntt ids={dnttIds} onClose={() => setDnttIds(null)} onDone={() => onDone?.()} />}
    </Modal>
  );
}

/* ---------- Đồng bộ Gmail ---------- */
export function GmailSyncModal({ onClose, onDone }) {
  const status = useFetch(() => api.get('/payables/gmail/status'), []);
  const sd = useFetch(() => api.get('/payables/start-date'), []);
  const today = todayStr();
  const [range, setRange] = useState(null);
  const [force, setForce] = useState(false);
  const [mailbox, setMailbox] = useState(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const start = sd.data?.start || '2026-11-15';
  const r = range || { since: start, until: today };
  const shift = (days) => { const d = new Date(); d.setDate(d.getDate() - days); const x = d.toISOString().slice(0, 10); return x < start ? start : x; };
  const PRESETS = [['Từ ngày bắt đầu tính công nợ', { since: start, until: today }], ['Hôm nay', { since: today, until: today }], ['7 ngày qua', { since: shift(7), until: today }],
    ['Tháng này', { since: (today.slice(0, 8) + '01') < start ? start : today.slice(0, 8) + '01', until: today }]];
  const run = async () => {
    setBusy(true);
    setErr('');
    try { setRes(await api.post('/payables/gmail/sync', { ...r, force, mailbox: box })); onDone?.(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const s = status.data;
  const box = mailbox || (s?.mine || !s?.is_admin ? 'mine' : 'shared');
  return (
    <Modal wide title="Đồng bộ hóa đơn từ email" onClose={busy ? () => {} : onClose}
      footer={res ? <button className="btn" onClick={onClose}>Đóng</button>
        : <><button className="btn btn-ghost" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="btn" disabled={busy || !s?.configured || !r.since} onClick={run}>{busy ? 'Đang đồng bộ… (có thể mất vài phút)' : `Đồng bộ ${fmtDate(r.since)} → ${fmtDate(r.until || today)}`}</button></>}>
      {err && <div className="error">{err}</div>}
      {s && !s.configured && (
        <div className="warn" style={{ margin: 0 }}>
          <b>Chưa có hộp thư để đồng bộ.</b> Vào <Link to="/profile" onClick={onClose}><b>Tài khoản của tôi → Kết nối email nhận hóa đơn</b></Link> để kết nối Gmail hoặc mail công ty (@amaccao.vn) của bạn.
          {s.is_admin && <div><small>Hộp thư chung của quản trị cấu hình trong <code>backend/.env</code> (GMAIL_USER, GMAIL_APP_PASSWORD).</small></div>}
        </div>
      )}
      {s?.configured && !res && (
        <>
          <div className="section-box">
            <div className="section-title">Đồng bộ từ hộp thư</div>
            <label className="row"><input type="radio" name="mb" disabled={!s.mine} checked={box === 'mine'} onChange={() => setMailbox('mine')} />
              Email của tôi: {s.mine ? <><b>{s.mine.email}</b> <small className="muted">({s.mine.kind === 'imap' ? `mail công ty – ${s.mine.imap_host}` : 'Gmail'})</small></> : <span className="muted">chưa kết nối – <Link to="/profile" onClick={onClose}>kết nối ngay</Link></span>}</label>
            {s.is_admin && <label className="row"><input type="radio" name="mb" disabled={!s.shared} checked={box === 'shared'} onChange={() => setMailbox('shared')} />
              Hộp thư chung (quản trị): {s.shared ? <b>{s.shared}</b> : <span className="muted">chưa cấu hình trong .env</span>}</label>}
            {!s.is_admin && <small className="muted">Mỗi người đồng bộ hóa đơn từ email của chính mình.</small>}
          </div>
          <dl className="kv">
            <dt>Lần đồng bộ trước</dt><dd>{fmtDateTime(box === 'mine' ? s.mine?.last_sync_at : s.last_sync) || 'Chưa có'}</dd>
            <dt>Chỉ tính hóa đơn từ</dt><dd><b>{fmtDate(start)}</b> <small className="muted">(hóa đơn trước ngày này tự bỏ qua – đổi ở mục "Công nợ cũ" trên trang Công nợ)</small></dd>
          </dl>
          <div className="section-box">
            <div className="section-title">Chọn thời gian</div>
            <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
              {PRESETS.map(([l, v]) => <button key={l} type="button" className={`btn btn-sm ${r.since === v.since && r.until === v.until ? '' : 'btn-ghost'}`} onClick={() => setRange(v)}>{l}</button>)}
            </div>
            <div className="form-grid">
              <Field label="Từ ngày"><input type="date" value={r.since} min={start} max={today} onChange={(e) => setRange({ ...r, since: e.target.value })} /></Field>
              <Field label="Đến ngày"><input type="date" value={r.until || ''} min={r.since} max={today} onChange={(e) => setRange({ ...r, until: e.target.value })} /></Field>
            </div>
            <label className="row"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Xử lý lại cả email đã đồng bộ trước đây (khi đã xóa nhầm khoản nợ)</label>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Hệ thống tìm email có <b>file hóa đơn XML / ZIP / PDF</b> đính kèm trong khoảng thời gian, tự tạo công nợ, <b>tự thêm nhà cung cấp mới</b> theo MST trên hóa đơn,
            lưu file PDF làm chứng từ. Hóa đơn ghi "Đã thanh toán" tự đánh dấu đã trả. Hạn thanh toán = ngày hóa đơn + số ngày được nợ của NCC.
          </p>
        </>
      )}
      {res && <ImportResult r={res} />}
    </Modal>
  );
}

/* ---------- Lập giấy đề nghị chuyển khoản (ĐNTT mẫu 01A) ---------- */
const ATTACH = [['invoice', 'Hóa đơn'], ['receipt', 'Phiếu nhập kho'], ['cert', 'Chứng chỉ'], ['acceptance', 'BB nghiệm thu'], ['other', 'Khác']];
export function DnttModal({ payable: one, ids, onClose, onDone, initialAmount }) {
  const batch = !!ids;
  const def = useFetch(async () => {
    if (batch) {
      const d = await api.post('/payables/dntt-batch/defaults', { ids });
      return { ...d, update_supplier: false };
    }
    const d = await api.get(`/payables/${one.id}/dntt-defaults`);
    return {
      ...d,
      ...(initialAmount ? { amount: Math.min(initialAmount, d.amount) } : {}),
      beneficiary: one.supplier_name || '', bank_account: one.supplier_bank_account || '', bank_name: one.supplier_bank_name || '',
      update_supplier: false,
    };
  }, [one?.id, JSON.stringify(ids)]);
  const payable = batch ? (def.data ? { company_name: def.data.company_name, supplier_name: def.data.supplier_name, remaining: def.data.invoices.reduce((a, x) => a + x.remaining, 0) } : {}) : one;
  const templates = useFetch(() => api.get('/payables/dntt-templates'), []);
  const [tplFile, setTplFile] = useState(null);       // { file, name, content, detect }
  const [saveTpl, setSaveTpl] = useState(true);
  const [bankFiles, setBankFiles] = useState([]);
  const [reading, setReading] = useState(false);
  const [readMsg, setReadMsg] = useState('');
  const pickTemplate = async (file) => {
    if (!file) return;
    setErr('');
    try {
      const content = await fileToBase64(file);
      const detect = await api.post('/payables/dntt-templates/detect', { file: content, file_name: file.name });
      setTplFile({ name: file.name, content, detect, sheet: detect.sheet });
    } catch (e) { setErr(e.message); setTplFile(null); }
  };
  const readBank = async () => {
    setReading(true); setReadMsg(''); setErr('');
    try {
      const r = await api.post('/payables/seller-request/parse', { files: await filesToPayload(bankFiles) });
      const x = r.parsed;
      const got = [x.seller_name && 'đơn vị thụ hưởng', x.bank_account && 'số tài khoản', x.bank_name && 'ngân hàng'].filter(Boolean);
      setF((cur) => ({
        ...(cur || def.data),
        ...(x.seller_name ? { beneficiary: x.seller_name } : {}),
        ...(x.bank_account ? { bank_account: x.bank_account } : {}),
        ...(x.bank_name ? { bank_name: x.bank_name } : {}),
      }));
      const nm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/cong ty|co phan|tnhh|cp|tong|[^a-z0-9]/g, '');
      const differ = x.seller_name && nm(x.seller_name) !== nm(payable.supplier_name);
      setReadMsg(!got.length ? '⚠ Không tìm thấy thông tin chuyển khoản trong tệp – hãy điền tay'
        : `✓ Đã lấy: ${got.join(', ')} – hãy kiểm tra lại${differ ? `. ⚠ Lưu ý: đơn vị trong tệp (${x.seller_name}) KHÁC nhà cung cấp của khoản nợ` : ''}`);
    } catch (e) { setErr(e.message); } finally { setReading(false); }
  };
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const v = f || def.data;
  const set = (k, val) => setF({ ...v, [k]: val });
  const run = async () => {
    setErr('');
    setBusy(true);
    try {
      const body = { ...v, remember: v.remember ?? true };
      if (tplFile) Object.assign(body, { template_id: null, template_file: tplFile.content, template_file_name: tplFile.name, template_sheet: tplFile.sheet, save_template: saveTpl });
      if (batch) await downloadPost('/payables/dntt-batch', { ...body, ids: def.data.invoices.map((x) => x.id) }, 'DNTT.xlsx');
      else await downloadPost(`/payables/${one.id}/dntt`, body, 'DNTT.xlsx');
      if (tplFile && saveTpl) { setTplFile(null); templates.reload(); }
      onDone?.();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Lập giấy đề nghị chuyển khoản (mẫu 01A/ĐNCK)" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Đóng</button>
        <button className="btn btn-green" disabled={!v || busy || !v.beneficiary} onClick={run}>{busy ? 'Đang tạo…' : <><I n="download" />Tạo file Excel</>}</button></>}>
      {err && <div className="error">{err}</div>}
      {!v ? <div className="empty">Đang tải…</div> : (
        <>
          <div className="info" style={{ margin: 0 }}><b>{payable.company_name}</b> chuyển khoản cho nhà cung cấp <b>{payable.supplier_name}</b>
            <br /><small>Lập từ hóa đơn: thông tin chuyển khoản lấy theo <b>nhà cung cấp đã lưu</b>{batch ? ', số tiền = tổng còn nợ các hóa đơn' : ''}.</small></div>
          {batch && (
            <table className="mt">
              <thead><tr><th>Hóa đơn</th><th>Ngày</th><th>Nội dung</th><th className="num">Còn nợ</th></tr></thead>
              <tbody>
                {v.invoices.map((x) => <tr key={x.id}><td>{x.invoice_no}</td><td>{fmtDate(x.invoice_date)}</td><td><small>{x.description}</small></td><td className="num">{money(x.remaining)}</td></tr>)}
                <tr><td colSpan={3}><b>Tổng {v.invoices.length} hóa đơn</b>{v.skipped > 0 && <small className="muted"> (bỏ qua {v.skipped} HĐ đã trả đủ)</small>}</td><td className="num"><b>{money(payable.remaining)}</b></td></tr>
              </tbody>
            </table>
          )}
          {v.missing_bank && <div className="warn" style={{ margin: 0 }}>Nhà cung cấp chưa lưu số tài khoản – nhập ở mục 2 và tick "Cập nhật vào nhà cung cấp".</div>}

          <div className="section-box">
            <div className="section-title">1. Mẫu đề nghị thanh toán</div>
            {!tplFile ? (
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div style={{ flex: 1, minWidth: 240 }}>
                  <select value={v.template_id || ''} onChange={(e) => set('template_id', e.target.value ? Number(e.target.value) : null)}>
                    <option value="">Mẫu 01A/ĐNCK chung của Tập đoàn (có sẵn)</option>
                    {(templates.data || []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.company_name ? ` – ${t.company_name}` : ''}{t.is_default ? ' (mặc định)' : ''}</option>)}
                  </select>
                </div>
                <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>
                  <I n="folder" />Chọn file mẫu Excel từ máy…
                  <input type="file" accept=".xlsx" hidden onChange={(e) => { pickTemplate(e.target.files[0]); e.target.value = ''; }} />
                </label>
              </div>
            ) : (
              <>
                <div className="row">
                  <Badge color={tplFile.detect.missing.length ? 'amber' : 'green'}><I n="file" />{tplFile.name}</Badge>
                  <small className="muted">nhận diện {tplFile.detect.summary.length} ô trên sheet</small>
                  {tplFile.detect.sheets.length > 1 ? (
                    <select style={{ width: 'auto' }} value={tplFile.sheet} onChange={async (e) => {
                      const d = await api.post('/payables/dntt-templates/detect', { file: tplFile.content, file_name: tplFile.name, sheet: e.target.value });
                      setTplFile({ ...tplFile, sheet: d.sheet, detect: d });
                    }}>{tplFile.detect.sheets.map((x) => <option key={x}>{x}</option>)}</select>
                  ) : <b>{tplFile.sheet}</b>}
                  <button className="link right" onClick={() => setTplFile(null)}>Bỏ, dùng mẫu khác</button>
                </div>
                {tplFile.detect.missing.length > 0 && <div className="warn" style={{ margin: '8px 0 0' }}>Chưa thấy ô: {tplFile.detect.missing.join(', ')} – kiểm tra lại sheet hoặc các ô này sẽ để trống.</div>}
                <label className="row mt"><input type="checkbox" checked={saveTpl} onChange={(e) => setSaveTpl(e.target.checked)} /> Lưu làm mẫu của <b>{payable.company_name}</b> cho các lần sau</label>
              </>
            )}
          </div>

          <div className="section-box">
            <div className="section-title">2. Thông tin chuyển khoản</div>
            <div className="form-grid">
              <Field label="Đơn vị thụ hưởng" required><input value={v.beneficiary} onChange={(e) => set('beneficiary', e.target.value)} /></Field>
              <Field label="Số tài khoản"><input value={v.bank_account} onChange={(e) => set('bank_account', e.target.value)} placeholder="Điền tay hoặc lấy từ tệp" /></Field>
            </div>
            <Field label="Ngân hàng"><input value={v.bank_name} onChange={(e) => set('bank_name', e.target.value)} placeholder="vd: BIDV - CN Hà Thành" /></Field>
            <details className="mt" open={!v.bank_account}>
              <summary style={{ cursor: 'pointer' }}><b><I n="clip" />Lấy thông tin chuyển khoản từ tệp</b> <small className="muted">(PDF, Word, Excel, ảnh chụp…)</small></summary>
              <div className="mt">
                <FilePicker files={bankFiles} setFiles={setBankFiles} hint="Hóa đơn PDF, giấy đề nghị Word/Excel của bên bán, ảnh chụp thông tin tài khoản…" />
                {bankFiles.length > 0 && <div className="row mt"><button className="btn btn-sm" disabled={reading} onClick={readBank}>{reading ? 'Đang đọc…' : 'Đọc thông tin chuyển khoản'}</button>{readMsg && <small style={{ color: readMsg.includes('⚠') ? 'var(--amber)' : 'var(--green)' }}>{readMsg}</small>}</div>}
              </div>
            </details>
            <label className="row mt"><input type="checkbox" checked={!!v.update_supplier} onChange={(e) => set('update_supplier', e.target.checked)} /> Cập nhật số tài khoản / ngân hàng này vào nhà cung cấp</label>
          </div>

          <div className="section-title" style={{ marginTop: 4 }}>3. Nội dung đề nghị</div>
          <div className="form-grid">
            <Field label="Người đề nghị" required><input value={v.requester} onChange={(e) => set('requester', e.target.value)} /></Field>
            <Field label="Bộ phận"><input value={v.department} onChange={(e) => set('department', e.target.value)} /></Field>
            <Field label="Số tiền đề nghị lần này" required hint={`Còn nợ ${money(payable.remaining)} đ`}><MoneyInput value={v.amount} onChange={(x) => set('amount', x)} /></Field>
            <Field label="Thời hạn chậm nhất phải chuyển tiền"><input type="date" value={v.deadline || ''} onChange={(e) => set('deadline', e.target.value)} /></Field>
          </div>
          <Field label="Căn cứ vào"><input value={v.basis} onChange={(e) => set('basis', e.target.value)} /></Field>
          <Field label="Nội dung thanh toán" required><textarea rows={2} value={v.content} onChange={(e) => set('content', e.target.value)} /></Field>
          <Field label="Giấy tờ kèm theo">
            <div className="row">
              {ATTACH.map(([k, label]) => (
                <label key={k} className="row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={!!v.attachments?.[k]} onChange={(e) => set('attachments', { ...v.attachments, [k]: e.target.checked })} /> {label}
                </label>
              ))}
            </div>
          </Field>
          <label className="row"><input type="checkbox" checked={v.remember ?? true} onChange={(e) => set('remember', e.target.checked)} /> Ghi nhớ người đề nghị & bộ phận cho lần sau</label>
        </>
      )}
    </Modal>
  );
}

/* ---------- ĐNTT gộp nhiều hóa đơn: tách theo nhà cung cấp ---------- */
export function BatchDntt({ ids, onClose, onDone }) {
  const g = useFetch(() => api.post('/payables/dntt-batch/groups', { ids }), [JSON.stringify(ids)]);
  const [open, setOpen] = useState(null);
  const groups = g.data?.groups || [];
  if (g.loading) return null;
  if (g.error) return <Modal title="Lập ĐNTT" onClose={onClose}><div className="error">{g.error}</div></Modal>;
  if (!groups.length) return <Modal title="Lập ĐNTT" onClose={onClose}><div className="warn">Các hóa đơn đã chọn đều đã trả đủ – không cần lập ĐNTT.</div></Modal>;
  if (groups.length === 1 || open) {
    const grp = open || groups[0];
    return <DnttModal ids={grp.ids} onClose={() => (groups.length > 1 ? setOpen(null) : onClose())} onDone={() => { onDone?.(); }} />;
  }
  return (
    <Modal wide title={`Lập ĐNTT – ${groups.length} nhà cung cấp`} onClose={onClose} footer={<button className="btn btn-ghost" onClick={onClose}>Đóng</button>}>
      <p className="muted" style={{ marginTop: 0 }}>Mỗi nhà cung cấp lập 1 giấy đề nghị chuyển khoản (gộp các hóa đơn của NCC đó).{g.data.paid > 0 && ` Bỏ qua ${g.data.paid} hóa đơn đã trả đủ.`}</p>
      <table><thead><tr><th>Nhà cung cấp</th><th>Công ty</th><th>Hóa đơn</th><th className="num">Tổng còn nợ</th><th></th></tr></thead>
        <tbody>{groups.map((x) => (
          <tr key={`${x.supplier_id}-${x.company_name}`}>
            <td><b>{x.supplier_name}</b>{!x.bank_account && <><br /><small className="overdue">chưa có STK</small></>}</td><td><small>{x.company_name}</small></td>
            <td><small>{x.invoices.join(', ')}</small></td><td className="num"><b>{money(x.total)}</b></td>
            <td><button className="btn btn-green btn-sm" onClick={() => setOpen(x)}>Lập ĐNTT</button></td>
          </tr>
        ))}</tbody></table>
    </Modal>
  );
}

/* ---------- Chọn nhiều tệp: chọn / kéo thả / dán ảnh (Ctrl+V) ---------- */
const ACCEPT = '.xlsx,.xls,.xlsm,.docx,.xml,.zip,.pdf,.txt,image/*';
const isImg = (f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(f.name);
export function FilePicker({ files, setFiles, hint, accept, title }) {
  const ref = useRef();
  const [drag, setDrag] = useState(false);
  const [rejected, setRejected] = useState('');
  const add = useCallback((list) => {
    let arr = [...list].map((f, i) => (f.name && f.name !== 'image.png' ? f
      : new File([f], `anh-dan-${Date.now()}-${i}.png`, { type: f.type || 'image/png' })));
    if (accept) {
      const exts = accept.split(',').map((x) => x.trim().toLowerCase());
      const ok = (f) => exts.some((x) => (x.endsWith('/*') ? f.type.startsWith(x.slice(0, -1)) : f.name.toLowerCase().endsWith(x)));
      const bad = arr.filter((f) => !ok(f));
      setRejected(bad.length ? `Bỏ qua ${bad.length} tệp không đúng loại (${accept}): ${bad.map((f) => f.name).join(', ')}` : '');
      arr = arr.filter(ok);
    }
    setFiles((cur) => [...cur, ...arr.filter((f) => !cur.some((c) => c.name === f.name && c.size === f.size))]);
  }, [setFiles, accept]);
  useEffect(() => {
    const onPaste = (e) => {
      const items = [...(e.clipboardData?.files || [])];
      if (items.length) { e.preventDefault(); add(items); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [add]);
  const [thumbs, setThumbs] = useState({});
  useEffect(() => {
    const t = {};
    files.forEach((f, i) => { if (isImg(f)) t[i] = URL.createObjectURL(f); });
    setThumbs(t);
    return () => Object.values(t).forEach(URL.revokeObjectURL);
  }, [files]);
  return (
    <div>
      <div className={`dropzone ${drag ? 'drag' : ''}`} onClick={() => ref.current.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
        <div style={{ fontSize: 26 }}><I n="clip" /></div>
        {title || <><b>Bấm để chọn tệp</b> (chọn được nhiều tệp), kéo thả vào đây, hoặc <b>Ctrl+V</b> để dán ảnh chụp màn hình</>}
        <div className="muted"><small>{hint || 'Ảnh chụp phiếu đề nghị / hóa đơn, PDF, file Excel phiếu đề nghị, file XML hóa đơn'}</small></div>
        <input ref={ref} type="file" multiple accept={accept || ACCEPT} hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
      {files.length > 0 && (
        <div className="file-list">
          {files.map((f, i) => (
            <div key={i} className="file-item" title={f.name}>
              {thumbs[i] ? <img src={thumbs[i]} alt="" /> : <div className="file-ico">{(f.name.split('.').pop() || '').toUpperCase().slice(0, 4)}</div>}
              <small>{f.name}</small>
              <button type="button" className="file-x" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="Bỏ tệp"><I n="x" /></button>
            </div>
          ))}
        </div>
      )}
      {rejected && <div className="warn" style={{ margin: '6px 0 0' }}>{rejected}</div>}
    </div>
  );
}
export const filesToPayload = (files) => Promise.all(files.map(async (f) => ({ name: f.name, content: await fileToBase64(f) })));

/* ---------- Lập ĐNTT từ chứng từ: nhiều tệp + nội dung tự gõ ---------- */
const EMPTY = { company_id: '', supplier_id: '', seller_name: '', seller_tax_code: '', seller_address: '', bank_account: '', bank_name: '',
  invoice_no: '', invoice_series: '', invoice_date: '', amount: '', description: '' };
export function SellerRequestModal({ onClose, onDone, initialFiles, saveOnly }) {
  const companies = useFetch(() => api.get('/companies'), []);
  const suppliers = useFetch(() => api.get('/payables/suppliers'), []);
  const [files, setFiles] = useState(initialFiles || []);
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  const auto = useRef(false);
  const [f, setF] = useState(null);
  const [keep, setKeep] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const parse = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post('/payables/seller-request/parse', { files: await filesToPayload(files), text });
      const x = r.parsed;
      setRes(r);
      setF({
        ...EMPTY,
        company_id: r.company?.id || '', supplier_id: r.supplier?.id || '',
        seller_name: x.seller_name || '', seller_tax_code: x.seller_tax_code || '', seller_address: x.seller_address || '',
        bank_account: x.bank_account || '', bank_name: x.bank_name || '', invoice_no: x.invoice_no || '', invoice_series: x.invoice_series || '',
        invoice_date: x.invoice_date || '', amount: x.amount || '',
        description: x.content || (x.invoice_no ? `Thanh toán tiền hàng theo HĐ số ${x.invoice_no}` : ''),
      });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  useEffect(() => { if (initialFiles?.length && !auto.current) { auto.current = true; parse(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post('/payables/seller-request/apply', {
        ...f, supplier_id: f.supplier_id || null, attachments: keep ? await filesToPayload(files) : [],
      });
      onDone(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal wide title={saveOnly ? 'Đọc hóa đơn bằng AI – kiểm tra rồi lưu khoản công nợ' : 'Lập ĐNTT từ chứng từ'} onClose={onClose}
      footer={!f
        ? <><button className="btn btn-ghost" onClick={() => { setRes({ sources: [] }); setF({ ...EMPTY }); }}>Bỏ qua, tự điền form</button>
          <button className="btn" disabled={(!files.length && !text.trim()) || busy} onClick={parse}>{busy ? (files.some(isImg) ? 'Đang đọc chữ trong ảnh…' : 'Đang đọc…') : 'Đọc thông tin →'}</button></>
        : <><button className="btn btn-ghost" disabled={busy} onClick={() => { setF(null); setRes(null); }}>← Quay lại</button>
          <button className="btn btn-green" disabled={busy || !f.company_id || !f.seller_name || !f.amount || !f.description || (res?.payable && res.payable.remaining <= 0)} onClick={apply}>{busy ? 'Đang lưu…' : saveOnly ? 'Lưu khoản công nợ' : 'Lưu & lập ĐNTT →'}</button></>}>
      {err && <div className="error">{err}</div>}
      {busy && !f && <div className="info" style={{ margin: 0 }}>Đang đọc chứng từ{files.some(isImg) ? ' (ảnh)' : ''}… AI có thể mất 5–20 giây.</div>}
      {res?.ai && <div className="info" style={{ margin: 0 }}><I n="zap" size={14} /> AI đã đọc chứng từ ({res.ai}) – các ô đã được điền sẵn, anh/chị kiểm tra lại trước khi lưu.</div>}
      {res?.ai_error && <div className="warn" style={{ margin: 0 }}>AI chưa đọc được ({res.ai_error}) – đã dùng cách đọc chữ thông thường.</div>}
      {!f ? (
        <>
          <FilePicker files={files} setFiles={setFiles} />
          <Field label="Hoặc dán / tự gõ nội dung" hint="Có thể dùng cùng lúc với tệp – nội dung anh gõ được ưu tiên hơn">
            <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={'Ví dụ:\nAn Phát đề nghị thanh toán HĐ 33689 ngày 11/8/2025 cho Indochina Build\nSố tiền 6.890.000đ\nSTK 1220413217 BIDV CN Hà Thành'} />
          </Field>
        </>
      ) : (
        <>
          {res?.sources?.length > 0 && (
            <details className="sources">
              <summary>Đã đọc {res.sources.length} nguồn: {res.sources.map((s, i) => (
                <Badge key={i} color={s.error ? 'red' : s.found ? 'green' : 'amber'}>{s.type}{s.error ? ' (lỗi)' : ` · ${s.found} mục`}</Badge>))}
              </summary>
              {res.sources.map((s, i) => (
                <div key={i} className="source-item">
                  <b>{s.name}</b> <small className="muted">({s.type})</small>{s.error && <div className="error" style={{ margin: '4px 0' }}>{s.error}</div>}{s.warning && <div className="warn" style={{ margin: '4px 0' }}>{s.warning}</div>}
                  {s.text && <pre className="source-text">{s.text}</pre>}
                </div>
              ))}
            </details>
          )}
          {res?.payable && res.payable.remaining <= 0
            ? <div className="error" style={{ margin: 0 }}>Hóa đơn này <b>đã trả đủ</b> – không cần lập ĐNTT nữa. Nếu chưa trả thật, vào danh sách bỏ tick "Đã trả" của khoản đó.</div>
            : res?.payable
            ? <div className="info" style={{ margin: 0 }}>Đã có khoản nợ cho hóa đơn này (còn nợ <b>{money(res.payable.remaining)} đ</b>) – sẽ lập ĐNTT cho khoản đó.</div>
            : res?.sources?.length > 0 && <div className="warn" style={{ margin: 0 }}>Hãy kiểm tra lại các thông tin dưới đây trước khi lưu (chữ đọc từ ảnh có thể sai).</div>}
          <div className="form-grid">
            <Field label="Công ty thanh toán (bên mua)" required>
              <select value={f.company_id} onChange={(e) => set('company_id', e.target.value)}>
                <option value="">— Chọn —</option>
                {(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Nhà cung cấp" hint={f.supplier_id ? 'Đã có trong danh mục – STK sẽ cập nhật theo chứng từ' : 'Sẽ tạo nhà cung cấp mới'}>
              <select value={f.supplier_id} onChange={(e) => {
                const s = (suppliers.data || []).find((x) => String(x.id) === e.target.value);
                setF({ ...f, supplier_id: e.target.value, seller_name: s ? s.name : f.seller_name, bank_account: f.bank_account || s?.bank_account || '', bank_name: f.bank_name || s?.bank_name || '' });
              }}>
                <option value="">+ Tạo mới{f.seller_name ? `: ${f.seller_name}` : ''}</option>
                {(suppliers.data || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Tên đơn vị thụ hưởng" required><input value={f.seller_name} onChange={(e) => set('seller_name', e.target.value)} /></Field>
            <Field label="MST bên bán"><input value={f.seller_tax_code} onChange={(e) => set('seller_tax_code', e.target.value)} /></Field>
            <Field label="Số tài khoản"><input value={f.bank_account} onChange={(e) => set('bank_account', e.target.value)} /></Field>
            <Field label="Ngân hàng"><input value={f.bank_name} onChange={(e) => set('bank_name', e.target.value)} /></Field>
            <Field label="Số tiền đề nghị (VNĐ)" required><MoneyInput value={f.amount} onChange={(v) => set('amount', v)} /></Field>
            <Field label="Số hóa đơn"><input value={f.invoice_no} onChange={(e) => set('invoice_no', e.target.value)} /></Field>
            <Field label="Ngày hóa đơn"><input type="date" value={f.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} /></Field>
          </div>
          <Field label="Nội dung" required><input value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Thanh toán tiền mua ..." /></Field>
          {files.length > 0 && <label className="row"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Lưu {files.length} tệp làm chứng từ kèm theo khoản nợ</label>}
        </>
      )}
    </Modal>
  );
}
