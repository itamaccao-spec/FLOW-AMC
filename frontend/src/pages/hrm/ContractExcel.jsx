import { useState, useMemo, useEffect } from 'react';
import { api, download } from '../../api';
import { useFetch, Loading, Empty, Modal, Badge, useToast, fileToBase64 } from '../../components/ui';
import { fmtDateTime } from '../../constants';
import I from '../../components/Icon';

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

/** Đồng bộ thông tin từ file Excel vào hồ sơ nhân sự (khớp số CCCD) */
function SyncModal({ onClose, onDone }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [fields, setFields] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (apply) => {
    setBusy(true);
    try {
      const r = await api.post('/hrm/contract-gen/excel/sync', { apply, ...(fields ? { fields } : {}) });
      if (apply) { toast(`Đã cập nhật ${r.updated} hồ sơ nhân sự`); onDone?.(); onClose(); return; }
      setD(r); if (!fields) setFields(r.fields.map((f) => f.key));
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  useEffect(() => { run(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k) => setFields((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]));
  return (
    <Modal wide title="Đồng bộ thông tin vào hồ sơ nhân sự" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Đóng</button>
        <button className="btn btn-ghost" disabled={busy} onClick={() => run(false)}>Xem lại thay đổi</button>
        <button className="btn" disabled={busy || !d?.changes.length || !fields?.length} onClick={() => run(true)}>{busy ? 'Đang xử lý…' : `Cập nhật ${d?.changes.length || 0} hồ sơ`}</button></>}>
      <div className="muted" style={{ fontSize: 13 }}>Khớp người trong file với hồ sơ nhân sự theo <b>số CCCD</b> (= mã nhân viên). Chỉ cập nhật ô có dữ liệu trong file và khác với hồ sơ; người chưa có hồ sơ thì bỏ qua (thêm nhân sự trước).</div>
      {!d ? <Loading /> : <>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
          {d.fields.map((f) => <label key={f.key} className="row" style={{ gap: 4 }}><input type="checkbox" checked={fields?.includes(f.key)} onChange={() => toggle(f.key)} />{f.label}</label>)}
        </div>
        <div className="row" style={{ gap: 12, marginBottom: 8 }}>
          <Badge color="green">Khớp hồ sơ: {d.matched}</Badge><Badge color="blue">Có thay đổi: {d.changes.length}</Badge><Badge>Chưa có hồ sơ: {d.unmatched.length}</Badge>
        </div>
        {!d.changes.length ? <Empty>Hồ sơ đã khớp với file, không có gì cần cập nhật</Empty> : (
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table><thead><tr><th>Dòng</th><th>Họ tên</th><th>Thông tin</th><th>Hồ sơ hiện tại</th><th>Theo file Excel</th></tr></thead>
              <tbody>{d.changes.slice(0, 300).flatMap((c) => c.diff.map((x, i) => (
                <tr key={`${c.user_id}-${x.key}`}>{i === 0 && <><td rowSpan={c.diff.length}>{c.row}</td><td rowSpan={c.diff.length}><b>{c.ho_ten}</b></td></>}
                  <td>{x.label}</td><td className="muted">{x.old || '—'}</td><td>{x.value}</td></tr>)))}</tbody></table>
          </div>)}
        {d.unmatched.length > 0 && <details style={{ marginTop: 8 }}><summary>{d.unmatched.length} người trong file chưa có hồ sơ nhân sự</summary>
          <div className="muted" style={{ fontSize: 13 }}>{d.unmatched.slice(0, 300).map((u) => `${u.ho_ten} (${u.so_cccd || 'không có CCCD'})`).join(' · ')}</div></details>}
      </>}
    </Modal>
  );
}

/** Trộn thư: tạo hợp đồng từ file Excel tổng hợp nhân sự theo mẫu Word đã chọn */
export default function ContractExcel({ tpl, curTpl }) {
  const toast = useToast();
  const info = useFetch(() => api.get('/hrm/contract-gen/excel'), []);
  const match = useFetch(() => (tpl ? api.get(`/hrm/contract-gen/excel/match/${tpl}`).catch((e) => ({ error: e.message })) : Promise.resolve(null)), [tpl, info.data?.source?.id]);
  const [q, setQ] = useState('');
  const [co, setCo] = useState('');
  const [pb, setPb] = useState('');
  const [prof, setProf] = useState('');
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState('');
  const [save, setSave] = useState(false);
  const [result, setResult] = useState(null);
  const [sync, setSync] = useState(false);
  const people = info.data?.people || [];
  const opts = (k) => [...new Set(people.map((p) => p[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  const list = useMemo(() => {
    const s = strip(q);
    return people.filter((p) => (!co || p.ma_cong_ty === co) && (!pb || p.phong_ban === pb) && (!prof || (prof === 'yes' ? p.user_id : !p.user_id))
      && (!s || strip(`${p.ho_ten} ${p.so_cccd} ${p.don_vi} ${p.vi_tri}`).includes(s)));
  }, [people, q, co, pb, prof]);
  const upload = async (file) => {
    if (!file) return;
    setBusy('up');
    try { const r = await api.post('/hrm/contract-gen/excel', { name: file.name, data: await fileToBase64(file) }); info.reload(); setSel([]); toast(`Đã cập nhật file: ${r.source.rows} người`); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const allOn = list.length > 0 && list.every((p) => sel.includes(p.row));
  const generate = async () => {
    setBusy('gen'); setResult(null);
    try {
      const r = await api.post('/hrm/contract-gen/excel/generate', { template_id: tpl, rows: sel, save });
      setResult(r);
      await download(`/hrm/contract-gen/download/${r.token}`, r.count === 1 ? r.files[0] : 'hop-dong.zip');
      toast(`Đã tạo ${r.count} hợp đồng${save ? `, lưu ${r.saved} vào hồ sơ` : ''}`);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const missing = (match.data?.fields || []).filter((f) => !f.column);
  const src = info.data?.source;
  if (info.loading) return <div className="card"><Loading /></div>;
  return (
    <>
      <div className="card">
        <h2>2. File Excel tổng hợp nhân sự</h2>
        {src ? (
          <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div style={{ flex: 1, minWidth: 240 }}><b><I n="file" /> {src.file_name}</b> · sheet <b>{src.sheet}</b> · <b>{src.rows}</b> người<br />
              <small className="muted">Cập nhật {fmtDateTime(src.uploaded_at)}{src.uploaded_by ? ` bởi ${src.uploaded_by}` : ''}</small></div>
            <label className="btn btn-ghost"><I n="upload" />{busy === 'up' ? 'Đang đọc…' : 'Cập nhật file Excel'}<input type="file" accept=".xlsx,.xls,.xlsm" hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} /></label>
            <button className="btn btn-ghost" onClick={() => download('/hrm/contract-gen/excel/file', src.file_name)}><I n="download" />Tải file đang dùng</button>
            <button className="btn btn-ghost" onClick={() => setSync(true)}><I n="repeat" />Đồng bộ vào hồ sơ nhân sự</button>
          </div>
        ) : (
          <div className="info" style={{ margin: 0 }}>Chưa có file. Tải lên file Excel tổng hợp nhân sự (sheet có cột <b>HỌ VÀ TÊN</b>, mỗi dòng 1 người) – app giữ bản mới nhất, khi sửa file chỉ cần bấm <b>Cập nhật file Excel</b>.
            <div style={{ marginTop: 8 }}><label className="btn"><I n="upload" />{busy === 'up' ? 'Đang đọc…' : 'Tải file Excel lên'}<input type="file" accept=".xlsx,.xls,.xlsm" hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} /></label></div></div>
        )}
      </div>

      {src && <div className="card">
        <h2>3. Chọn người cần tạo hợp đồng ({sel.length}/{people.length})</h2>
        <div className="filters">
          <input placeholder="Tìm tên, CCCD, đơn vị, vị trí…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={co} onChange={(e) => setCo(e.target.value)}><option value="">Tất cả mã công ty</option>{opts('ma_cong_ty').map((x) => <option key={x}>{x}</option>)}</select>
          <select value={pb} onChange={(e) => setPb(e.target.value)}><option value="">Tất cả phòng ban</option>{opts('phong_ban').map((x) => <option key={x}>{x}</option>)}</select>
          <select data-nosearch value={prof} onChange={(e) => setProf(e.target.value)}><option value="">Hồ sơ: tất cả</option><option value="yes">Đã có hồ sơ</option><option value="no">Chưa có hồ sơ</option></select>
        </div>
        <div className="table-wrap" style={{ maxHeight: '55vh' }}>
          <table>
            <thead><tr><th><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? sel.filter((r) => !list.some((p) => p.row === r)) : [...new Set([...sel, ...list.map((p) => p.row)])])} /></th>
              <th>Dòng</th><th>Họ và tên</th><th>Số CCCD</th><th>Ngày sinh</th><th>Mã công ty</th><th>Đơn vị</th><th>Phòng ban</th><th>Vị trí</th><th>Hồ sơ</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.row} onClick={() => setSel(sel.includes(p.row) ? sel.filter((x) => x !== p.row) : [...sel, p.row])} style={{ cursor: 'pointer' }}>
                <td><input type="checkbox" checked={sel.includes(p.row)} readOnly /></td><td className="muted">{p.row}</td><td><b>{p.ho_ten}</b></td><td>{p.so_cccd}</td><td>{p.ngay_sinh}</td>
                <td>{p.ma_cong_ty}</td><td><small>{p.don_vi}</small></td><td>{p.phong_ban}</td><td>{p.vi_tri}</td>
                <td>{p.user_id ? <Badge color="green">Có</Badge> : <Badge>Chưa</Badge>}</td>
              </tr>))}</tbody>
          </table>
          {!list.length && <Empty>Không có người phù hợp bộ lọc</Empty>}
        </div>
      </div>}

      {src && <div className="card">
        <h2>4. Tạo hợp đồng</h2>
        {!tpl ? <div className="muted">Chọn mẫu hợp đồng ở bước 1.</div> : match.loading ? <Loading /> : match.data?.error ? <div className="error">{match.data.error}</div> : <>
          <div className="muted" style={{ fontSize: 13 }}>Mẫu <b>{curTpl?.name}</b>{match.data?.merge ? ' có trường trộn thư – ghép theo tên cột Excel' : ' chưa có trường trộn thư («TÊN_CỘT» hoặc MERGEFIELD) – nên dùng mẫu trộn thư'}.</div>
          {missing.length > 0 && <div className="warn" style={{ margin: '8px 0' }}>Không thấy cột Excel cho: {missing.map((f) => <b key={f.field}>«{f.field}» </b>)}– chỗ này sẽ để "…………".</div>}
          <details style={{ margin: '6px 0' }}><summary>Xem ghép trường ({(match.data?.fields || []).length})</summary>
            <table className="table-sm"><tbody>{(match.data?.fields || []).map((f) => <tr key={f.field}><td>«{f.field}»</td><td>→</td><td>{f.column ? f.column.replace(/\n/g, ' ') : <span className="overdue">không có cột</span>}</td></tr>)}</tbody></table></details>
        </>}
        <label className="row" style={{ marginTop: 8 }}><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} /> Lưu vào mục Hợp đồng của từng nhân sự (khớp số CCCD, kèm file, trạng thái "Chưa ký")</label>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn" disabled={!tpl || !sel.length || busy === 'gen' || match.data?.error} onClick={generate}>{busy === 'gen' ? 'Đang tạo…' : `Tạo ${sel.length} hợp đồng & tải về`}</button>
        </div>
        {result && <div className="info" style={{ marginTop: 8 }}>
          Đã tạo {result.count} file{result.saved ? `, lưu ${result.saved} hợp đồng vào hồ sơ` : ''}. <button className="link" onClick={() => download(`/hrm/contract-gen/download/${result.token}`, result.count === 1 ? result.files[0] : 'hop-dong.zip')}>Tải lại</button>
          {result.not_saved.length > 0 && <div style={{ marginTop: 4 }}>{result.not_saved.slice(0, 50).map((x) => <div key={x}><small><I n="warn" />{x}</small></div>)}</div>}
        </div>}
      </div>}
      {sync && <SyncModal onClose={() => setSync(false)} onDone={() => info.reload()} />}
    </>
  );
}
