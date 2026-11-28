import { useState } from 'react';
import { api, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, fileToBase64 } from '../../components/ui';
import { FilePicker } from './PayableModals';
import I from '../../components/Icon';

function DetectResult({ r }) {
  return (
    <>
      {r.missing?.length > 0
        ? <div className="warn" style={{ margin: 0 }}>Chưa tìm thấy ô: <b>{r.missing.join(', ')}</b>. Các trường này sẽ bỏ trống – có thể mở file mẫu, gõ <code>{'{{so_tien}}'}</code>, <code>{'{{nguoi_de_nghi}}'}</code>… vào đúng ô rồi tải lên lại.</div>
        : <div className="info" style={{ margin: 0 }}>Đã nhận diện đủ các ô chính trên sheet <b>{r.sheet || r.sheet_name}</b>.</div>}
      <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
        <table>
          <thead><tr><th>Thông tin sẽ điền</th><th>Ô</th><th>Nội dung hiện có trong mẫu</th></tr></thead>
          <tbody>{(r.summary || []).map((s) => (
            <tr key={s.field + s.cell}><td>{s.label}</td><td><code>{s.cell}</code></td><td className="muted"><small>{s.original}</small></td></tr>))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function UploadModal({ companies, onClose, onDone }) {
  const [f, setF] = useState({ name: '', company_id: '', is_default: false });
  const [file, setFile] = useState(null);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post('/payables/dntt-templates', { ...f, file_name: file.name, file: await fileToBase64(file) });
      setRes(r); onDone();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const changeSheet = async (sheet) => {
    try {
      await api.put(`/payables/dntt-templates/${res.id}`, { ...f, sheet });
      setRes({ ...(await api.get(`/payables/dntt-templates/${res.id}`)), id: res.id, sheets: res.sheets });
      onDone();
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal wide title="Tải lên mẫu ĐNTT" onClose={onClose}
      footer={res ? <button className="btn" onClick={onClose}>Xong</button>
        : <><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!file || !f.name || busy} onClick={upload}>{busy ? 'Đang đọc mẫu…' : 'Tải lên & nhận diện'}</button></>}>
      {err && <div className="error">{err}</div>}
      {!res ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            Chọn đúng file Excel ĐNTT công ty đang dùng (vd "Mẫu đề nghị thanh toán (AD 10.06.2026) - Mới.xlsx"). Không cần sửa gì trong file –
            hệ thống tự tìm các ô Người đề nghị, Số tiền, Bằng chữ, Đơn vị thụ hưởng, Số tài khoản, bảng lũy kế… và giữ nguyên logo, ô tick, chữ ký.
          </p>
          <Field label="File mẫu (.xlsx)" required><input type="file" accept=".xlsx" onChange={(e) => { const x = e.target.files[0]; setFile(x); if (x && !f.name) setF({ ...f, name: x.name.replace(/\.xlsx$/i, '') }); }} /></Field>
          <div className="form-grid">
            <Field label="Tên mẫu" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Áp dụng cho công ty" hint="Khoản nợ của công ty này sẽ tự dùng mẫu này">
              <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}>
                <option value="">— Dùng chung —</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>
          <label className="row"><input type="checkbox" checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} /> Đặt làm mẫu mặc định cho các công ty chưa có mẫu riêng</label>
        </>
      ) : (
        <>
          {res.sheets?.length > 1 && (
            <Field label="Sheet giấy đề nghị" hint="Đổi nếu hệ thống chọn sai sheet">
              <select value={res.sheet || res.sheet_name} onChange={(e) => changeSheet(e.target.value)}>
                {res.sheets.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          )}
          <DetectResult r={res} />
        </>
      )}
    </Modal>
  );
}

/* ---------- Tải nhiều mẫu cùng lúc vào kho ---------- */
function BulkUploadModal({ companies, onClose, onDone }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(null);
  const detect = async () => {
    setBusy(true); setErr('');
    try {
      const payload = await Promise.all(files.map(async (f) => ({ name: f.name, content: await fileToBase64(f) })));
      const r = await api.post('/payables/dntt-templates/batch-detect', { files: payload });
      setRows(r.map((x, i) => ({ ...x, content: payload[i].content, include: !x.error && !x.duplicate_of, company_id: x.company_id || '' })));
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const setRow = (i, k, v) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const save = async () => {
    setBusy(true); setErr('');
    let ok = 0; const fail = [];
    for (const x of rows.filter((r) => r.include)) {
      try {
        await api.post('/payables/dntt-templates', { name: x.name, company_id: x.company_id || null, file_name: x.file_name, file: x.content, sheet: x.sheet });
        ok++;
      } catch (e) { fail.push(`${x.file_name}: ${e.message}`); }
    }
    setBusy(false); setSaved({ ok, fail }); onDone();
    if (ok) toast(`Đã lưu ${ok} mẫu vào kho ĐNTT`);
  };
  const n = rows?.filter((r) => r.include).length || 0;
  return (
    <Modal wide title="Thêm mẫu ĐNTT vào kho (nhiều mẫu, nhiều công ty)" onClose={onClose}
      footer={saved ? <button className="btn" onClick={onClose}>Xong</button> : !rows
        ? <><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!files.length || busy} onClick={detect}>{busy ? 'Đang đọc mẫu…' : `Nhận diện ${files.length} file`}</button></>
        : <><button className="btn btn-ghost" onClick={() => setRows(null)}>← Chọn lại file</button><button className="btn btn-green" disabled={!n || busy || rows.some((r) => r.include && !r.name.trim())} onClick={save}>{busy ? 'Đang lưu…' : `Lưu ${n} mẫu vào kho`}</button></>}>
      {err && <div className="error">{err}</div>}
      {saved ? (
        <>
          <div className="info" style={{ margin: 0 }}>Đã lưu <b>{saved.ok}</b> mẫu vào kho.</div>
          {saved.fail.length > 0 && <div className="error">{saved.fail.map((x) => <div key={x}>{x}</div>)}</div>}
        </>
      ) : !rows ? (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Kéo thả cùng lúc các file mẫu ĐNTT (.xlsx) của nhiều công ty. Hệ thống tự nhận diện ô cần điền và <b>tự đoán công ty</b> theo MST / tên công ty trong mẫu hoặc tên file (vd "DNTT ICB.xlsx", "Mẫu DNTT Bến Tre.xlsx"). Anh kiểm tra lại cột Công ty rồi lưu.</p>
          <FilePicker files={files} setFiles={setFiles} accept=".xlsx,.xls" title={<><b>Kéo thả các file mẫu ĐNTT vào đây</b> hoặc bấm để chọn nhiều file</>} hint="File Excel .xlsx – giữ nguyên logo, ô tick, chữ ký của mẫu" />
        </>
      ) : (
        <div className="table-wrap"><table>
          <thead><tr><th></th><th>File</th><th>Tên mẫu</th><th>Công ty áp dụng</th><th>Nhận diện</th></tr></thead>
          <tbody>{rows.map((x, i) => (
            <tr key={i}>
              <td><input type="checkbox" disabled={!!x.error} checked={x.include} onChange={(e) => setRow(i, 'include', e.target.checked)} /></td>
              <td><small>{x.file_name}</small></td>
              <td>{!x.error && <input value={x.name} onChange={(e) => setRow(i, 'name', e.target.value)} />}</td>
              <td>{!x.error && (
                <>
                  <select value={x.company_id} onChange={(e) => setRow(i, 'company_id', e.target.value)}>
                    <option value="">— Dùng chung —</option>
                    {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {x.company_reason && String(x.company_id) === String(rows[i].company_id) && <small className="muted">tự nhận theo {x.company_reason}</small>}
                  {!x.company_reason && <small className="overdue">chưa đoán được – chọn công ty</small>}
                </>
              )}</td>
              <td>{x.error ? <span className="overdue"><small>{x.error}</small></span> : (
                <>
                  <Badge color={x.missing.length ? 'amber' : 'green'}>{x.found} ô</Badge>{x.sheets.length > 1 && <small className="muted"> · sheet {x.sheet}</small>}
                  {x.missing.length > 0 && <div><small className="muted">thiếu: {x.missing.join(', ')}</small></div>}
                  {x.duplicate_of && <div><small className="overdue">đã có trong kho (bỏ tick để không lưu trùng)</small></div>}
                </>
              )}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

export default function DnttTemplates() {
  const { user } = useAuth();
  const toast = useToast();
  const list = useFetch(() => api.get('/payables/dntt-templates'), []);
  const companies = useFetch(() => api.get('/companies'), []);
  const [upload, setUpload] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [q, setQ] = useState('');
  const [cid, setCid] = useState('');
  const [view, setView] = useState(null);
  const [edit, setEdit] = useState(null);
  const saveEdit = async () => {
    try {
      await api.put(`/payables/dntt-templates/${edit.id}`, { name: edit.name, company_id: edit.company_id || null, is_default: !!edit.is_default });
      toast('Đã lưu mẫu'); setEdit(null); list.reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const isAdmin = user.role === 'admin' || !!user.perms?.payables?.edit;
  const del = async (t) => {
    if (!confirm(`Xóa mẫu "${t.name}"?`)) return;
    await api.del(`/payables/dntt-templates/${t.id}`); toast('Đã xóa'); list.reload();
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Mẫu đề nghị thanh toán</h1><div className="sub">Mẫu ĐNTT riêng của từng công ty – dùng khi bấm "Lập ĐNTT"</div></div>
        {isAdmin && <div className="row"><button className="btn btn-ghost" onClick={() => setUpload(true)}><I n="upload" />Tải lên 1 mẫu</button><button className="btn" onClick={() => setBulk(true)}><I n="upload" />Thêm nhiều mẫu vào kho</button></div>}
      </div>
      <div className="card">
        <div className="info">Công ty chưa có mẫu riêng sẽ dùng <b>mẫu mặc định</b> (nếu có), hoặc mẫu <b>01A/ĐNCK chung của Tập đoàn</b> có sẵn trong hệ thống.</div>
        <div className="filters">
          <input placeholder="Tìm tên mẫu / file…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={cid} onChange={(e) => setCid(e.target.value)}>
            <option value="">Tất cả công ty</option><option value="none">Dùng chung</option>
            {(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {list.data && <span className="muted">{list.data.length} mẫu trong kho · {new Set(list.data.map((t) => t.company_id).filter(Boolean)).size} công ty có mẫu riêng</span>}
        </div>
        {list.loading ? <Loading /> : !list.data.length ? <Empty>Chưa có mẫu riêng nào</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Tên mẫu</th><th>Công ty áp dụng</th><th>Sheet</th><th className="num">Ô nhận diện</th><th></th></tr></thead>
            <tbody>{list.data.filter((t) => (!q || `${t.name} ${t.file_name || ''}`.toLowerCase().includes(q.toLowerCase())) && (!cid || (cid === 'none' ? !t.company_id : String(t.company_id) === cid))).map((t) => (
              <tr key={t.id}>
                <td>{t.name}{t.is_default && <> <Badge color="green">Mặc định</Badge></>}<br /><small className="muted">{t.file_name}</small></td>
                <td>{t.company_name || <span className="muted">Dùng chung</span>}</td>
                <td>{t.sheet_name}</td>
                <td className="num">{t.detected.length}</td>
                <td className="num">
                  <button className="link" onClick={async () => setView(await api.get(`/payables/dntt-templates/${t.id}`))}>Xem</button>
                  {' · '}<button className="link" onClick={() => download(`/payables/dntt-templates/${t.id}/file`, `${t.name}.xlsx`)}>Tải file</button>
                  {isAdmin && (user.role === 'admin' || t.created_by === user.id) && <>{' · '}<button className="link" onClick={() => setEdit({ ...t, company_id: t.company_id || '' })}>Sửa</button>{' · '}<button className="link" onClick={() => del(t)}>Xóa</button></>}
                </td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>
      {bulk && <BulkUploadModal companies={companies.data || []} onClose={() => setBulk(false)} onDone={list.reload} />}
      {upload && <UploadModal companies={companies.data || []} onClose={() => setUpload(false)} onDone={list.reload} />}
      {edit && (
        <Modal title="Sửa mẫu ĐNTT" onClose={() => setEdit(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setEdit(null)}>Hủy</button><button className="btn" disabled={!edit.name.trim()} onClick={saveEdit}>Lưu</button></>}>
          <Field label="Tên mẫu" required><input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && edit.name.trim() && saveEdit()} /></Field>
          <Field label="Áp dụng cho công ty">
            <select value={edit.company_id} onChange={(e) => setEdit({ ...edit, company_id: e.target.value })}>
              <option value="">— Dùng chung —</option>
              {(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <label className="row"><input type="checkbox" checked={!!edit.is_default} onChange={(e) => setEdit({ ...edit, is_default: e.target.checked })} /> Mẫu mặc định cho các công ty chưa có mẫu riêng</label>
          <small className="muted">File gốc: {edit.file_name}</small>
        </Modal>
      )}
      {view && <Modal wide title={view.name} onClose={() => setView(null)} footer={<button className="btn" onClick={() => setView(null)}>Đóng</button>}><DetectResult r={view} /></Modal>}
    </>
  );
}
