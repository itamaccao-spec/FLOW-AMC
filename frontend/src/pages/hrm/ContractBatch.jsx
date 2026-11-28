import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, MoneyInput, fileToBase64, UserMultiSelect } from '../../components/ui';
import { todayStr, fmtDate } from '../../constants';
import { FilePicker } from '../payables/PayableModals';
import { scanPerson } from './HrScan';
import I from '../../components/Icon';
import ContractExcel from './ContractExcel';

const MAIN = [['ho_ten', 'Họ tên', 180], ['so_cccd', 'Số CCCD', 130], ['ngay_sinh', 'Ngày sinh', 110], ['chuc_danh', 'Chức danh', 150], ['phong_ban', 'Phòng ban', 150], ['luong_co_ban', 'Mức lương', 120]];
const P2V = { full_name: 'ho_ten', id_number: 'so_cccd', birth_date: 'ngay_sinh', birth_place: 'noi_sinh', hometown: 'que_quan', permanent_address: 'thuong_tru',
  current_address: 'tam_tru', id_issue_date: 'ngay_cap_cccd', id_issue_place: 'noi_cap_cccd', phone: 'dien_thoai', personal_email: 'email', ethnicity: 'dan_toc',
  nationality: 'quoc_tich', religion: 'ton_giao', education_level: 'trinh_do', major: 'chuyen_nganh', school: 'noi_dao_tao', personal_tax_code: 'mst',
  social_insurance_no: 'so_bhxh', bank_account: 'so_tai_khoan', bank_name: 'ngan_hang', position: 'chuc_danh', department_name: 'phong_ban' };
const showVal = (k, v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? fmtDate(v) : v);

/* ---------- Kho mẫu hợp đồng ---------- */
function TemplatePanel({ value, onChange, types }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/hrm/contract-gen/templates'), []);
  const fields = useFetch(() => api.get('/hrm/contract-gen/fields'), []);
  const [up, setUp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const label = Object.fromEntries((fields.data || []).map((f) => [f.key, f.label]));
  const upload = async () => {
    setBusy(true);
    try {
      const r = await api.post('/hrm/contract-gen/templates', { auto: up.auto, files: await Promise.all(up.files.map(async (f) => ({ name: f.name, data: await fileToBase64(f) }))) });
      toast(`Đã thêm ${r.length} mẫu`); setUp(null); reload(); if (r[0]) { onChange(r[0].id); setView(r[0].id); }
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const cur = (data || []).find((t) => t.id === view);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>1. Chọn mẫu hợp đồng</h2>
        <button className="btn btn-ghost btn-sm" onClick={() => setUp({ files: [], auto: true })}><I n="plus" />Tải mẫu Word / Excel</button>
      </div>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có mẫu — tải lên file hợp đồng Word (.docx, .doc) hoặc Excel. Có thể dùng luôn 1 hợp đồng cũ đã điền, hệ thống tự nhận các ô thông tin.</Empty> : (
        <div className="table-wrap" style={{ marginTop: 8 }}><table>
          <thead><tr><th /><th>Mẫu</th><th>Loại HĐ</th><th>Số trường</th><th /></tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.id} className="clickable" onClick={() => onChange(t.id)} style={value === t.id ? { background: 'var(--primary-50)' } : null}>
              <td><input type="radio" checked={value === t.id} readOnly /></td>
              <td><b>{t.name}</b><br /><small className="muted">{t.file_name}</small></td>
              <td><select value={t.type_id || ''} onClick={(e) => e.stopPropagation()} onChange={async (e) => { await api.put(`/hrm/contract-gen/templates/${t.id}`, { name: t.name, type_id: e.target.value || null, company_id: t.company_id }); reload(); }}>
                <option value="">—</option>{(types || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
              <td>{t.fields.length}</td>
              <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                <button className="link" onClick={() => setView(view === t.id ? null : t.id)}>Xem trường</button>{' · '}
                <button className="link" onClick={() => download(`/hrm/contract-gen/templates/${t.id}/file`, t.file_name)}>Tải mẫu</button>{' · '}
                <label className="link" style={{ cursor: 'pointer' }}>Thay file<input type="file" hidden accept=".docx,.doc,.xlsx" onChange={async (e) => {
                  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
                  try { const r = await api.post(`/hrm/contract-gen/templates/${t.id}/replace`, { name: f.name, data: await fileToBase64(f) }); toast(`Đã thay mẫu (${r.fields.length} trường)`); reload(); } catch (er) { toast(er.message, 'err'); }
                }} /></label>{' · '}
                <button className="link" style={{ color: 'var(--red)' }} onClick={async () => { if (confirm(`Xóa mẫu ${t.name}?`)) { await api.del(`/hrm/contract-gen/templates/${t.id}`); reload(); } }}>Xóa</button>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {cur && (
        <div className="info" style={{ marginTop: 8 }}>
          <b>Các ô sẽ được điền trong mẫu "{cur.name}":</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))', gap: '2px 16px', marginTop: 6 }}>
            {cur.fields.map((k) => <div key={k}><small><b>{label[k] || k}</b>{cur.samples?.[k] ? <span className="muted"> — mẫu cũ: {cur.samples[k]}</span> : null}</small></div>)}
          </div>
          <small className="muted">Muốn chỉnh chỗ nào: bấm "Tải mẫu", mở bằng Word, sửa / thêm trường dạng <code>{'{{ho_ten}}'}</code>, rồi bấm "Thay file".</small>
        </div>
      )}
      {up && (
        <Modal title="Tải mẫu hợp đồng" onClose={() => setUp(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setUp(null)}>Hủy</button><button className="btn" disabled={busy || !up.files.length} onClick={upload}>{busy ? 'Đang xử lý…' : `Tải ${up.files.length} mẫu`}</button></>}>
          <FilePicker files={up.files} setFiles={(fn) => setUp((u) => ({ ...u, files: typeof fn === 'function' ? fn(u.files) : fn }))} accept=".docx,.doc,.xlsx,.xls" title="Kéo thả file hợp đồng mẫu (Word / Excel) — chọn được nhiều" />
          <label className="row" style={{ marginTop: 8 }}><input type="checkbox" checked={up.auto} onChange={(e) => setUp({ ...up, auto: e.target.checked })} /> Tự nhận các ô thông tin (dùng được cả hợp đồng cũ đã điền sẵn của 1 người)</label>
          <details style={{ marginTop: 8 }}><summary className="muted">Danh sách trường có thể chèn vào mẫu</summary>
            <div style={{ columns: 2, fontSize: 12 }}>{(fields.data || []).map((f) => <div key={f.key}><code>{`{{${f.key}}}`}</code> {f.label}</div>)}</div>
          </details>
        </Modal>
      )}
    </div>
  );
}

/* ---------- Trang tạo hàng loạt ---------- */
export default function ContractBatch() {
  const { user } = useAuth();
  const toast = useToast();
  const [tpl, setTpl] = useState(null);
  const types = useFetch(() => api.get('/hrm/contract-types').then((r) => (Array.isArray(r) ? r : r.items || [])).catch(() => []), []);
  const companies = useFetch(() => api.get('/companies'), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const [people, setPeople] = useState([]); // {key, user_id, company_id, values, source}
  const [src, setSrc] = useState('pick');
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('amc_hd_mode') || 'normal'; } catch { return 'normal'; } });
  const chMode = (m) => { setMode(m); try { localStorage.setItem('amc_hd_mode', m); } catch { /* bỏ qua */ } };
  const [pick, setPick] = useState([]);
  const [paste, setPaste] = useState('');
  const [scanFiles, setScanFiles] = useState([]);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(null);
  const [common, setCommon] = useState({ company_id: user.company_id || '', type_id: '', ngay_ky: todayStr(), tu_ngay: todayStr(), months: '', luong_co_ban: '', phu_cap: '',
    dia_diem_lam_viec: '', nguoi_dai_dien: '', chuc_vu_dai_dien: '', ma_cong_ty: '', stt_start: '', save: true });
  const [result, setResult] = useState(null);
  const tplInfo = useFetch(() => api.get('/hrm/contract-gen/templates'), [tpl]);
  const curTpl = (tplInfo.data || []).find((t) => t.id === tpl);
  const setC = (k, v) => setCommon((c) => ({ ...c, [k]: v }));
  const loadCompany = async (id) => {
    setC('company_id', id);
    if (!id) return;
    const c = await api.get(`/hrm/contract-gen/company/${id}`).catch(() => null);
    if (c) setCommon((x) => ({ ...x, company_id: id, nguoi_dai_dien: c.representative || '', chuc_vu_dai_dien: c.representative_title || '', ma_cong_ty: c.contract_symbol || c.code || '' }));
  };
  const addPeople = (list, source) => setPeople((cur) => {
    const seen = new Set(cur.map((p) => p.user_id || p.values.so_cccd).filter(Boolean));
    const add = list.filter((p) => !(p.user_id && seen.has(p.user_id)) && !(p.values.so_cccd && seen.has(p.values.so_cccd)));
    return [...cur, ...add.map((p, i) => ({ ...p, key: `${Date.now()}-${i}`, source }))];
  });
  const addPicked = async () => {
    setBusy('pick');
    try { addPeople(await api.post('/hrm/contract-gen/people', { user_ids: pick }), 'Hồ sơ'); setPick([]); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const addPaste = async () => {
    setBusy('paste');
    try { const r = await api.post('/hrm/contract-gen/parse', { text: paste }); if (!r.length) toast('Không đọc được người nào — kiểm tra lại nội dung dán', 'err'); addPeople(r, 'Dán'); setPaste(''); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const addScan = async () => {
    setBusy('scan');
    try {
      for (const f of scanFiles) {
        const d = await scanPerson([f]);
        const v = {};
        Object.entries(d.profile || {}).forEach(([k, x]) => { if (P2V[k]) v[P2V[k]] = x; });
        if (d.full_name) v.ho_ten = d.full_name; if (d.phone) v.dien_thoai = d.phone; if (d.position) v.chuc_danh = d.position; if (d.department_name) v.phong_ban = d.department_name;
        addPeople([{ user_id: d.duplicate?.id || null, company_id: d.company_id || null, values: v }], `Scan: ${f.name}`);
      }
      setScanFiles([]);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const updV = (key, k, v) => setPeople((cur) => cur.map((p) => (p.key === key ? { ...p, values: { ...p.values, [k]: v } } : p)));
  const generate = async () => {
    setBusy('gen'); setResult(null);
    try {
      const { save, ...c } = common;
      const r = await api.post('/hrm/contract-gen/generate', { template_id: tpl, save, common: { ...c, company_id: c.company_id || null }, people: people.map(({ user_id, company_id, values }) => ({ user_id, company_id, values })) });
      setResult(r);
      await download(`/hrm/contract-gen/download/${r.token}`, r.count === 1 ? r.files[0] : 'hop-dong.zip');
      toast(`Đã tạo ${r.count} hợp đồng${save ? `, lưu ${r.saved} vào hồ sơ` : ''}`);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const fieldsAll = useFetch(() => api.get('/hrm/contract-gen/fields'), []);
  const extraKeys = useMemo(() => (curTpl?.fields || []).filter((k) => !MAIN.some(([m]) => m === k)), [curTpl]);
  const label = Object.fromEntries((fieldsAll.data || []).map((f) => [f.key, f.label]));
  return (
    <>
      <div className="page-head">
        <div><div className="sub"><Link to="/hrm/contracts">← Hợp đồng</Link></div><h1>Tạo hợp đồng lao động hàng loạt</h1>
          <div className="sub">Chọn mẫu Word / Excel → thêm người lao động (từ hồ sơ, dán thông tin hoặc scan) → tải về đủ hợp đồng đã điền</div></div>
      </div>
      <div className="tabs" style={{ marginBottom: 10 }}>
        <button className={`tab ${mode === 'normal' ? 'active' : ''}`} onClick={() => chMode('normal')}>Từ hồ sơ / dán / scan</button>
        <button className={`tab ${mode === 'excel' ? 'active' : ''}`} onClick={() => chMode('excel')}>Trộn thư từ file Excel nhân sự</button>
      </div>
      <TemplatePanel value={tpl} onChange={setTpl} types={types.data} />

      {mode === 'excel' ? <ContractExcel tpl={tpl} curTpl={curTpl} /> : <>
      <div className="card">
        <h2>2. Người lao động ({people.length})</h2>
        <div className="tabs" style={{ marginTop: 0 }}>
          {[['pick', 'Chọn từ hồ sơ nhân sự'], ['paste', 'Dán thông tin'], ['scan', 'Chụp / scan giấy tờ']].map(([k, l]) => <button key={k} className={`tab ${src === k ? 'active' : ''}`} onClick={() => setSrc(k)}>{l}</button>)}
        </div>
        {src === 'pick' && <div className="row" style={{ alignItems: 'flex-start' }}><div style={{ flex: 1 }}><UserMultiSelect users={dir.data} value={pick} onChange={setPick} placeholder="Chọn nhân viên…" /></div>
          <button className="btn" disabled={!pick.length || busy === 'pick'} onClick={addPicked}>Thêm {pick.length || ''}</button></div>}
        {src === 'paste' && <>
          <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Cách 1: copy bảng từ Excel (có dòng tiêu đề: Họ tên, Số CCCD, Ngày sinh, Chức danh, Mức lương…) rồi dán vào đây.\nCách 2: dán đoạn thông tin từng người (Họ và tên: …, Số CCCD: …, Ngày sinh: …), mỗi người cách nhau 1 dòng trống.'} />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}><button className="btn" disabled={!paste.trim() || busy === 'paste'} onClick={addPaste}>{busy === 'paste' ? 'Đang đọc…' : 'Đọc thông tin'}</button></div>
        </>}
        {src === 'scan' && <>
          <FilePicker files={scanFiles} setFiles={setScanFiles} accept=".jpg,.jpeg,.png,.pdf,.docx" title="Kéo thả ảnh CCCD / sơ yếu lý lịch — mỗi tệp 1 người" />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}><button className="btn" disabled={!scanFiles.length || busy === 'scan'} onClick={addScan}>{busy === 'scan' ? 'Đang đọc…' : `Đọc ${scanFiles.length} tệp`}</button></div>
        </>}
        {people.length > 0 && (
          <div className="table-wrap" style={{ marginTop: 10, maxHeight: '50vh' }}>
            <table>
              <thead><tr>{MAIN.map(([k, l]) => <th key={k}>{l}</th>)}<th>Nguồn</th><th /></tr></thead>
              <tbody>{people.map((p) => [
                <tr key={p.key}>
                  {MAIN.map(([k, , w]) => <td key={k}>{k === 'luong_co_ban'
                    ? <MoneyInput style={{ width: w }} value={p.values[k] ?? ''} onChange={(v) => updV(p.key, k, v)} placeholder={common.luong_co_ban ? 'theo chung' : ''} />
                    : <input style={{ width: w }} value={showVal(k, p.values[k]) || ''} onChange={(e) => updV(p.key, k, e.target.value)} />}</td>)}
                  <td><small>{p.source}</small>{p.user_id ? <Badge color="green">Có hồ sơ</Badge> : <Badge>Chưa có hồ sơ</Badge>}</td>
                  <td className="nowrap"><button className="link" onClick={() => setOpen(open === p.key ? null : p.key)}>{open === p.key ? 'Thu gọn' : 'Đủ trường'}</button>
                    <button className="icon-btn" onClick={() => setPeople(people.filter((x) => x.key !== p.key))}><I n="x" /></button></td>
                </tr>,
                open === p.key ? <tr key={p.key + 'x'}><td colSpan={MAIN.length + 2}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))', gap: 8 }}>
                    {[...new Set([...extraKeys, 'gioi_tinh', 'que_quan', 'thuong_tru', 'tam_tru', 'ngay_cap_cccd', 'noi_cap_cccd', 'dien_thoai', 'trinh_do', 'noi_dao_tao'])].filter((k) => !/_in_hoa$|_ngay$|_thang$|_nam$|^nam_ky$|^stt$|cong_ty|dai_dien|bang_chu|^so_hd$/.test(k)).map((k) => (
                      <label key={k} className="field"><span className="field-label">{label[k] || k}</span><input value={showVal(k, p.values[k]) || ''} onChange={(e) => updV(p.key, k, e.target.value)} /></label>))}
                  </div>
                </td></tr> : null,
              ])}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>3. Thông tin chung của đợt ký</h2>
        <div className="form-grid">
          <Field label="Công ty (bên sử dụng lao động)" hint="Bỏ trống = theo công ty trong hồ sơ từng người"><select value={common.company_id} onChange={(e) => loadCompany(e.target.value)}><option value="">— Theo hồ sơ —</option>{(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Loại hợp đồng"><select value={common.type_id} onChange={(e) => { const t = (types.data || []).find((x) => String(x.id) === e.target.value); setCommon({ ...common, type_id: e.target.value, months: t?.default_months ?? '' }); }}>
            <option value="">{curTpl?.type_name ? `Theo mẫu (${curTpl.type_name})` : '—'}</option>{(types.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Ngày ký"><input type="date" value={common.ngay_ky} onChange={(e) => setC('ngay_ky', e.target.value)} /></Field>
          <Field label="Hiệu lực từ ngày"><input type="date" value={common.tu_ngay} onChange={(e) => setC('tu_ngay', e.target.value)} /></Field>
          <Field label="Thời hạn (tháng)" hint="Bỏ trống = không xác định thời hạn / theo loại HĐ"><input type="number" min={0} value={common.months} onChange={(e) => setC('months', e.target.value)} /></Field>
          <Field label="Mức lương chung" hint="Dùng cho người chưa nhập lương riêng"><MoneyInput value={common.luong_co_ban} onChange={(v) => setC('luong_co_ban', v)} /></Field>
          <Field label="Phụ cấp"><MoneyInput value={common.phu_cap} onChange={(v) => setC('phu_cap', v)} /></Field>
          <Field label="Địa điểm làm việc"><input value={common.dia_diem_lam_viec} onChange={(e) => setC('dia_diem_lam_viec', e.target.value)} /></Field>
          <Field label="Người đại diện ký"><input value={common.nguoi_dai_dien} onChange={(e) => setC('nguoi_dai_dien', e.target.value)} placeholder="vd PHẠM TRUNG KIÊN" /></Field>
          <Field label="Chức vụ người đại diện"><input value={common.chuc_vu_dai_dien} onChange={(e) => setC('chuc_vu_dai_dien', e.target.value)} placeholder="vd Tổng giám đốc" /></Field>
          <Field label="Ký hiệu công ty trong số HĐ" hint="vd VINADIC ME → số 12/2026/HĐLĐ-VINADIC ME"><input value={common.ma_cong_ty} onChange={(e) => setC('ma_cong_ty', e.target.value)} /></Field>
          <Field label="Số HĐ bắt đầu từ" hint="Bỏ trống = tự lấy số tiếp theo"><input type="number" min={1} value={common.stt_start} onChange={(e) => setC('stt_start', e.target.value)} /></Field>
        </div>
        <label className="row"><input type="checkbox" checked={common.save} onChange={(e) => setC('save', e.target.checked)} /> Lưu vào mục Hợp đồng của từng nhân sự (kèm file, trạng thái "Chưa ký")</label>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn" disabled={!tpl || !people.length || busy === 'gen'} onClick={generate}>{busy === 'gen' ? 'Đang tạo…' : `Tạo ${people.length} hợp đồng & tải về`}</button>
        </div>
        {!tpl && <small className="muted">Chọn mẫu ở bước 1.</small>}
        {result && <div className="info" style={{ marginTop: 8 }}>
          Đã tạo {result.count} file{result.saved ? `, lưu ${result.saved} hợp đồng vào hồ sơ` : ''}. <button className="link" onClick={() => download(`/hrm/contract-gen/download/${result.token}`, result.count === 1 ? result.files[0] : 'hop-dong.zip')}>Tải lại</button>
          {result.not_saved.length > 0 && <div style={{ marginTop: 4 }}>{result.not_saved.map((x) => <div key={x}><small><I n="warn" />{x}</small></div>)}</div>}
        </div>}
      </div>
      </>}
    </>
  );
}
