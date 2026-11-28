import { useState, useMemo, Fragment } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs, download, blobUrl } from '../../api';
import { useAuth } from '../../auth';
import { isOn } from '../../features';
import { useFetch, Loading, Empty, Modal, Field, Badge, Stat, useToast, fileToBase64, ViewSwitch } from '../../components/ui';
import { fmtDate, todayStr } from '../../constants';
import { FilePicker } from '../payables/PayableModals';
import I from '../../components/Icon';
import OfficeNd30 from './OfficeNd30';

export const KIND = { incoming: 'Công văn đến', outgoing: 'Công văn đi', notice: 'Thông báo', decision: 'Quyết định' };
const KIND_COLOR = { incoming: 'blue', outgoing: 'green', notice: 'amber', decision: 'red' };
const STATUS = { draft: ['Mới lấy số', 'gray'], new: ['Mới', 'blue'], processing: ['Đang xử lý', 'amber'], done: ['Đã xử lý', 'green'], issued: ['Đã ban hành', 'green'] };
const URG = { normal: 'Thường', urgent: 'Khẩn', express: 'Hỏa tốc' };
const TABS = [['', 'Tất cả'], ['incoming', 'Công văn đến'], ['outgoing', 'Công văn đi'], ['notice', 'Thông báo'], ['decision', 'Quyết định'], ['templates', 'Kho mẫu']];
const VIEWS = [['list', 'Theo công ty'], ['week', 'Tuần'], ['month', 'Tháng'], ['year', 'Năm'], ['company', 'Thống kê công ty']];
const SB = ({ v }) => (STATUS[v] ? <Badge color={STATUS[v][1]}>{STATUS[v][0]}</Badge> : null);
const PUB = { requested: ['Chờ duyệt đăng bảng tin', 'amber'], published: ['Đã đăng bảng tin', 'blue'], rejected: ['Bị trả lại – chưa đăng', 'red'] };
const PB = ({ v }) => (PUB[v] ? <Badge color={PUB[v][1]}>{PUB[v][0]}</Badge> : null);

/* ---------- Ban hành lên Bảng tin ---------- */
function PublishModal({ d, mode, onClose, onDone }) {
  // mode: 'request' (người soạn đề nghị / người có quyền đăng thẳng) | 'review' (lãnh đạo duyệt)
  const toast = useToast();
  const companies = useFetch(() => api.get('/companies'), []);
  const depts = useFetch(() => api.get('/departments'), []);
  const o = d.publish_opts || {};
  const [aud, setAud] = useState(o.audience || (d.company_id ? { all: false, company_ids: [d.company_id], department_ids: [] } : { all: true, company_ids: [], department_ids: [] }));
  const [pinned, setPinned] = useState(!!o.pinned);
  const [ack, setAck] = useState(o.require_ack ?? d.kind === 'decision');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const tog = (k, id) => setAud({ ...aud, [k]: aud[k].includes(id) ? aud[k].filter((x) => x !== id) : [...aud[k], id] });
  const go = async (what) => {
    setBusy(true);
    try {
      if (what === 'reject') { await api.post(`/office/docs/${d.id}/publish-reject`, { note }); toast('Đã trả lại người đề nghị'); }
      else {
        const r = await api.post(`/office/docs/${d.id}/${mode === 'review' ? 'publish' : 'publish-request'}`, { audience: aud, pinned, require_ack: ack, note });
        toast(r.published ? 'Đã đăng lên bảng tin' : 'Đã gửi đề nghị ban hành – chờ lãnh đạo duyệt');
      }
      onDone();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const direct = mode === 'review' || d.can_publish;
  const okAud = aud.all || aud.company_ids.length || aud.department_ids.length;
  return (
    <Modal title={mode === 'review' ? 'Duyệt ban hành lên bảng tin' : direct ? 'Ban hành lên bảng tin' : 'Đề nghị ban hành lên bảng tin'} onClose={onClose}
      footer={<>
        {mode === 'review' && <button className="btn btn-ghost" style={{ color: 'var(--red)' }} disabled={busy} onClick={() => go('reject')}>Trả lại</button>}
        <span className="right" /><button className="btn btn-ghost" onClick={onClose}>Hủy</button>
        <button className="btn" disabled={busy || !okAud} onClick={() => go('ok')}><I n={direct ? 'megaphone' : 'send'} />{busy ? 'Đang xử lý…' : mode === 'review' ? 'Duyệt & đăng' : direct ? 'Đăng lên bảng tin' : 'Gửi đề nghị'}</button></>}>
      <div className="info" style={{ margin: 0 }}><b>{KIND[d.kind]}{d.doc_no ? ` số ${d.doc_no}` : ''}:</b> {d.subject}<br /><small>Bài đăng gồm số ký hiệu, ngày ban hành / hiệu lực, người ký, nội dung và {d.files.length} tệp đính kèm.</small></div>
      {mode === 'review' && d.publish_requested_name && <div className="muted" style={{ fontSize: 13 }}>Đề nghị bởi <b>{d.publish_requested_name}</b>{d.publish_note ? ` – "${d.publish_note}"` : ''}</div>}
      <div className="pub-opts">
        <b>Ai được xem</b>
        <label className="row"><input type="radio" checked={aud.all} onChange={() => setAud({ ...aud, all: true })} /><I n="globe" />Toàn tập đoàn</label>
        <label className="row"><input type="radio" checked={!aud.all} onChange={() => setAud({ ...aud, all: false })} /><I n="users" />Chọn công ty / phòng ban</label>
        {!aud.all && <div className="feed-aud">{(companies.data || []).map((c) => (
          <div key={c.id}>
            <label className="row"><input type="checkbox" checked={aud.company_ids.includes(c.id)} onChange={() => tog('company_ids', c.id)} /><b>{c.name}</b> <small className="muted">(cả công ty)</small></label>
            {!aud.company_ids.includes(c.id) && (depts.data || []).filter((x) => x.company_id === c.id).map((x) => (
              <label key={x.id} className="row" style={{ paddingLeft: 22 }}><input type="checkbox" checked={aud.department_ids.includes(x.id)} onChange={() => tog('department_ids', x.id)} />{x.name}</label>))}
          </div>))}</div>}
        <label className="row"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /><I n="pushpin" />Ghim lên đầu bảng tin</label>
        <label className="row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /><I n="check" />Yêu cầu mọi người xác nhận đã đọc</label>
      </div>
      {(mode === 'review' || !direct) && <Field label={mode === 'review' ? 'Ghi chú (khi trả lại)' : 'Ghi chú gửi người duyệt (tùy chọn)'}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
    </Modal>
  );
}

/* ---------- Thêm / sửa văn bản ---------- */
function DocModal({ doc, kind, companies, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const dir = useFetch(() => api.get('/users/directory'), []);
  const tpls = useFetch(() => api.get('/office/templates'), []);
  const [f, setF] = useState(doc ? { ...doc, files: undefined } : {
    kind: kind || 'outgoing', company_id: user.company_id || '', doc_no: '', seq: '', seq_label: '', symbol: '', doc_date: todayStr(), received_date: kind === 'incoming' ? todayStr() : '',
    effective_date: '', subject: '', content: '', doc_type: '', sender: '', recipient: '', signer: '', drafter: user.full_name, number_taker: user.full_name, storage: '',
    handler_id: '', urgency: 'normal', status: kind === 'incoming' ? 'new' : 'issued', due_date: '', note: '', template_id: '',
  });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const suggest = async (o = {}) => {
    const g = { ...f, ...o };
    const r = await api.get('/office/next-no' + qs({ kind: g.kind, company_id: g.company_id, date: g.doc_date || todayStr() })).catch(() => null);
    if (r) setF({ ...g, seq: r.seq, seq_label: String(r.seq), symbol: r.symbol || '', doc_no: r.doc_no });
    else setF(g);
  };
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { ...f, company_id: f.company_id || null, handler_id: f.handler_id || null, template_id: f.template_id || null,
        files: await Promise.all(files.map(async (x) => ({ file_name: x.name, mime: x.type, data: await fileToBase64(x) }))) };
      const r = doc ? await api.put(`/office/docs/${doc.id}`, body) : await api.post('/office/docs', body);
      toast(doc ? 'Đã cập nhật' : 'Đã thêm văn bản'); onSaved(r.id || doc.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const inc = f.kind === 'incoming';
  return (
    <Modal wide title={doc ? `Sửa: ${doc.doc_no || doc.subject}` : `Thêm ${KIND[f.kind].toLowerCase()}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !f.subject.trim()} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Loại văn bản"><select value={f.kind} onChange={(e) => suggest({ kind: e.target.value })} disabled={!!doc}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Công ty"><select value={f.company_id || ''} onChange={(e) => suggest({ company_id: e.target.value })}><option value="">—</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Số, ký hiệu VB" hint={!doc ? <button type="button" className="link" onClick={() => suggest()}><I n="refresh" />Lấy số tiếp theo</button> : null}><input value={f.doc_no || ''} onChange={set('doc_no')} placeholder="vd 33/2026/CV-AMACCAO" /></Field>
        <Field label={inc ? 'Ngày đến' : 'Ngày tháng lấy số'}><input type="date" value={f.doc_date || ''} onChange={set('doc_date')} /></Field>
        <Field label={inc ? 'Ngày văn bản' : 'Ngày hiệu lực của VB'}><input type="date" value={f.effective_date || ''} onChange={set('effective_date')} /></Field>
        <Field label="Người lấy số"><input value={f.number_taker || ''} onChange={set('number_taker')} /></Field>
      </div>
      <Field label="Trích yếu VB" required><textarea rows={2} value={f.subject} onChange={set('subject')} autoFocus /></Field>
      <div className="form-grid">
        {inc ? <Field label="Nơi gửi (cơ quan ban hành)"><input value={f.sender || ''} onChange={set('sender')} /></Field>
          : <Field label="Nơi gửi đến"><textarea rows={2} value={f.recipient || ''} onChange={set('recipient')} /></Field>}
        <Field label="Người soạn"><input value={f.drafter || ''} onChange={set('drafter')} /></Field>
        <Field label="Người ký"><input value={f.signer || ''} onChange={set('signer')} /></Field>
        <Field label="Nơi lưu"><input value={f.storage || ''} onChange={set('storage')} placeholder="vd VPTĐ - Bản photo không dấu" list="office-storage" /></Field>
        <Field label="Người xử lý / phụ trách"><select value={f.handler_id || ''} onChange={(e) => setF({ ...f, handler_id: e.target.value ? Number(e.target.value) : '' })}><option value="">—</option>{(dir.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name} – {u.department_name || ''}</option>)}</select></Field>
        <Field label="Hạn xử lý"><input type="date" value={f.due_date || ''} onChange={set('due_date')} /></Field>
        <Field label="Độ khẩn"><select value={f.urgency} onChange={set('urgency')}>{Object.entries(URG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Trạng thái"><select value={f.status} onChange={set('status')}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Field>
        {!doc && <Field label="Tạo từ mẫu" hint="Tệp mẫu được đính kèm vào văn bản"><select value={f.template_id} onChange={set('template_id')}><option value="">—</option>
          {(tpls.data || []).filter((t) => t.kind === f.kind).map((t) => <option key={t.id} value={t.id}>{t.name}{t.company_name ? ` – ${t.company_name}` : ''}</option>)}</select></Field>}
      </div>
      <datalist id="office-storage">{['VPTĐ - Bản photo không dấu', 'VPTĐ - Bản gốc không dấu', 'VPTĐ - Bản gốc có dấu', 'Ban VPTĐ - Bản SCAN', 'BTC lưu', 'Chưa đưa'].map((x) => <option key={x} value={x} />)}</datalist>
      <Field label="Ghi chú"><textarea rows={2} value={f.note || ''} onChange={set('note')} /></Field>
      <FilePicker files={files} setFiles={setFiles} title="Kéo thả bản scan / file văn bản vào đây" hint="PDF, Word, ảnh…" />
    </Modal>
  );
}

/* ---------- Chi tiết ---------- */
function DocDetail({ id, companies, onClose, onChanged }) {
  const pubOn = isOn(useAuth().user, 'office_publish');
  const toast = useToast();
  const { data: d, reload } = useFetch(() => api.get(`/office/docs/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  const [pub, setPub] = useState(null);
  if (!d) return <Modal title="Văn bản" onClose={onClose}><Loading /></Modal>;
  const st = async (s) => { await api.post(`/office/docs/${d.id}/status`, { status: s }); reload(); onChanged(); };
  const inc = d.kind === 'incoming';
  const rows = [['Công ty', d.company_name], ['Số, ký hiệu', d.doc_no], [inc ? 'Ngày đến' : 'Ngày lấy số', fmtDate(d.doc_date)], [inc ? 'Ngày văn bản' : 'Ngày hiệu lực', fmtDate(d.effective_date)],
    [inc ? 'Nơi gửi' : 'Nơi gửi đến', inc ? d.sender : d.recipient], ['Người lấy số', d.number_taker], ['Người soạn', d.drafter], ['Người ký', d.signer], ['Nơi lưu', d.storage],
    ['Người xử lý', d.handler_name], ['Hạn xử lý', fmtDate(d.due_date)], ['Độ khẩn', URG[d.urgency]], ['Ghi chú', d.note], ['Người tạo', d.created_by_name]];
  return (
    <>
      <Modal wide title={<><Badge color={KIND_COLOR[d.kind]}>{KIND[d.kind]}</Badge> {d.doc_no}</>} onClose={onClose}
        footer={<>
          {d.can_edit && <button className="btn btn-ghost" style={{ color: 'var(--red)' }} onClick={async () => { if (confirm('Xóa văn bản này?')) { try { await api.del(`/office/docs/${d.id}`); toast('Đã xóa'); onChanged(); onClose(); } catch (e) { toast(e.message, 'err'); } } }}>Xóa</button>}
          <span className="right" />
          {d.can_edit && inc && d.status !== 'done' && <button className="btn btn-ghost" onClick={() => st(d.status === 'new' ? 'processing' : 'done')}>{d.status === 'new' ? 'Nhận xử lý' : <><I n="check" />Đã xử lý xong</>}</button>}
          {pubOn && d.publishable && d.publish_status !== 'published' && (d.can_publish && d.publish_status === 'requested'
            ? <button className="btn btn-green" onClick={() => setPub('review')}><I n="megaphone" />Duyệt ban hành</button>
            : (d.can_edit || d.can_publish) && d.publish_status !== 'requested' && <button className="btn btn-green" onClick={() => setPub('request')}><I n="megaphone" />{d.can_publish ? 'Ban hành lên bảng tin' : d.publish_status === 'rejected' ? 'Đề nghị ban hành lại' : 'Đề nghị ban hành lên bảng tin'}</button>)}
          {d.can_edit && <button className="btn" onClick={() => setEdit(true)}>Sửa</button>}
        </>}>
        <h3 style={{ marginTop: 0 }}>{d.subject}</h3>
        <div className="row" style={{ marginBottom: 8 }}><SB v={d.status} /><PB v={d.publish_status} />{d.urgency !== 'normal' && <Badge color="red">{URG[d.urgency]}</Badge>}</div>
        {d.publish_status === 'requested' && <div className="warn" style={{ margin: '0 0 10px' }}>Đã gửi đề nghị ban hành lên bảng tin{d.publish_requested_name ? ` (${d.publish_requested_name}` : ''}{d.publish_requested_at ? `, ${new Date(d.publish_requested_at).toLocaleString('vi-VN')})` : d.publish_requested_name ? ')' : ''} – đang chờ lãnh đạo duyệt.</div>}
        {d.publish_status === 'rejected' && <div className="error" style={{ margin: '0 0 10px' }}>{d.publish_reviewed_name || 'Lãnh đạo'} chưa duyệt đăng bảng tin{d.publish_note ? `: ${d.publish_note}` : ''}. Sửa văn bản rồi bấm "Đề nghị ban hành lại".</div>}
        {d.publish_status === 'published' && <div className="info" style={{ margin: '0 0 10px' }}>Đã đăng lên bảng tin{d.publish_reviewed_name ? ` (duyệt bởi ${d.publish_reviewed_name}, ${new Date(d.publish_reviewed_at).toLocaleString('vi-VN')})` : ''}. {d.feed_post_id && <a href={`/?post=${d.feed_post_id}`}>Xem bài trên bảng tin →</a>}</div>}
        <dl className="kv" style={{ gridTemplateColumns: '140px 1fr' }}>{rows.filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd className="pre">{v}</dd></Fragment>)}</dl>
        <h3>Tệp đính kèm ({d.files.length})</h3>
        {!d.files.length ? <Empty>Chưa có tệp</Empty> : d.files.map((x) => (
          <div key={x.id} className="check-row">
            <button className="link" style={{ flex: 1, textAlign: 'left' }} onClick={async () => window.open(await blobUrl(`/office/files/${x.id}`), '_blank')}><I n="clip" />{x.file_name}</button>
            <small className="muted">{x.size ? `${Math.ceil(x.size / 1024)} KB` : ''}</small>
            <button className="icon-btn" title="Tải về" onClick={() => download(`/office/files/${x.id}?download=1`, x.file_name)}><I n="download" /></button>
            {d.can_edit && <button className="icon-btn" title="Xóa tệp" onClick={async () => { if (confirm('Xóa tệp?')) { await api.del(`/office/files/${x.id}`); reload(); } }}><I n="x" /></button>}
          </div>
        ))}
      </Modal>
      {edit && <DocModal doc={d} companies={companies} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); onChanged(); }} />}
      {pub && <PublishModal d={d} mode={pub} onClose={() => setPub(null)} onDone={() => { setPub(null); reload(); onChanged(); }} />}
    </>
  );
}

/* ---------- Nhập sổ theo dõi từ Excel ---------- */
function ImportBook({ companies, onClose, onDone }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [kind, setKind] = useState('outgoing');
  const [pv, setPv] = useState(null);
  const [map, setMap] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (mode, m = map) => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post('/office/import', { data: await fileToBase64(files[0]), mode, kind, sheet_map: m });
      if (mode === 'preview') setPv(r);
      else {
        toast(`Đã nhập: thêm ${r.done.created}, cập nhật ${r.done.updated}${r.done.companies ? `, tạo ${r.done.companies} công ty` : ''}${r.done.errors.length ? ` · ${r.done.errors.length} lỗi` : ''}`, r.done.errors.length ? 'err' : undefined);
        if (r.done.errors.length) setErr(r.done.errors.slice(0, 30).join('\n')); else onDone();
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const setSheet = (sheet, v) => { const m = { ...map, [sheet]: v }; setMap(m); run('preview', m); };
  return (
    <Modal wide title="Nhập sổ theo dõi văn bản từ Excel" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button>
        {!pv ? <button className="btn" disabled={busy || !files.length} onClick={() => run('preview')}>{busy ? 'Đang đọc…' : 'Kiểm tra file'}</button>
          : <button className="btn" disabled={busy || !pv.total} onClick={() => run('commit')}>{busy ? 'Đang nhập…' : `Nhập ${pv.total} văn bản`}</button>}</>}>
      <div className="muted" style={{ marginBottom: 8 }}>Đúng mẫu <b>SỔ THEO DÕI CÔNG VĂN</b> của Tập đoàn: mỗi sheet là sổ của 1 công ty (dòng 2 ghi tên công ty), cột Người lấy số, Ngày tháng lấy số, Số ký hiệu VB, Số, Ký hiệu, Ngày hiệu lực, Trích yếu, Nơi gửi đến, Người soạn, Người ký, Nơi lưu. Nhập lại nhiều lần không bị trùng (khớp theo công ty + số ký hiệu).</div>
      {err && <div className="error pre">{err}</div>}
      <div className="form-grid">
        <Field label="Loại sổ"><select value={kind} onChange={(e) => { setKind(e.target.value); setPv(null); }}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      <FilePicker files={files} setFiles={(fn) => { setFiles((cur) => (typeof fn === 'function' ? fn(cur) : fn).slice(-1)); setPv(null); setMap({}); }} accept=".xls,.xlsx" title="Kéo thả file sổ công văn (.xls / .xlsx)" hint="vd CÔNG VĂN ĐI 2026.xls" />
      {pv && (
        <div className="table-wrap" style={{ marginTop: 10, maxHeight: '50vh' }}>
          <table>
            <thead><tr><th>Sheet</th><th>Tên trong sổ</th><th>Số VB</th><th>Công ty trong hệ thống</th><th>Ví dụ</th></tr></thead>
            <tbody>{pv.sheets.map((s) => {
              const v = map[s.sheet];
              const sel = s.skip ? 'skip' : s.company_id ? String(s.company_id) : 'new';
              return (
                <tr key={s.sheet} style={s.skip ? { opacity: 0.5 } : !s.company_id ? { background: 'var(--amber-bg)' } : null}>
                  <td><b>{s.sheet}</b></td><td><small>{s.company_title}</small></td><td>{s.rows}{s.no_date ? <small className="muted"> ({s.no_date} chưa ngày)</small> : ''}</td>
                  <td><select style={{ maxWidth: 320 }} value={sel} onChange={(e) => {
                    const x = e.target.value;
                    if (x === 'new') { const n = prompt('Tên công ty mới', s.new_company || s.company_title); if (n?.trim()) setSheet(s.sheet, `new:${n.trim()}`); }
                    else setSheet(s.sheet, x === 'skip' ? 'skip' : Number(x));
                  }}>
                    {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value="new">{s.new_company ? `+ Tạo mới: ${s.new_company}` : '+ Tạo công ty mới…'}</option>
                    <option value="skip">— Bỏ qua sheet này —</option>
                  </select>{s.auto && s.company_id ? <small className="muted"> tự nhận</small> : null}{v === undefined && !s.company_id ? <small className="muted"> sẽ tạo mới</small> : null}</td>
                  <td><small className="muted">{s.sample.map((x) => x.doc_no).filter(Boolean).slice(0, 2).join(', ')}</small></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/* ---------- Kho mẫu ---------- */
function Templates({ companies }) {
  const toast = useToast();
  const { user } = useAuth();
  const { data, loading, reload } = useFetch(() => api.get('/office/templates'), []);
  const [up, setUp] = useState(null);
  const canEdit = user.role !== 'employee';
  const save = async () => {
    try {
      await api.post('/office/templates', { items: await Promise.all(up.files.map(async (x) => ({ kind: up.kind, company_id: up.company_id ? Number(up.company_id) : null,
        name: x.name.replace(/\.[^.]+$/, ''), file_name: x.name, mime: x.type, data: await fileToBase64(x) }))) });
      toast(`Đã thêm ${up.files.length} mẫu`); setUp(null); reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div className="card">
      {canEdit && <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}><button className="btn" onClick={() => setUp({ kind: 'outgoing', company_id: '', files: [] })}><I n="plus" />Tải mẫu lên</button></div>}
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có mẫu văn bản — tải mẫu công văn đi / đến, thông báo, quyết định lên để dùng lại</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Tên mẫu</th><th>Loại</th><th>Công ty</th><th>Tệp</th><th>Người tải</th><th /></tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.id}>
              <td><b>{t.name}</b>{t.description && <><br /><small className="muted">{t.description}</small></>}</td>
              <td><Badge color={KIND_COLOR[t.kind]}>{KIND[t.kind]}</Badge></td><td><small>{t.company_name || 'Dùng chung'}</small></td>
              <td><button className="link" onClick={() => download(`/office/templates/${t.id}/file`, t.file_name)}><I n="download" />{t.file_name}</button></td>
              <td><small>{t.created_by_name}</small></td>
              <td className="nowrap">{canEdit && <>
                <button className="icon-btn" title="Đổi tên" onClick={async () => { const n = prompt('Tên mẫu', t.name); if (n?.trim()) { await api.put(`/office/templates/${t.id}`, { kind: t.kind, company_id: t.company_id, name: n.trim(), description: t.description }); reload(); } }}><I n="edit" /></button>
                <button className="icon-btn" title="Xóa" onClick={async () => { if (confirm(`Xóa mẫu ${t.name}?`)) { await api.del(`/office/templates/${t.id}`); reload(); } }}><I n="x" /></button></>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {up && (
        <Modal title="Tải mẫu văn bản" onClose={() => setUp(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setUp(null)}>Hủy</button><button className="btn" disabled={!up.files.length} onClick={save}>Lưu {up.files.length} mẫu</button></>}>
          <div className="form-grid">
            <Field label="Loại"><select value={up.kind} onChange={(e) => setUp({ ...up, kind: e.target.value })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Công ty"><select value={up.company_id} onChange={(e) => setUp({ ...up, company_id: e.target.value })}><option value="">Dùng chung</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          </div>
          <FilePicker files={up.files} setFiles={(fn) => setUp((u) => ({ ...u, files: typeof fn === 'function' ? fn(u.files) : fn }))} title="Kéo thả file mẫu (Word, Excel, PDF) — chọn được nhiều" />
        </Modal>
      )}
    </div>
  );
}

/* ---------- Trang chính ---------- */
const periodRange = (g, start) => {
  if (!start) return {};
  const d = new Date(start + 'T00:00:00');
  const e = new Date(d);
  if (g === 'week') e.setDate(e.getDate() + 6); else if (g === 'month') e.setMonth(e.getMonth() + 1, 0); else e.setFullYear(e.getFullYear(), 11, 31);
  const s = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return { from: s(d), to: s(e) };
};
const periodLabel = (g, p) => (!p ? '(Chưa có ngày)' : g === 'week' ? `Tuần ${p.split('W')[1]}/${p.slice(0, 4)}` : g === 'month' ? `Tháng ${p.slice(5)}/${p.slice(0, 4)}` : g === 'year' ? `Năm ${p}` : p);

export default function Office() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || '';
  const view = sp.get('view') || 'list';
  const [f, setF] = useState({ company_id: '', year: String(new Date().getFullYear()), q: '', status: '', from: '', to: '' });
  const companies = useFetch(() => api.get('/companies'), []);
  const params = { ...f, kind: tab === 'templates' ? '' : tab };
  const list = useFetch(() => (tab === 'templates' || view !== 'list' ? Promise.resolve(null) : api.get('/office/docs' + qs(params))), [tab, view, JSON.stringify(params)]);
  const stats = useFetch(() => (tab === 'templates' || view === 'list' ? Promise.resolve(null) : api.get('/office/stats' + qs({ ...params, group: view }))), [tab, view, JSON.stringify(params)]);
  const sum = useFetch(() => api.get('/office/stats' + qs({ ...params, kind: '', group: 'year' })), [JSON.stringify({ ...params, kind: '' })]);
  const [modal, setModal] = useState(null);
  const [open, setOpen] = useState(sp.get('doc') ? Number(sp.get('doc')) : null);
  const queue = useFetch(() => (isOn(user, 'office_publish') ? api.get('/office/publish-queue').catch(() => []) : Promise.resolve([])), []);
  const [collapsed, setCollapsed] = useState({});
  const comps = companies.data || [];
  const groups = useMemo(() => {
    const m = new Map();
    for (const d of list.data || []) { const k = d.company_name || '(Chưa gán công ty)'; if (!m.has(k)) m.set(k, []); m.get(k).push(d); }
    return [...m.entries()];
  }, [list.data]);
  const tot = (sum.data || []).reduce((a, r) => { ['incoming', 'outgoing', 'notice', 'decision', 'pending', 'overdue'].forEach((k) => { a[k] = (a[k] || 0) + r[k]; }); return a; }, {});
  const reload = () => { list.reload(); stats.reload(); sum.reload(); queue.reload(); };
  const inc = tab === 'incoming';
  return (
    <>
      <div className="page-head">
        <div><h1>Office – Văn thư</h1><div className="sub">Công văn đến, công văn đi, thông báo, quyết định — theo dõi theo công ty, tuần, tháng, năm</div></div>
        <div className="row">
          {tab !== 'templates' && <>
            <button className="btn btn-ghost" onClick={() => download('/office/export' + qs({ ...params, kind: tab || 'outgoing' }), `so-theo-doi-${tab || 'outgoing'}.xlsx`)}><I n="download" />Xuất sổ Excel</button>
            {user.role !== 'employee' && <button className="btn btn-ghost" onClick={() => setModal('import')}><I n="upload" />Nhập sổ Excel</button>}
            {isOn(user, 'office_nd30') && <button className="btn btn-ghost nd-btn" onClick={() => setModal('nd30')} title="Soạn Quyết định / Công văn / Thông báo đúng thể thức Nghị định 30/2020/NĐ-CP"><I n="zap" />Soạn văn bản chuẩn NĐ 30</button>}
            <button className="btn" onClick={() => setModal('new')}><I n="plus" />Thêm văn bản</button>
          </>}
        </div>
      </div>
      <div className="stats">
        <Stat label="Công văn đến" value={tot.incoming || 0} /><Stat label="Công văn đi" value={tot.outgoing || 0} />
        <Stat label="Thông báo" value={tot.notice || 0} /><Stat label="Quyết định" value={tot.decision || 0} />
        <Stat label="Đang chờ xử lý" value={tot.pending || 0} sub={tot.overdue ? `${tot.overdue} quá hạn` : ''} tone={tot.overdue ? 'red' : ''} />
      </div>
      {(queue.data || []).length > 0 && <div className="warn pub-queue"><b><I n="megaphone" /> {queue.data.length} văn bản chờ duyệt ban hành lên bảng tin:</b>
        {queue.data.map((q) => <button key={q.id} className="link" onClick={() => setOpen(q.id)}>{KIND[q.kind]} {q.doc_no} – {q.subject}{q.requested_by ? ` (${q.requested_by})` : ''}</button>)}</div>}
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k, view })}>{l}</button>)}</div>
      {tab === 'templates' ? <Templates companies={comps} /> : (
        <div className="card">
          <div className="filters">
            <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">Tất cả công ty</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select value={f.year} onChange={(e) => setF({ ...f, year: e.target.value, from: '', to: '' })}><option value="">Mọi năm</option>{[0, 1, 2, 3, 4].map((i) => { const y = new Date().getFullYear() - i; return <option key={y} value={y}>{y}</option>; })}</select>
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Mọi trạng thái</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>
            <input placeholder="Tìm số, trích yếu, nơi gửi/nhận, người ký…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
            <ViewSwitch value={view} onChange={(v) => setSp({ tab, view: v })} views={VIEWS} />
          </div>
          {(f.from || f.to) && <div className="info">Đang lọc {fmtDate(f.from)} → {fmtDate(f.to)} <button className="link" onClick={() => setF({ ...f, from: '', to: '' })}>Bỏ lọc</button></div>}
          {view === 'list' ? (
            list.loading && !list.data ? <Loading /> : !groups.length ? <Empty>Chưa có văn bản</Empty> : (
              <div className="table-wrap" style={{ maxHeight: '64vh' }}>
                <table>
                  <thead><tr><th>Số, ký hiệu VB</th>{!tab && <th>Loại</th>}<th>{inc ? 'Ngày đến' : 'Ngày lấy số'}</th><th>{inc ? 'Ngày VB' : 'Ngày hiệu lực'}</th><th style={{ minWidth: 280 }}>Trích yếu VB</th>
                    <th>{inc ? 'Nơi gửi' : 'Nơi gửi đến'}</th><th>Người soạn</th><th>Người ký</th><th>Nơi lưu</th><th>Người lấy số</th><th>Trạng thái</th></tr></thead>
                  <tbody>{groups.map(([comp, docs]) => [
                    <tr key={comp} className="clickable" onClick={() => setCollapsed({ ...collapsed, [comp]: !collapsed[comp] })} style={{ background: 'var(--primary-50)' }}>
                      <td colSpan={tab ? 10 : 11}><b><I n={collapsed[comp] ? 'right' : 'down'} /> {comp}</b> <small className="muted">{docs.length} văn bản</small></td></tr>,
                    ...(collapsed[comp] ? [] : docs.map((d) => (
                      <tr key={d.id} className="clickable" onClick={() => setOpen(d.id)}>
                        <td className="nowrap"><b>{d.doc_no || '—'}</b>{d.file_count > 0 && <small> <I n="clip" />{d.file_count}</small>}</td>
                        {!tab && <td><Badge color={KIND_COLOR[d.kind]}>{KIND[d.kind]}</Badge></td>}
                        <td className="nowrap">{fmtDate(d.doc_date)}</td><td className="nowrap">{fmtDate(d.effective_date)}</td>
                        <td>{d.subject}{d.urgency !== 'normal' && <Badge color="red">{URG[d.urgency]}</Badge>}</td>
                        <td><small className="pre">{(d.kind === 'incoming' ? d.sender : d.recipient) || ''}</small></td>
                        <td><small>{d.drafter}</small></td><td><small>{d.signer}</small></td><td><small>{d.storage}</small></td><td><small>{d.number_taker}</small></td>
                        <td><SB v={d.status} /><PB v={d.publish_status} />{d.overdue && <Badge color="red">Quá hạn</Badge>}</td>
                      </tr>
                    ))),
                  ])}</tbody>
                </table>
              </div>
            )
          ) : (
            stats.loading && !stats.data ? <Loading /> : !stats.data?.length ? <Empty>Chưa có dữ liệu</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>{view === 'company' ? 'Công ty' : 'Kỳ'}</th><th className="num">CV đến</th><th className="num">CV đi</th><th className="num">Thông báo</th><th className="num">Quyết định</th>
                  <th className="num">Tổng</th><th className="num">Chờ xử lý</th><th className="num">Quá hạn</th><th style={{ width: 200 }} /></tr></thead>
                <tbody>{stats.data.map((r) => {
                  const max = Math.max(...stats.data.map((x) => x.total));
                  return (
                    <tr key={r.period || 'none'} className="clickable" onClick={() => {
                      if (view === 'company') { setF({ ...f, company_id: r.start ? String(r.start) : '' }); setSp({ tab, view: 'list' }); }
                      else if (r.start) { setF({ ...f, ...periodRange(view, r.start), year: '' }); setSp({ tab, view: 'list' }); }
                    }}>
                      <td><b>{periodLabel(view, r.period)}</b></td><td className="num">{r.incoming || ''}</td><td className="num">{r.outgoing || ''}</td><td className="num">{r.notice || ''}</td><td className="num">{r.decision || ''}</td>
                      <td className="num"><b>{r.total}</b></td><td className="num">{r.pending || ''}</td><td className={`num ${r.overdue ? 'overdue' : ''}`}>{r.overdue || ''}</td>
                      <td><div style={{ height: 8, background: 'var(--primary)', borderRadius: 4, width: `${(r.total / max) * 100}%` }} /></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            )
          )}
        </div>
      )}
      {modal === 'new' && <DocModal kind={tab || 'outgoing'} companies={comps} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); reload(); setOpen(id); }} />}
      {modal === 'nd30' && <OfficeNd30 companies={comps} defaultKind={tab} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); reload(); setOpen(id); }} />}
      {modal === 'import' && <ImportBook companies={comps} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {open && <DocDetail id={open} companies={comps} onClose={() => { setOpen(null); if (sp.get('doc')) setSp({ tab, view }); }} onChanged={reload} />}
    </>
  );
}
