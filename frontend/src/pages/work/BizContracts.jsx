/** Work+: Hợp đồng mua / bán – soạn theo mẫu, review nhiều người, duyệt nhiều cấp */
import { useEffect, useRef, useState } from 'react';
import { api, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Badge, Field, MoneyInput, UserMultiSelect, fileToBase64, useToast } from '../../components/ui';
import { fmtDate } from '../../constants';
import I from '../../components/Icon';

const ST_COLOR = { draft: 'gray', review: 'blue', approving: 'amber', approved: 'green', rejected: 'red', signed: 'green', cancelled: 'gray' };
const KIND_COLOR = { buy: 'blue', sell: 'green' };
const ACTION = { create: 'Tạo hợp đồng', edit: 'Sửa', upload: 'Tải lên bản Word', review: 'Gửi review', submit: 'Trình duyệt', approve: 'Duyệt', reject: 'Trả lại', sign: 'Đánh dấu đã ký', cancel: 'Huỷ' };
const vnd = (n) => (n == null || n === '' ? '—' : `${Number(n).toLocaleString('vi-VN')} đ`);
const dt = (t) => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
const useMeta = () => useFetch(() => api.get('/biz-contracts/meta'), []);

/* ---------------- Mẫu hợp đồng ---------------- */
function TemplateForm({ tpl, meta, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ name: tpl?.name || '', kind: tpl?.kind || 'all', mode: tpl?.format === 'docx' ? 'file' : 'text', content: tpl?.content || '' });
  const [file, setFile] = useState(null);
  const ta = useRef();
  const insert = (k) => {
    const el = ta.current; const s = el.selectionStart ?? f.content.length; const tag = `{{${k}}}`;
    setF({ ...f, content: f.content.slice(0, s) + tag + f.content.slice(el.selectionEnd ?? s) });
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = s + tag.length; }, 0);
  };
  const save = async () => {
    try {
      const body = { name: f.name, kind: f.kind, ...(f.mode === 'file' ? (file ? { file_name: file.name, file: await fileToBase64(file) } : {}) : { content: f.content }) };
      if (!tpl && f.mode === 'file' && !file) return toast('Chọn file Word mẫu', 'err');
      if (tpl) await api.put(`/biz-contracts/templates/${tpl.id}`, body); else await api.post('/biz-contracts/templates', body);
      toast('Đã lưu mẫu'); onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal wide title={tpl ? 'Sửa mẫu hợp đồng' : 'Thêm mẫu hợp đồng'} onClose={onClose} footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" onClick={save}>Lưu mẫu</button></>}>
      <div className="grid2">
        <Field label="Tên mẫu" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="vd: Hợp đồng mua bán thiết bị" /></Field>
        <Field label="Dùng cho"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="all">Mua và bán</option><option value="buy">Hợp đồng mua</option><option value="sell">Hợp đồng bán</option></select></Field>
      </div>
      {!tpl && <div className="seg" style={{ margin: '10px 0' }}>
        <button type="button" className={f.mode === 'text' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'text' })}><I n="copy" />Dán nội dung</button>
        <button type="button" className={f.mode === 'file' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'file' })}><I n="file" />Chọn file Word</button>
      </div>}
      {f.mode === 'text' ? <>
        <textarea ref={ta} rows={14} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} placeholder="Dán nội dung hợp đồng mẫu vào đây, rồi đặt con trỏ và bấm các trường bên dưới để chèn chỗ tự điền…" style={{ fontFamily: 'Times New Roman, serif', fontSize: 15 }} />
        <div className="bc-fields"><small className="muted">Bấm để chèn trường tự điền tại con trỏ:</small>
          {meta.fields.map(([k, l]) => <button key={k} type="button" className="chip" title={`{{${k}}}`} onClick={() => insert(k)}>{l}</button>)}</div>
      </> : <>
        <label className="btn btn-ghost"><I n="upload" />{file ? file.name : tpl ? 'Chọn file Word mới (không bắt buộc)' : 'Chọn file Word (.docx / .doc)'}<input type="file" hidden accept=".docx,.doc" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
        <div className="wp-guide" style={{ marginTop: 10 }}>Trong file Word, gõ trường tự điền dạng <b>{'{{ben_b_ten}}'}</b>, <b>{'{{tong_tien}}'}</b>, <b>{'{{tong_tien_bang_chu}}'}</b>… Danh sách trường:
          <div className="bc-fields">{meta.fields.map(([k, l]) => <span key={k} className="chip" title={l}>{`{{${k}}}`}</span>)}</div></div>
      </>}
    </Modal>
  );
}
function Templates({ meta, onClose }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/biz-contracts/templates'), []);
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const open = async (t) => setEdit(await api.get(`/biz-contracts/templates/${t.id}`));
  return (
    <Modal wide title="Mẫu hợp đồng" onClose={onClose} footer={<><button className="btn right" onClick={() => setEdit({})}><I n="plus" />Thêm mẫu</button></>}>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có mẫu – bấm “Thêm mẫu” để dán hoặc tải file Word</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Tên mẫu</th><th>Dùng cho</th><th>Dạng</th><th>Số trường</th><th /></tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.id}>
              <td><b>{t.name}</b><br /><small className="muted">{t.creator_name}</small></td>
              <td>{t.kind === 'all' ? 'Mua & bán' : meta.kinds[t.kind]}</td>
              <td>{t.format === 'docx' ? <a className="feed-link" onClick={() => download(`/biz-contracts/templates/${t.id}/file`, t.file_name)}><I n="file" />{t.file_name}</a> : 'Nội dung dán'}</td>
              <td>{t.fields.length}</td>
              <td className="nowrap">
                <button className="icon-btn" title="Xem" onClick={async () => setView(await api.get(`/biz-contracts/templates/${t.id}`))}><I n="eye" /></button>
                <button className="icon-btn" title="Sửa" onClick={() => open(t)}><I n="edit" /></button>
                <button className="icon-btn" title="Xoá" onClick={async () => { if (window.confirm(`Xoá mẫu "${t.name}"?`)) { try { await api.del(`/biz-contracts/templates/${t.id}`); reload(); } catch (e) { toast(e.message, 'err'); } } }}><I n="trash" /></button>
              </td>
            </tr>))}</tbody>
        </table></div>
      )}
      {edit && <TemplateForm tpl={edit.id ? edit : null} meta={meta} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {view && <Modal wide title={view.name} onClose={() => setView(null)}><div className="bc-doc">{view.content || view.preview}</div></Modal>}
    </Modal>
  );
}

/* ---------------- Quy trình duyệt ---------------- */
function FlowForm({ flow, users, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(flow ? { ...flow, min_value: flow.min_value ? Number(flow.min_value) : '' } : { name: '', kind: 'all', min_value: '', is_active: true, steps: [{ name: 'Trưởng phòng', approver_ids: [] }, { name: 'Giám đốc', approver_ids: [] }] });
  const setStep = (i, k, v) => setF({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, [k]: v } : s)) });
  const move = (i, d) => { const a = [...f.steps]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setF({ ...f, steps: a }); };
  const save = async () => {
    try {
      const body = { name: f.name, kind: f.kind, is_active: f.is_active, min_value: f.min_value === '' ? null : Number(f.min_value), steps: f.steps.map((s) => ({ name: s.name, approver_ids: s.approver_ids })) };
      if (flow) await api.put(`/biz-contracts/flows/${flow.id}`, body); else await api.post('/biz-contracts/flows', body);
      toast('Đã lưu quy trình'); onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal wide title={flow ? 'Sửa quy trình duyệt' : 'Thêm quy trình duyệt'} onClose={onClose} footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" onClick={save}>Lưu</button></>}>
      <div className="grid2">
        <Field label="Tên quy trình" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="vd: Hợp đồng mua trên 500 triệu" /></Field>
        <Field label="Áp dụng cho"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="all">Mua và bán</option><option value="buy">Hợp đồng mua</option><option value="sell">Hợp đồng bán</option></select></Field>
        <Field label="Gợi ý khi giá trị từ (đồng)" hint="Để trống nếu áp dụng mọi giá trị"><MoneyInput value={f.min_value} onChange={(v) => setF({ ...f, min_value: v })} /></Field>
        <label className="row" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Đang sử dụng</label>
      </div>
      <h3 style={{ margin: '14px 0 8px' }}>Các cấp duyệt (lần lượt từ trên xuống)</h3>
      {f.steps.map((s, i) => (
        <div key={i} className="bc-step-edit">
          <span className="bc-step-no">{i + 1}</span>
          <input value={s.name} onChange={(e) => setStep(i, 'name', e.target.value)} placeholder="Tên cấp, vd: Kế toán trưởng" style={{ maxWidth: 220 }} />
          <div style={{ flex: 1, minWidth: 0 }}><UserMultiSelect users={users} value={s.approver_ids} onChange={(v) => setStep(i, 'approver_ids', v)} placeholder="Người duyệt (1 người duyệt là qua cấp)…" /></div>
          <button className="icon-btn" onClick={() => move(i, -1)} title="Lên"><I n="up" /></button>
          <button className="icon-btn" onClick={() => move(i, 1)} title="Xuống"><I n="arrow-down" /></button>
          <button className="icon-btn" onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })} title="Bỏ cấp"><I n="trash" /></button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, steps: [...f.steps, { name: '', approver_ids: [] }] })}><I n="plus" />Thêm cấp duyệt</button>
    </Modal>
  );
}
function Flows({ meta, onClose }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/biz-contracts/flows'), []);
  const users = useFetch(() => api.get('/users/directory'), []);
  const [edit, setEdit] = useState(null);
  return (
    <Modal wide title="Quy trình duyệt hợp đồng" onClose={onClose} footer={meta.can_manage ? <button className="btn right" onClick={() => setEdit({})}><I n="plus" />Thêm quy trình</button> : <small className="muted">Chỉ người được phân quyền “Quản lý mẫu & quy trình duyệt” mới thêm / sửa được.</small>}>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có quy trình duyệt</Empty> : data.map((f) => (
        <div key={f.id} className="card bc-flow">
          <div className="row"><b style={{ flex: 1 }}>{f.name}</b>{!f.is_active && <Badge color="gray">Ngừng dùng</Badge>}<Badge color="blue">{f.kind === 'all' ? 'Mua & bán' : meta.kinds[f.kind]}</Badge>
            {f.min_value && <small className="muted">từ {vnd(f.min_value)}</small>}
            {meta.can_manage && <><button className="icon-btn" onClick={() => setEdit(f)}><I n="edit" /></button>
              <button className="icon-btn" onClick={async () => { if (window.confirm('Xoá quy trình này?')) { try { await api.del(`/biz-contracts/flows/${f.id}`); reload(); } catch (e) { toast(e.message, 'err'); } } }}><I n="trash" /></button></>}</div>
          <div className="bc-chain">{f.steps.map((s, i) => <span key={i} className="bc-chain-step"><b>{i + 1}. {s.name}</b><small>{s.approvers.map((a) => a.full_name).join(', ')}</small></span>)}</div>
        </div>
      ))}
      {edit && <FlowForm flow={edit.id ? edit : null} users={users.data || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </Modal>
  );
}

/* ---------------- Soạn / sửa thông tin hợp đồng ---------------- */
const EMPTY_P = { name: '', tax_code: '', address: '', representative: '', title: '', phone: '', email: '', bank_account: '', bank_name: '' };
function ContractForm({ contract, meta, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const companies = useFetch(() => api.get('/companies'), []);
  const templates = useFetch(() => api.get('/biz-contracts/templates'), []);
  const users = useFetch(() => api.get('/users/directory'), []);
  const c = contract;
  const [f, setF] = useState(c ? {
    kind: c.kind, title: c.title, code: c.code || '', company_id: c.company_id || '', supplier_id: c.supplier_id, partner: { ...EMPTY_P, ...c.partner },
    value: c.value ? Number(c.value) : '', vat_rate: Number(c.vat_rate ?? 10), sign_date: c.sign_date?.slice(0, 10) || '', start_date: c.start_date?.slice(0, 10) || '', end_date: c.end_date?.slice(0, 10) || '',
    terms: { noi_dung: '', thanh_toan: '', giao_hang: '', bao_hanh: '', dieu_khoan_khac: '', ...c.terms }, template_id: c.template_id || '', source: 'template', body: '',
  } : { kind: 'buy', title: '', code: '', company_id: user.company_id || '', supplier_id: null, partner: { ...EMPTY_P }, value: '', vat_rate: 10, sign_date: new Date().toISOString().slice(0, 10), start_date: '', end_date: '',
    terms: { noi_dung: '', thanh_toan: '', giao_hang: '', bao_hanh: '', dieu_khoan_khac: '' }, template_id: '', source: 'template', body: '', members: [] });
  const [file, setFile] = useState(null);
  const [regen, setRegen] = useState(!!c?.template_id && !c?.has_file);
  const [pq, setPq] = useState('');
  const partners = useFetch(() => (pq.length >= 2 ? api.get(`/biz-contracts/partners?q=${encodeURIComponent(pq)}`) : Promise.resolve(null)), [pq]);
  const [busy, setBusy] = useState(false);
  const setP = (k, v) => setF({ ...f, partner: { ...f.partner, [k]: v } });
  const setT = (k, v) => setF({ ...f, terms: { ...f.terms, [k]: v } });
  const pickSupplier = (s) => { setF({ ...f, supplier_id: s.id || null, partner: { ...EMPTY_P, ...(s.id ? { name: s.name, tax_code: s.tax_code || '', address: s.address || '', phone: s.phone || '', email: s.email || '', bank_account: s.bank_account || '', bank_name: s.bank_name || '', representative: s.contact_name || '' } : s) } }); setPq(''); };
  const tplList = (templates.data || []).filter((t) => t.kind === 'all' || t.kind === f.kind);
  const val = Number(f.value || 0); const vat = Math.round((val * Number(f.vat_rate || 0)) / 100);
  const save = async () => {
    setBusy(true);
    try {
      const body = {
        kind: f.kind, title: f.title, code: f.code || null, company_id: f.company_id ? Number(f.company_id) : null, supplier_id: f.supplier_id || null, partner: f.partner,
        value: f.value === '' ? null : Number(f.value), vat_rate: Number(f.vat_rate || 0), sign_date: f.sign_date || null, start_date: f.start_date || null, end_date: f.end_date || null,
        terms: f.terms, template_id: f.source === 'template' && f.template_id ? Number(f.template_id) : null,
        ...(f.source === 'text' && f.body.trim() ? { body: f.body } : {}),
      };
      let id = c?.id;
      if (c) await api.put(`/biz-contracts/${c.id}${regen ? '?regenerate=1' : ''}`, { ...body, template_id: body.template_id ?? c.template_id, ...(f.source === 'text' && f.body.trim() ? { body: f.body } : { body: c.body }) });
      else id = (await api.post('/biz-contracts', { ...body, members: f.members })).id;
      if (f.source === 'file' && file) await api.post(`/biz-contracts/${id}/upload`, { file_name: file.name, file: await fileToBase64(file) });
      toast(c ? 'Đã cập nhật hợp đồng' : 'Đã tạo hợp đồng'); onSaved(id);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const P = (k, label, ph) => <Field key={k} label={label}><input value={f.partner[k]} onChange={(e) => setP(k, e.target.value)} placeholder={ph} /></Field>;
  return (
    <Modal wide title={c ? 'Sửa thông tin hợp đồng' : 'Soạn hợp đồng mới'} onClose={onClose}
      footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" disabled={busy || !f.title.trim()} onClick={save}>{busy ? 'Đang lưu…' : c ? 'Lưu' : 'Tạo hợp đồng'}</button></>}>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button type="button" className={f.kind === 'buy' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'buy' })}><I n="inbox" />Hợp đồng mua</button>
        <button type="button" className={f.kind === 'sell' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'sell' })}><I n="send" />Hợp đồng bán</button>
      </div>
      <div className="grid2">
        <Field label="Tên hợp đồng" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="vd: Mua máy chủ Dell R750" /></Field>
        <Field label="Số hợp đồng"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="vd: 15/2026/HĐMB-AMC" /></Field>
        <Field label={`Công ty mình (${f.kind === 'buy' ? 'bên mua' : 'bên bán'})`} hint="Tên, MST, địa chỉ, đại diện, tài khoản tự lấy từ Quản trị → Công ty"><select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">— Chọn —</option>{(companies.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <div className="grid2">
          <Field label="Ngày ký"><input type="date" value={f.sign_date} onChange={(e) => setF({ ...f, sign_date: e.target.value })} /></Field>
          <Field label="Hiệu lực đến"><input type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
        </div>
      </div>

      <h3 className="bc-h">Đối tác ({f.kind === 'buy' ? 'bên bán' : 'bên mua'})</h3>
      <div style={{ position: 'relative', marginBottom: 8 }}>
        <input placeholder={f.kind === 'buy' ? 'Tìm nhà cung cấp có sẵn (tên / MST) để tự điền…' : 'Tìm đối tác đã có trong hợp đồng trước (tên / MST)…'} value={pq} onChange={(e) => setPq(e.target.value)} />
        {pq.length >= 2 && partners.data && (
          <div className="bc-suggest">
            {partners.data.suppliers.map((s) => <button key={`s${s.id}`} type="button" onClick={() => pickSupplier(s)}><b>{s.name}</b><small>NCC · MST {s.tax_code || '—'}</small></button>)}
            {partners.data.previous.map((p, i) => <button key={`p${i}`} type="button" onClick={() => pickSupplier(p)}><b>{p.name}</b><small>Đã có trong hợp đồng trước · MST {p.tax_code || '—'}</small></button>)}
            {!partners.data.suppliers.length && !partners.data.previous.length && <div className="chat-empty">Không tìm thấy – nhập tay bên dưới</div>}
          </div>
        )}
      </div>
      <div className="grid3">
        {P('name', 'Tên đối tác')}{P('tax_code', 'Mã số thuế')}{P('address', 'Địa chỉ')}
        {P('representative', 'Người đại diện')}{P('title', 'Chức vụ', 'Giám đốc')}{P('phone', 'Điện thoại')}
        {P('email', 'Email')}{P('bank_account', 'Số tài khoản')}{P('bank_name', 'Ngân hàng')}
      </div>

      <h3 className="bc-h">Giá trị & điều khoản</h3>
      <div className="grid3">
        <Field label="Giá trị trước thuế (đồng)"><MoneyInput value={f.value} onChange={(v) => setF({ ...f, value: v })} /></Field>
        <Field label="Thuế VAT (%)"><input type="number" min="0" max="100" value={f.vat_rate} onChange={(e) => setF({ ...f, vat_rate: e.target.value })} /></Field>
        <Field label="Tổng gồm VAT"><input readOnly value={val ? `${(val + vat).toLocaleString('vi-VN')} đ` : ''} /></Field>
      </div>
      <Field label="Nội dung / hàng hoá, dịch vụ"><textarea rows={3} value={f.terms.noi_dung} onChange={(e) => setT('noi_dung', e.target.value)} /></Field>
      <div className="grid2">
        <Field label="Điều khoản thanh toán"><textarea rows={2} value={f.terms.thanh_toan} onChange={(e) => setT('thanh_toan', e.target.value)} /></Field>
        <Field label="Giao hàng / nghiệm thu"><textarea rows={2} value={f.terms.giao_hang} onChange={(e) => setT('giao_hang', e.target.value)} /></Field>
        <Field label="Bảo hành"><textarea rows={2} value={f.terms.bao_hanh} onChange={(e) => setT('bao_hanh', e.target.value)} /></Field>
        <Field label="Điều khoản khác"><textarea rows={2} value={f.terms.dieu_khoan_khac} onChange={(e) => setT('dieu_khoan_khac', e.target.value)} /></Field>
      </div>

      <h3 className="bc-h">Nội dung hợp đồng</h3>
      <div className="seg" style={{ marginBottom: 8 }}>
        <button type="button" className={f.source === 'template' ? 'on' : ''} onClick={() => setF({ ...f, source: 'template' })}><I n="files" />Theo mẫu (tự điền)</button>
        <button type="button" className={f.source === 'text' ? 'on' : ''} onClick={() => setF({ ...f, source: 'text' })}><I n="copy" />Dán nội dung</button>
        <button type="button" className={f.source === 'file' ? 'on' : ''} onClick={() => setF({ ...f, source: 'file' })}><I n="upload" />Chọn file Word</button>
      </div>
      {f.source === 'template' && <>
        <select value={f.template_id} onChange={(e) => { setF({ ...f, template_id: e.target.value }); setRegen(true); }}><option value="">— Chọn mẫu —</option>{tplList.map((t) => <option key={t.id} value={t.id}>{t.name}{t.format === 'docx' ? ' (Word)' : ''}</option>)}</select>
        {c && <label className="row" style={{ marginTop: 6 }}><input type="checkbox" checked={regen} onChange={(e) => setRegen(e.target.checked)} />Trộn lại thông tin vào mẫu (ghi đè nội dung hiện tại)</label>}
        {!tplList.length && <small className="muted">Chưa có mẫu cho loại này – thêm ở nút “Mẫu hợp đồng”.</small>}
      </>}
      {f.source === 'text' && <textarea rows={10} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder={c ? 'Để trống nếu giữ nguyên nội dung hiện tại' : 'Dán toàn bộ nội dung hợp đồng…'} style={{ fontFamily: 'Times New Roman, serif', fontSize: 15 }} />}
      {f.source === 'file' && <label className="btn btn-ghost"><I n="upload" />{file ? file.name : 'Chọn file Word (.docx / .doc)'}<input type="file" hidden accept=".docx,.doc" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>}

      {!c && <>
        <h3 className="bc-h">Người tham gia review</h3>
        {['editor', 'reviewer', 'viewer'].map((r) => (
          <Field key={r} label={meta.roles[r]}>
            <UserMultiSelect users={(users.data || []).filter((u) => u.id !== user.id)} value={f.members.filter((m) => m.role === r).map((m) => m.user_id)}
              onChange={(ids) => setF({ ...f, members: [...f.members.filter((m) => m.role !== r && !ids.includes(m.user_id)), ...ids.map((id) => ({ user_id: id, role: r }))] })} />
          </Field>
        ))}
      </>}
    </Modal>
  );
}

/* ---------------- Chi tiết hợp đồng ---------------- */
function Members({ c, meta, onClose, onSaved }) {
  const toast = useToast();
  const users = useFetch(() => api.get('/users/directory'), []);
  const [m, setM] = useState(c.members.map((x) => ({ user_id: x.user_id, role: x.role })));
  const save = async () => { try { await api.put(`/biz-contracts/${c.id}/members`, { members: m }); toast('Đã lưu phân quyền'); onSaved(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal title="Người tham gia & phân quyền" onClose={onClose} footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" onClick={save}>Lưu</button></>}>
      <small className="muted">Người soạn: <b>{c.creator_name}</b> (toàn quyền). Người duyệt trong quy trình tự được xem & góp ý.</small>
      {['editor', 'reviewer', 'viewer'].map((r) => (
        <Field key={r} label={meta.roles[r]}>
          <UserMultiSelect users={(users.data || []).filter((u) => u.id !== c.created_by)} value={m.filter((x) => x.role === r).map((x) => x.user_id)}
            onChange={(ids) => setM([...m.filter((x) => x.role !== r && !ids.includes(x.user_id)), ...ids.map((id) => ({ user_id: id, role: r }))])} />
        </Field>
      ))}
    </Modal>
  );
}

function Detail({ id, meta, onBack, onChanged }) {
  const toast = useToast();
  const { data: c, loading, error, reload } = useFetch(() => api.get(`/biz-contracts/${id}`), [id]);
  const [modal, setModal] = useState(null);
  const [cmt, setCmt] = useState('');
  const [quote, setQuote] = useState('');
  const [editing, setEditing] = useState(null);
  const [flowId, setFlowId] = useState('');
  const [note, setNote] = useState('');
  const [ver, setVer] = useState(null);
  const flows = useFetch(() => api.get('/biz-contracts/flows'), []);
  const doc = useRef();
  const refresh = () => { reload(); onChanged(); };
  const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); refresh(); } catch (e) { toast(e.message, 'err'); } };
  if (loading) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const p = c.perms;
  const okFlows = (flows.data || []).filter((f) => f.is_active && (f.kind === 'all' || f.kind === c.kind));
  const suggested = okFlows.filter((f) => !f.min_value || Number(c.value || 0) >= Number(f.min_value)).sort((a, b) => Number(b.min_value || 0) - Number(a.min_value || 0))[0];
  const onSelect = () => { const s = String(window.getSelection() || '').trim(); if (s && doc.current?.contains(window.getSelection().anchorNode)) setQuote(s.slice(0, 500)); };
  const sendCmt = async (force) => act(async () => { await api.post(`/biz-contracts/${c.id}/comments`, { body: cmt, ...(quote ? { quote } : {}) }); setCmt(''); setQuote(''); }, null, force);
  const submit = async (force) => {
    try { await api.post(`/biz-contracts/${c.id}/submit`, { flow_id: Number(flowId || suggested?.id), note, force }); toast('Đã trình duyệt'); setModal(null); refresh(); }
    catch (e) { if (e.message.includes('góp ý chưa xử lý') && window.confirm(`${e.message}\n\nVẫn trình duyệt?`)) submit(true); else toast(e.message, 'err'); }
  };
  const decide = (decision) => act(async () => { await api.post(`/biz-contracts/${c.id}/decide`, { decision, note }); setNote(''); setModal(null); }, decision === 'approve' ? 'Đã duyệt' : 'Đã trả lại');
  const total = Number(c.value || 0) * (1 + Number(c.vat_rate || 0) / 100);
  const doneSteps = c.status === 'approved' || c.status === 'signed' ? (c.flow_steps || []).length : c.current_step;
  return (
    <>
      <div className="wp-head">
        <button className="btn btn-ghost btn-sm" onClick={onBack}><I n="left" />Danh sách</button>
        <div style={{ flex: 1, minWidth: 0 }}><h1 className="ellipsis">{c.title}</h1>
          <div className="sub"><Badge color={KIND_COLOR[c.kind]}>{c.kind_label}</Badge> <Badge color={ST_COLOR[c.status]}>{c.status_label}{c.status === 'approving' ? ` – ${c.flow_steps[c.current_step]?.name}` : ''}</Badge> {c.code && <>· Số {c.code} </>}· {c.partner?.name || 'Chưa có đối tác'} · {vnd(Math.round(total))} · soạn bởi {c.creator_name}</div></div>
      </div>
      <div className="bc-actions">
        {p.edit && <button className="btn btn-ghost btn-sm" onClick={() => setModal('form')}><I n="edit" />Sửa thông tin / trộn lại mẫu</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => download(`/biz-contracts/${c.id}/file`, c.file_name || `${c.code || c.title}.docx`)}><I n="download" />Tải Word</button>
        {p.edit && <label className="btn btn-ghost btn-sm"><I n="upload" />Tải lên bản Word đã sửa<input type="file" hidden accept=".docx,.doc" onChange={async (e) => { const fl = e.target.files?.[0]; e.target.value = ''; if (fl) act(async () => api.post(`/biz-contracts/${c.id}/upload`, { file_name: fl.name, file: await fileToBase64(fl) }), 'Đã cập nhật bản Word'); }} /></label>}
        <button className="btn btn-ghost btn-sm" onClick={() => { const w = window.open('', '_blank'); w.document.write(`<pre style="white-space:pre-wrap;font:14pt 'Times New Roman',serif;margin:2cm">${(c.body || '').replace(/[<&]/g, (x) => (x === '<' ? '&lt;' : '&amp;'))}</pre>`); w.document.close(); w.print(); }}><I n="print" />In</button>
        {p.share && <button className="btn btn-ghost btn-sm" onClick={() => setModal('members')}><I n="users" />Phân quyền ({c.members.length})</button>}
        <span className="right" />
        {p.share && ['draft', 'rejected'].includes(c.status) && <button className="btn btn-ghost btn-sm" onClick={() => act(() => api.post(`/biz-contracts/${c.id}/review`, {}), 'Đã gửi mời review')}><I n="send" />Gửi review</button>}
        {p.share && ['draft', 'review', 'rejected'].includes(c.status) && <button className="btn btn-sm" onClick={() => { setFlowId(suggested?.id || ''); setModal('submit'); }}><I n="check-all" />Trình duyệt</button>}
        {p.approve && <><button className="btn btn-sm" onClick={() => setModal('approve')}><I n="check" />Duyệt</button><button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => setModal('reject')}><I n="undo" />Trả lại</button></>}
        {p.share && c.status === 'approved' && <button className="btn btn-sm" onClick={() => act(() => api.post(`/biz-contracts/${c.id}/status`, { status: 'signed' }), 'Đã đánh dấu đã ký')}><I n="pen" />Đã ký</button>}
        {p.share && !['signed', 'cancelled'].includes(c.status) && <button className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Huỷ hợp đồng này?')) act(() => api.post(`/biz-contracts/${c.id}/status`, { status: 'cancelled' }), 'Đã huỷ'); }}>Huỷ</button>}
        {p.delete && <button className="icon-btn" title="Xoá" onClick={() => { if (window.confirm('Xoá hẳn hợp đồng này?')) act(async () => { await api.del(`/biz-contracts/${c.id}`); onBack(); }, 'Đã xoá'); }}><I n="trash" /></button>}
      </div>

      <div className="bc-detail">
        <div className="card bc-paper">
          <div className="row" style={{ marginBottom: 8 }}>
            <small className="muted" style={{ flex: 1 }}>{c.has_file ? 'Nội dung đọc từ bản Word – sửa trên Word rồi “Tải lên bản Word đã sửa”' : 'Bôi đen một đoạn để góp ý đúng chỗ'}</small>
            {p.edit && !c.has_file && (editing === null ? <button className="btn btn-ghost btn-sm" onClick={() => setEditing(c.body || '')}><I n="edit" />Sửa nội dung</button>
              : <><button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Huỷ</button><button className="btn btn-sm" onClick={() => act(async () => { await api.put(`/biz-contracts/${c.id}`, { kind: c.kind, title: c.title, code: c.code, company_id: c.company_id, supplier_id: c.supplier_id, partner: c.partner, value: c.value == null ? null : Number(c.value), vat_rate: Number(c.vat_rate ?? 0), sign_date: c.sign_date, start_date: c.start_date, end_date: c.end_date, terms: c.terms, template_id: c.template_id, body: editing }); setEditing(null); }, 'Đã lưu nội dung')}>Lưu</button></>)}
          </div>
          {editing !== null ? <textarea className="bc-doc" value={editing} onChange={(e) => setEditing(e.target.value)} style={{ minHeight: '60vh' }} />
            : <div className="bc-doc" ref={doc} onMouseUp={onSelect}>{c.body || 'Chưa có nội dung – chọn mẫu ở “Sửa thông tin”, dán nội dung hoặc tải lên file Word.'}</div>}
        </div>

        <aside className="bc-side">
          {(c.flow_steps || []).length > 0 && (
            <div className="card">
              <h3>Duyệt {c.flow_name ? `· ${c.flow_name}` : ''}</h3>
              <ol className="bc-steps">{c.flow_steps.map((s, i) => {
                const st = c.status === 'rejected' && i === c.current_step ? 'rej' : i < doneSteps ? 'ok' : i === c.current_step && c.status === 'approving' ? 'cur' : '';
                const ev = c.events.find((e) => ['approve', 'reject'].includes(e.action) && e.step_index === i);
                return <li key={i} className={st}><b>{s.name}</b><small>{s.approvers.map((a) => a.full_name).join(', ')}</small>{ev && <small>{ev.action === 'approve' ? 'Đã duyệt' : 'Trả lại'} · {ev.full_name} · {dt(ev.created_at)}{ev.note ? ` – ${ev.note}` : ''}</small>}</li>;
              })}</ol>
            </div>
          )}
          <div className="card">
            <h3>Góp ý ({c.comments.filter((k) => !k.resolved).length} chưa xử lý)</h3>
            {c.comments.map((k) => (
              <div key={k.id} className={`bc-cmt ${k.resolved ? 'done' : ''}`}>
                <div className="row"><b style={{ flex: 1 }}>{k.full_name}</b><small className="muted">{dt(k.created_at)}</small></div>
                {k.quote && <blockquote>{k.quote}</blockquote>}
                <div style={{ whiteSpace: 'pre-wrap' }}>{k.body}</div>
                <div className="row" style={{ gap: 10 }}>
                  {(p.edit || k.can_delete) && <a className="feed-link" onClick={() => act(() => api.put(`/biz-contracts/comments/${k.id}`, { resolved: !k.resolved }))}>{k.resolved ? 'Mở lại' : 'Đánh dấu đã xử lý'}</a>}
                  {k.can_delete && <a className="feed-link" onClick={() => act(() => api.del(`/biz-contracts/comments/${k.id}`))}>Xoá</a>}
                </div>
              </div>
            ))}
            {p.comment && <>
              {quote && <blockquote className="bc-quote">{quote} <a className="feed-link" onClick={() => setQuote('')}>bỏ</a></blockquote>}
              <textarea rows={3} placeholder="Nhập góp ý… (bôi đen đoạn trong hợp đồng để trích dẫn)" value={cmt} onChange={(e) => setCmt(e.target.value)} />
              <button className="btn btn-sm" style={{ marginTop: 6 }} disabled={!cmt.trim()} onClick={() => sendCmt()}><I n="send" />Gửi góp ý</button>
            </>}
          </div>
          <div className="card">
            <h3>Người tham gia</h3>
            <div className="bc-mem"><b>{c.creator_name}</b><Badge color="blue">Người soạn</Badge></div>
            {c.members.map((m) => <div key={m.user_id} className="bc-mem"><span>{m.full_name}<br /><small className="muted">{m.department_name}</small></span><Badge color={m.role === 'editor' ? 'green' : m.role === 'reviewer' ? 'amber' : 'gray'}>{meta.roles[m.role]}</Badge></div>)}
          </div>
          <div className="card">
            <h3>Lịch sử</h3>
            {c.events.map((e) => <div key={e.id} className="bc-ev"><b>{ACTION[e.action] || e.action}</b>{e.step_name ? ` (${e.step_name})` : ''} · {e.full_name}<br /><small className="muted">{dt(e.created_at)}{e.note ? ` – ${e.note}` : ''}</small>
              {e.has_body && <a className="feed-link" onClick={async () => setVer(await api.get(`/biz-contracts/events/${e.id}`))}> · xem bản này</a>}</div>)}
          </div>
        </aside>
      </div>

      {modal === 'form' && <ContractForm contract={c} meta={meta} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === 'members' && <Members c={c} meta={meta} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === 'submit' && (
        <Modal title="Trình duyệt hợp đồng" onClose={() => setModal(null)} footer={<><button className="btn btn-ghost right" onClick={() => setModal(null)}>Huỷ</button><button className="btn" disabled={!flowId} onClick={() => submit(false)}>Trình duyệt</button></>}>
          {!okFlows.length ? <Empty>Chưa có quy trình duyệt cho {c.kind_label.toLowerCase()} – nhờ người quản lý tạo ở nút “Quy trình duyệt”.</Empty> : <>
            <Field label="Quy trình duyệt"><select value={flowId} onChange={(e) => setFlowId(e.target.value)}>{okFlows.map((f) => <option key={f.id} value={f.id}>{f.name}{suggested?.id === f.id ? ' (gợi ý theo giá trị)' : ''}</option>)}</select></Field>
            {okFlows.filter((f) => String(f.id) === String(flowId)).map((f) => <div key={f.id} className="bc-chain">{f.steps.map((s, i) => <span key={i} className="bc-chain-step"><b>{i + 1}. {s.name}</b><small>{s.approvers.map((a) => a.full_name).join(', ')}</small></span>)}</div>)}
            <Field label="Ghi chú cho người duyệt"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </>}
        </Modal>
      )}
      {(modal === 'approve' || modal === 'reject') && (
        <Modal title={modal === 'approve' ? `Duyệt – ${c.flow_steps[c.current_step]?.name}` : 'Trả lại hợp đồng'} onClose={() => setModal(null)}
          footer={<><button className="btn btn-ghost right" onClick={() => setModal(null)}>Huỷ</button><button className={`btn ${modal === 'reject' ? 'btn-red' : ''}`} onClick={() => decide(modal)}>{modal === 'approve' ? 'Duyệt' : 'Trả lại'}</button></>}>
          <Field label={modal === 'approve' ? 'Ý kiến (không bắt buộc)' : 'Lý do trả lại'} required={modal === 'reject'}><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </Modal>
      )}
      {ver && <Modal wide title={`Phiên bản lúc ${dt(ver.created_at)}`} onClose={() => setVer(null)}><div className="bc-doc">{ver.body}</div></Modal>}
    </>
  );
}

/* ---------------- Danh sách ---------------- */
export default function BizContracts({ cid, go, onChanged }) {
  const meta = useMeta();
  const [box, setBox] = useState('all');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const qs = new URLSearchParams({ ...(box !== 'all' ? { box } : {}), ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(q ? { q } : {}) }).toString();
  const { data, loading, reload } = useFetch(() => api.get(`/biz-contracts?${qs}`), [qs]);
  const counts = useFetch(() => api.get('/biz-contracts/counts'), [cid]);
  useEffect(() => { if (!cid) reload(); }, [cid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!meta.data) return <Loading />;
  const m = meta.data;
  const changed = () => { reload(); counts.reload(); onChanged?.(); };
  if (cid) return <Detail id={cid} meta={m} onBack={() => go(null)} onChanged={changed} />;
  const n = counts.data || {};
  return (
    <>
      <div className="wp-head">
        <div style={{ flex: 1 }}><h1>Hợp đồng mua / bán</h1><div className="sub">Soạn theo mẫu, mời review, trình duyệt nhiều cấp rồi chốt bản ký</div></div>
        <button className="btn btn-ghost" onClick={() => setModal('templates')}><I n="files" />Mẫu hợp đồng</button>
        <button className="btn btn-ghost" onClick={() => setModal('flows')}><I n="check-all" />Quy trình duyệt</button>
        {m.can_create && <button className="btn" onClick={() => setModal('new')}><I n="plus" />Soạn hợp đồng</button>}
      </div>
      <div className="wp-filter">
        <div className="seg">{[['all', 'Tất cả'], ['mine', 'Tôi soạn'], ['review', `Chờ tôi góp ý${n.review ? ` (${n.review})` : ''}`], ['approve', `Chờ tôi duyệt${n.approve ? ` (${n.approve})` : ''}`]].map(([k, l]) => <button key={k} type="button" className={box === k ? 'on' : ''} onClick={() => setBox(k)}>{l}</button>)}</div>
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ maxWidth: 170 }}><option value="">Mua & bán</option><option value="buy">Hợp đồng mua</option><option value="sell">Hợp đồng bán</option></select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 170 }}><option value="">Mọi trạng thái</option>{Object.entries(m.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input placeholder="Tìm tên, số HĐ, đối tác…" style={{ maxWidth: 240 }} onKeyDown={(e) => e.key === 'Enter' && setQ(e.target.value)} onBlur={(e) => setQ(e.target.value)} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có hợp đồng</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Hợp đồng</th><th>Loại</th><th>Đối tác</th><th style={{ textAlign: 'right' }}>Giá trị (gồm VAT)</th><th>Trạng thái</th><th>Cập nhật</th></tr></thead>
            <tbody>{data.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => go(c.id)}>
                <td><b>{c.title}</b><br /><small className="muted">{[c.code, c.company_name, c.creator_name].filter(Boolean).join(' · ')}</small>{c.open_comments > 0 && <small className="amber"> · {c.open_comments} góp ý</small>}</td>
                <td><Badge color={KIND_COLOR[c.kind]}>{m.kinds[c.kind]}</Badge></td>
                <td>{c.partner_name || '—'}</td>
                <td style={{ textAlign: 'right' }} className="nowrap">{c.value == null ? '—' : vnd(Math.round(Number(c.value) * (1 + Number(c.vat_rate || 0) / 100)))}</td>
                <td><Badge color={ST_COLOR[c.status]}>{m.statuses[c.status]}</Badge>{c.status === 'approving' && <><br /><small className="muted">Cấp {c.current_step + 1}/{c.step_count}: {c.step_name}</small></>}</td>
                <td className="nowrap"><small>{fmtDate(c.updated_at)}</small></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {modal === 'new' && <ContractForm meta={m} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); changed(); go(id); }} />}
      {modal === 'templates' && <Templates meta={m} onClose={() => setModal(null)} />}
      {modal === 'flows' && <Flows meta={m} onClose={() => setModal(null)} />}
    </>
  );
}
