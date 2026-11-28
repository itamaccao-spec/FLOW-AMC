/**
 * Soạn văn bản theo thể thức Nghị định 30/2020/NĐ-CP: Quyết định, Công văn, Thông báo.
 *  - Nhập theo mẫu (form) hoặc dán nội dung thô / tải file Word nháp → bấm "Chuẩn hóa NĐ 30"
 *  - Kiểm tra lỗi thể thức tự động, xem trước trang A4, tải file Word chuẩn, lưu vào sổ văn bản
 */
import { useEffect, useRef, useState } from 'react';
import { api, downloadPost } from '../../api';
import { Modal, Field, useToast, fileToBase64 } from '../../components/ui';
import I from '../../components/Icon';

const KINDS = [['decision', 'Quyết định'], ['outgoing', 'Công văn'], ['notice', 'Thông báo']];
const SIGN = [['', 'Ký trực tiếp'], ['KT.', 'KT. (ký thay)'], ['TM.', 'TM. (thay mặt tập thể)'], ['TL.', 'TL. (thừa lệnh)'], ['TUQ.', 'TUQ. (thừa ủy quyền)'], ['Q.', 'Q. (quyền)']];
const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
const pad2 = (n) => String(n).padStart(2, '0');
const dateLine = (place, d) => {
  const [y, m, dd] = (d || new Date().toISOString().slice(0, 10)).split('-').map(Number);
  return `${place || 'Hà Nội'}, ngày ${pad2(dd)} tháng ${m <= 2 ? pad2(m) : m} năm ${y}`;
};
const blank = (kind) => ({
  kind, parent_org: '', org: '', number: '', symbol: '', place: 'Hà Nội', date: new Date().toISOString().slice(0, 10), subject: '',
  authority: '', bases: kind === 'decision' ? 'Căn cứ Luật Doanh nghiệp ngày 17 tháng 6 năm 2020;\nCăn cứ Điều lệ tổ chức và hoạt động của Công ty;' : '', proposal: '',
  articles: kind === 'decision' ? ['', '', 'Quyết định này có hiệu lực kể từ ngày ký. Các ông (bà) … chịu trách nhiệm thi hành Quyết định này.'] : [],
  greeting: '', body: '', recipients: kind === 'decision' ? 'Như Điều 3;\nLưu: VT.' : 'Như trên;\nLưu: VT.', sign_mode: '', sign_authority: '', signer_title: '', signer_name: '',
});
/** form (chuỗi nhiều dòng) → spec gửi máy chủ */
const toSpec = (f) => ({ ...f, bases: lines(f.bases), greeting: lines(f.greeting), body: lines(f.body), recipients: lines(f.recipients), articles: f.articles.filter((a) => a.trim()) });
/** spec đã chuẩn hóa → form */
const toForm = (s) => ({ ...s, bases: (s.bases || []).join('\n'), greeting: (s.greeting || []).join('\n'), body: (s.body || []).join('\n'),
  recipients: (s.recipients || []).map((r) => r.replace(/^- /, '')).join('\n'), articles: s.articles?.length ? s.articles : [''] });

export default function OfficeNd30({ companies, defaultKind, onClose, onSaved }) {
  const toast = useToast();
  const [company, setCompany] = useState('');
  const [f, setF] = useState(() => blank(defaultKind && defaultKind !== 'incoming' ? defaultKind : 'decision'));
  const [mode, setMode] = useState('form');
  const [raw, setRaw] = useState('');
  const [pv, setPv] = useState(null); // { spec (đã chuẩn hóa), issues }
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // số, ký hiệu, tên cơ quan mặc định theo công ty + loại văn bản
  const loadDefaults = async (kind, cid, keep) => {
    try {
      const d = await api.get(`/office/nd30/defaults?kind=${kind}${cid ? `&company_id=${cid}` : ''}`);
      if (!company && d.company_id) setCompany(String(d.company_id));
      setF((x) => ({ ...x, kind, number: d.number, symbol: d.symbol, org: keep && x.org ? x.org : d.org || x.org,
        authority: kind === 'decision' && !x.authority && d.org ? `TỔNG GIÁM ĐỐC ${d.org}` : x.authority }));
    } catch { /* bỏ qua */ }
  };
  useEffect(() => { loadDefaults(f.kind, null); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // kiểm tra thể thức + xem trước (chờ 0,5 giây sau khi gõ)
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => { try { setPv(await api.post('/office/nd30/check', toSpec(f))); } catch { /* bỏ qua */ } }, 500);
    return () => clearTimeout(timer.current);
  }, [f]);

  const changeKind = (k) => { const b = blank(k); setF({ ...b, org: f.org, parent_org: f.parent_org, place: f.place, date: f.date, sign_mode: f.sign_mode, sign_authority: f.sign_authority, signer_title: f.signer_title, signer_name: f.signer_name, subject: f.subject }); loadDefaults(k, company, true); };
  const standardize = async () => {
    setBusy(true);
    try {
      if (mode === 'raw') {
        const r = await api.post('/office/nd30/normalize', { text: raw, hint: { kind: f.kind } });
        // tự chọn công ty ban hành theo tên cơ quan trong văn bản
        const nm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
        const co = companies.find((c) => nm(c.name) === nm(r.spec.org));
        if (co) {
          setCompany(String(co.id));
          if (!r.spec.symbol || !r.spec.number) {
            const d = await api.get(`/office/nd30/defaults?kind=${r.spec.kind}&company_id=${co.id}`);
            r.spec.number = r.spec.number || d.number; r.spec.symbol = r.spec.symbol || d.symbol;
          }
        }
        for (const k of ['org', 'number', 'symbol']) if (!r.spec[k]) r.spec[k] = f[k];
        setF(toForm(r.spec)); setMode('form'); toast(`Đã chuẩn hóa theo NĐ 30 – ${r.issues.length ? `còn ${r.issues.length} lưu ý` : 'đủ thể thức'}`);
      } else {
        const r = await api.post('/office/nd30/check', toSpec(f));
        setF(toForm(r.spec)); toast('Đã chuẩn hóa dấu câu, viết hoa, căn cứ, nơi nhận theo NĐ 30');
      }
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const pickFile = async (file) => {
    if (!file) return; setBusy(true);
    try { const r = await api.post('/office/nd30/extract', { file: await fileToBase64(file), file_name: file.name }); setRaw(r.text); toast('Đã đọc nội dung file – bấm "Chuẩn hóa NĐ 30"'); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const word = async () => { try { await downloadPost('/office/nd30/docx', toSpec(f), `${f.kind === 'decision' ? 'QD' : f.kind === 'notice' ? 'TB' : 'CV'}-${f.number || 'du-thao'}.docx`); } catch (e) { toast(e.message, 'err'); } };
  const save = async (status) => {
    setBusy(true);
    try { const r = await api.post('/office/nd30/save', { spec: toSpec(f), company_id: company ? Number(company) : null, status }); toast('Đã lưu vào sổ văn bản kèm file Word chuẩn'); onSaved?.(r.id); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const errors = (pv?.issues || []).filter((x) => x.lvl === 'error').length;

  return (
    <Modal title="Soạn văn bản chuẩn Nghị định 30/2020/NĐ-CP" onClose={onClose} wide
      footer={<>
        <span className={`nd-stat ${errors ? 'bad' : 'ok'}`}>{pv ? (errors ? `${errors} lỗi thể thức` : 'Đúng thể thức NĐ 30') : ''}</span>
        <button type="button" className="btn btn-ghost" onClick={word}><I n="download" />Tải file Word</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save('draft')}>Lưu dự thảo vào sổ</button>
        <button type="button" className="btn" disabled={busy || errors > 0} title={errors ? 'Sửa hết lỗi thể thức trước khi ban hành' : ''} onClick={() => save('issued')}><I n="check" />Lưu & ban hành</button>
      </>}>
      <div className="nd-top">
        <div className="seg">{KINDS.map(([k, l]) => <button key={k} type="button" className={f.kind === k ? 'active' : ''} onClick={() => changeKind(k)}>{l}</button>)}</div>
        <select value={company} onChange={(e) => { setCompany(e.target.value); loadDefaults(f.kind, e.target.value); }} style={{ width: 'auto', maxWidth: 340 }}>
          <option value="">— Công ty ban hành —</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="seg" style={{ marginLeft: 'auto' }}>{[['form', 'Nhập theo mẫu'], ['raw', 'Dán nội dung thô']].map(([k, l]) => <button key={k} type="button" className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>
        <button type="button" className="btn nd-std" disabled={busy || (mode === 'raw' && !raw.trim())} onClick={standardize}><I n="zap" />Chuẩn hóa NĐ 30</button>
      </div>
      <div className="nd-wrap">
        <div className="nd-form">
          {mode === 'raw' ? (
            <>
              <div className="fin-hint"><I n="info" size={14} /> Dán toàn bộ văn bản nháp (hoặc tải file Word / PDF) rồi bấm <b>Chuẩn hóa NĐ 30</b>: hệ thống tự tách tên cơ quan, số ký hiệu, trích yếu, căn cứ, các Điều, nơi nhận, người ký và trình bày lại đúng thể thức.</div>
              <label className="fin-drop" style={{ marginTop: 8 }}><input type="file" accept=".docx,.pdf,.txt" hidden onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ''; }} /><I n="file" size={22} /><div><b>Tải file Word (.docx) / PDF nháp</b><small>hoặc dán nội dung vào ô bên dưới</small></div></label>
              <textarea className="nd-raw" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={'QUYẾT ĐỊNH\nVề việc …\nCăn cứ …\nĐiều 1. …\nĐiều 2. …\nNơi nhận:\n- …\nGIÁM ĐỐC\nNguyễn Văn A'} />
            </>
          ) : (
            <>
              <div className="grid grid-2">
                <Field label="Cơ quan chủ quản (nếu có)"><input value={f.parent_org} onChange={set('parent_org')} placeholder="vd TẬP ĐOÀN AMACCAO" /></Field>
                <Field label="Cơ quan ban hành" required><input value={f.org} onChange={set('org')} /></Field>
                <Field label="Số" hint="Văn thư cấp số khi ban hành"><input value={f.number} onChange={set('number')} /></Field>
                <Field label="Ký hiệu" required><input value={f.symbol} onChange={set('symbol')} placeholder={f.kind === 'outgoing' ? 'vd AMACCAO-VP' : 'vd QĐ-AMACCAO'} /></Field>
                <Field label="Địa danh"><input value={f.place} onChange={set('place')} /></Field>
                <Field label="Ngày ban hành"><input type="date" value={f.date} onChange={set('date')} /></Field>
              </div>
              <Field label={f.kind === 'outgoing' ? 'Trích yếu (V/v …)' : 'Trích yếu'} required><input value={f.subject} onChange={set('subject')} placeholder={f.kind === 'decision' ? 'Về việc bổ nhiệm …' : f.kind === 'notice' ? 'Về việc nghỉ lễ …' : 'đề nghị thanh toán …'} /></Field>
              {f.kind === 'decision' && <>
                <Field label="Thẩm quyền ban hành" required><input value={f.authority} onChange={set('authority')} placeholder="TỔNG GIÁM ĐỐC CÔNG TY …" /></Field>
                <Field label="Căn cứ ban hành (mỗi căn cứ 1 dòng)" required><textarea rows={4} value={f.bases} onChange={set('bases')} /></Field>
                <Field label="Theo đề nghị của"><input value={f.proposal} onChange={set('proposal')} placeholder="Theo đề nghị của Trưởng phòng …" /></Field>
                <div className="nd-arts">
                  {f.articles.map((a, i) => (
                    <div key={i} className="nd-art"><b>Điều {i + 1}.</b>
                      <textarea rows={2} value={a} onChange={(e) => setF({ ...f, articles: f.articles.map((x, j) => (j === i ? e.target.value : x)) })} />
                      <button type="button" className="icon-btn" title="Xóa Điều" onClick={() => setF({ ...f, articles: f.articles.filter((_, j) => j !== i) })}><I n="x" /></button>
                    </div>
                  ))}
                  <button type="button" className="link" onClick={() => setF({ ...f, articles: [...f.articles, ''] })}><I n="plus" />Thêm Điều</button>
                </div>
              </>}
              {f.kind === 'outgoing' && <Field label="Kính gửi (mỗi nơi 1 dòng)" required><textarea rows={2} value={f.greeting} onChange={set('greeting')} /></Field>}
              {f.kind !== 'decision' && <Field label="Nội dung (mỗi đoạn 1 dòng)" required><textarea rows={7} value={f.body} onChange={set('body')} /></Field>}
              <Field label="Nơi nhận (mỗi nơi 1 dòng, dòng cuối “Lưu: VT, …”)"><textarea rows={3} value={f.recipients} onChange={set('recipients')} /></Field>
              <div className="grid grid-2">
                <Field label="Hình thức ký"><select value={f.sign_mode} onChange={set('sign_mode')}>{SIGN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                {f.sign_mode && <Field label="Chức vụ người đứng đầu / tập thể" required><input value={f.sign_authority} onChange={set('sign_authority')} placeholder={f.sign_mode === 'TM.' ? 'HỘI ĐỒNG QUẢN TRỊ' : 'TỔNG GIÁM ĐỐC'} /></Field>}
                <Field label="Chức vụ người ký" required><input value={f.signer_title} onChange={set('signer_title')} placeholder={f.sign_mode === 'KT.' ? 'PHÓ TỔNG GIÁM ĐỐC' : 'TỔNG GIÁM ĐỐC'} /></Field>
                <Field label="Họ tên người ký" required><input value={f.signer_name} onChange={set('signer_name')} /></Field>
              </div>
            </>
          )}
        </div>
        <div className="nd-side">
          <div className="nd-issues">
            <b><I n={errors ? 'warn' : 'ok'} size={15} /> Kiểm tra thể thức</b>
            {!pv ? <div className="muted">Đang kiểm tra…</div> : !pv.issues.length ? <div className="nd-ok">Văn bản đúng thể thức NĐ 30/2020/NĐ-CP</div>
              : pv.issues.map((x, i) => <div key={i} className={`nd-is ${x.lvl}`}>{x.text}</div>)}
          </div>
          {pv && <Preview s={pv.spec} />}
        </div>
      </div>
    </Modal>
  );
}

/** Xem trước trang A4 (tỷ lệ thu nhỏ) theo bố cục Phụ lục I NĐ 30 */
function Preview({ s }) {
  const sign = [s.sign_mode && `${s.sign_mode} ${s.sign_authority}`, s.signer_title].filter(Boolean);
  return (
    <div className="nd-page">
      <div className="nd-head">
        <div className="nd-l">
          {s.parent_org && <div>{s.parent_org}</div>}
          <div className="b">{s.org || 'TÊN CƠ QUAN, TỔ CHỨC'}</div><hr style={{ width: '40%' }} />
          <div className="nd-no">Số: {s.number || '\u00a0\u00a0\u00a0'}/{s.symbol || '…'}</div>
          {s.kind === 'outgoing' && s.subject && <div className="nd-vv">V/v {s.subject.charAt(0).toLowerCase() + s.subject.slice(1)}</div>}
        </div>
        <div className="nd-r">
          <div className="b">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div><div className="b nd-tn">Độc lập - Tự do - Hạnh phúc</div><hr style={{ width: '62%' }} />
          <div className="nd-date">{dateLine(s.place, s.date)}</div>
        </div>
      </div>
      {s.kind !== 'outgoing' && <div className="nd-title"><div className="b">{s.kind === 'decision' ? 'QUYẾT ĐỊNH' : 'THÔNG BÁO'}</div>{s.subject && <div className="b nd-ty">{s.subject}</div>}<hr style={{ width: '30%' }} /></div>}
      {s.kind === 'decision' ? <>
        {s.authority && <div className="nd-auth b">{s.authority}</div>}
        {s.bases.map((b, i) => <p key={i} className="nd-p i">{b}</p>)}
        {s.proposal && <p className="nd-p i">{s.proposal}</p>}
        <div className="nd-auth b">QUYẾT ĐỊNH:</div>
        {s.articles.map((a, i) => a.split('\n').map((l, j) => <p key={`${i}-${j}`} className="nd-p">{j === 0 && <b>Điều {i + 1}. </b>}{l}</p>))}
      </> : <>
        {s.kind === 'outgoing' && s.greeting.length > 0 && (s.greeting.length === 1 ? <div className="nd-kg">Kính gửi: {s.greeting[0]}</div>
          : <div className="nd-kg2"><div>Kính gửi:</div>{s.greeting.map((g) => <div key={g} className="nd-kgi">- {g}</div>)}</div>)}
        {s.body.map((b, i) => <p key={i} className="nd-p">{b}</p>)}
      </>}
      <div className="nd-foot">
        <div className="nd-recv"><div className="bi">Nơi nhận:</div>{s.recipients.map((r) => <div key={r}>{r}</div>)}</div>
        <div className="nd-sign">{sign.map((t) => <div key={t} className="b">{t}</div>)}<div className="nd-space" /><div className="b">{s.signer_name}</div></div>
      </div>
    </div>
  );
}
