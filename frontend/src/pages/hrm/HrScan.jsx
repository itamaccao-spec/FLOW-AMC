import { useState, useRef } from 'react';
import { api } from '../../api';
import { Modal, Badge, useToast, fileToBase64 } from '../../components/ui';
import { fmtDate } from '../../constants';
import I from '../../components/Icon';

/* ---------- PDF scan (ảnh) -> PNG ngay trên trình duyệt ---------- */
async function pdfToImages(file, maxPages = 6) {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2.2 });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    out.push({ name: `${file.name}-trang-${i}.png`, mime: 'image/png', data: canvas.toDataURL('image/png').split(',')[1] });
  }
  return out;
}

/** Scan hồ sơ của 1 người (1 hoặc nhiều tệp: ảnh / PDF / Word) -> các trường đã đọc được */
export async function scanPerson(files) {
  const payload = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, data: await fileToBase64(f) })));
  try {
    return await api.post('/hrm/employees/scan', { files: payload });
  } catch (e) {
    if (!e.data?.need_images) throw e;
    const imgs = [];
    for (const [i, f] of files.entries()) {
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') imgs.push(...(await pdfToImages(f)));
      else imgs.push(payload[i]);
    }
    return api.post('/hrm/employees/scan', { files: imgs });
  }
}

const ACCEPT = '.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.pdf,.docx';
export const SCAN_LABEL = {
  id_number: 'Số CCCD', birth_date: 'Ngày sinh', gender: 'Giới tính', hometown: 'Quê quán', birth_place: 'Nơi sinh', permanent_address: 'Thường trú',
  current_address: 'Tạm trú', id_issue_date: 'Ngày cấp', id_issue_place: 'Nơi cấp', id_expiry_date: 'Hết hạn CCCD', ethnicity: 'Dân tộc', religion: 'Tôn giáo',
  nationality: 'Quốc tịch', marital_status: 'Hôn nhân', personal_email: 'Email', education_level: 'Trình độ', major: 'Chuyên ngành', school: 'Trường',
  political_theory: 'Lý luận CT', personal_tax_code: 'MST', social_insurance_no: 'Sổ BHXH', bank_account: 'STK', bank_name: 'Ngân hàng', hire_date: 'Ngày vào làm',
};
const show = (k, v) => (k.endsWith('_date') ? fmtDate(v) : k === 'gender' ? { male: 'Nam', female: 'Nữ', other: 'Khác' }[v] : v);

/* ---------- Scan nhiều hồ sơ một lúc ---------- */
export function BatchScan({ companies, departments, onClose, onDone }) {
  const toast = useToast();
  const ref = useRef();
  const [items, setItems] = useState([]); // {key, files, status, data, include, error}
  const [mode, setMode] = useState('file'); // file: mỗi tệp 1 người | one: tất cả tệp là 1 người
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState(false);
  const [open, setOpen] = useState(null);

  const addFiles = (list) => {
    const fs = [...list].filter((f) => /\.(jpe?g|png|webp|bmp|tiff?|pdf|docx)$/i.test(f.name) || f.type.startsWith('image/'));
    if (!fs.length) return;
    if (mode === 'one') setItems((cur) => [...cur, { key: Date.now(), files: fs, status: 'wait' }]);
    else setItems((cur) => [...cur, ...fs.map((f, i) => ({ key: `${Date.now()}-${i}`, files: [f], status: 'wait' }))]);
  };
  const upd = (key, patch) => setItems((cur) => cur.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const updData = (key, patch) => setItems((cur) => cur.map((x) => (x.key === key ? { ...x, data: { ...x.data, ...patch } } : x)));
  const updProf = (key, k, v) => setItems((cur) => cur.map((x) => (x.key === key ? { ...x, data: { ...x.data, profile: { ...x.data.profile, [k]: v } } } : x)));

  const runAll = async () => {
    setRunning(true);
    for (const it of items) {
      if (it.status === 'done') continue;
      upd(it.key, { status: 'run', error: null });
      try {
        const d = await scanPerson(it.files);
        upd(it.key, { status: 'done', data: d, include: !d.duplicate });
      } catch (e) { upd(it.key, { status: 'err', error: e.message }); }
    }
    setRunning(false);
  };
  const missing = (d) => [!d.full_name?.trim() && 'họ tên', !/^(\d{9}|\d{12})$/.test(d.profile?.id_number || '') && 'số CCCD (12 số)'].filter(Boolean);
  const create = async () => {
    const bad = items.filter((x) => x.include && x.data && missing(x.data).length);
    if (bad.length) {
      bad.forEach((x) => upd(x.key, { error: `Cần nhập ${missing(x.data).join(' và ')} trước khi tạo` }));
      toast(`${bad.length} hồ sơ còn thiếu họ tên / CCCD — anh điền vào ô tô đỏ`, 'err');
      return;
    }
    const sel = items.filter((x) => x.include && x.data);
    setSaving(true);
    try {
      const r = await api.post('/hrm/employees/scan-create', { items: sel.map((x) => ({
        full_name: x.data.full_name, phone: x.data.phone, position: x.data.position, company_id: x.data.company_id || null,
        company_name: x.data.company_id ? null : x.data.company_name, department_id: x.data.department_id || null,
        department_name: x.data.department_id ? null : x.data.department_name, profile: x.data.profile,
      })) });
      r.created.forEach((c) => upd(sel[c.index].key, { include: false, created: c.id }));
      r.errors.forEach((e) => upd(sel[e.index].key, { error: e.error }));
      toast(`Đã tạo ${r.created.length} nhân sự${r.companies ? `, ${r.companies} công ty mới` : ''}${r.departments ? `, ${r.departments} phòng ban mới` : ''}${r.errors.length ? ` · ${r.errors.length} lỗi` : ''}`, r.errors.length ? 'err' : undefined);
      if (!r.errors.length) onDone();
    } catch (e) { toast(e.message, 'err'); } finally { setSaving(false); }
  };
  const nSel = items.filter((x) => x.include && x.data).length;
  const waiting = items.filter((x) => x.status !== 'done').length;
  return (
    <Modal wide title="Scan hồ sơ nhân viên (nhiều hồ sơ một lúc)" onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Đóng</button>
        <button className="btn btn-ghost right" disabled={running || !waiting} onClick={runAll}>{running ? `Đang đọc… (${items.filter((x) => x.status === 'done').length}/${items.length})` : `Đọc ${waiting} hồ sơ`}</button>
        <button className="btn" disabled={saving || running || !nSel} onClick={create}>{saving ? 'Đang tạo…' : `Tạo ${nSel} nhân sự`}</button>
      </>}>
      <span className="scan-batch" />
      <div className="row" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
        <label className="row"><input type="radio" checked={mode === 'file'} onChange={() => setMode('file')} /> Mỗi tệp là 1 nhân viên</label>
        <label className="row"><input type="radio" checked={mode === 'one'} onChange={() => setMode('one')} /> Các tệp chọn cùng lúc là của 1 nhân viên (CCCD 2 mặt + lý lịch…)</label>
      </div>
      <div className={`dropzone ${drag ? 'drag' : ''}`} style={{ border: '2px dashed var(--border)', borderRadius: 10, padding: 18, textAlign: 'center', cursor: 'pointer', background: drag ? 'var(--primary-50)' : '' }}
        onClick={() => ref.current.click()} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
        <I n="file" />Kéo thả ảnh chụp / file scan hồ sơ vào đây (JPG, PNG, PDF, Word) — chọn được nhiều tệp
        <input ref={ref} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      </div>
      <small className="muted">Hệ thống đọc chữ (OCR) trên máy chủ của anh, tự điền họ tên, CCCD, ngày sinh, quê quán, địa chỉ, học vấn, ngân hàng… và tự nhận công ty / phòng ban có trong hồ sơ. Anh xem lại rồi bấm Tạo.</small>
      {items.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 10, maxHeight: '55vh' }}>
          <table>
            <thead><tr><th style={{ width: 28 }} /><th>Tệp</th><th>Họ tên</th><th>Số CCCD</th><th>Ngày sinh</th><th>Công ty</th><th>Phòng ban</th><th>Vị trí</th><th /></tr></thead>
            <tbody>{items.map((x) => {
              const d = x.data;
              const depts = (departments || []).filter((dp) => d && String(dp.company_id) === String(d.company_id));
              return [
                <tr key={x.key}>
                  <td>{d && !x.created && <input type="checkbox" checked={!!x.include} onChange={(e) => upd(x.key, { include: e.target.checked })} />}</td>
                  <td><small>{x.files.map((f) => f.name).join(', ')}</small><br />
                    {x.status === 'wait' && <Badge>Chờ đọc</Badge>}{x.status === 'run' && <Badge color="blue">Đang đọc…</Badge>}
                    {x.status === 'err' && <Badge color="red">Lỗi</Badge>}{x.created && <Badge color="green">Đã tạo</Badge>}
                    {d?.duplicate && <Badge color="amber">Trùng: {d.duplicate.full_name}</Badge>}
                    {x.error && <div className="error" style={{ padding: 4, margin: '4px 0 0' }}>{x.error}</div>}</td>
                  {d ? <>
                    <td><input style={{ minWidth: 170, ...(!d.full_name?.trim() ? { borderColor: 'var(--red)', background: 'var(--red-bg)' } : {}) }} placeholder="Chưa đọc được – nhập tay" value={d.full_name || ''}
                      onChange={(e) => { updData(x.key, { full_name: e.target.value }); upd(x.key, { error: null }); }} /></td>
                    <td><input value={d.profile.id_number || ''} inputMode="numeric" style={{ width: 130, ...(!/^(\d{9}|\d{12})$/.test(d.profile.id_number || '') ? { borderColor: 'var(--red)', background: 'var(--red-bg)' } : {}) }} onChange={(e) => updProf(x.key, 'id_number', e.target.value.replace(/\D/g, '').slice(0, 12))} /></td>
                    <td><input type="date" value={d.profile.birth_date || ''} onChange={(e) => updProf(x.key, 'birth_date', e.target.value)} /></td>
                    <td><select style={{ minWidth: 200, maxWidth: 260 }} value={d.company_id || ''} onChange={(e) => updData(x.key, { company_id: e.target.value ? Number(e.target.value) : null, department_id: null })}>
                      <option value="">{d.company_name && !d.company_id ? `+ Tạo mới: ${d.company_name}` : '— Chọn —'}</option>
                      {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                      {d.company_id && d.company_reason && <small className="muted" title={d.company_reason}><I n="check" />tự nhận từ hồ sơ</small>}</td>
                    <td><select style={{ minWidth: 150 }} value={d.department_id || ''} onChange={(e) => updData(x.key, { department_id: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">{d.department_name && !d.department_id ? `+ Tạo mới: ${d.department_name}` : '—'}</option>
                      {depts.map((dp) => <option key={dp.id} value={dp.id}>{dp.name}</option>)}</select></td>
                    <td><input style={{ minWidth: 130 }} value={d.position || ''} onChange={(e) => updData(x.key, { position: e.target.value })} /></td>
                    <td><button className="link" onClick={() => setOpen(open === x.key ? null : x.key)}>{open === x.key ? 'Thu gọn' : `+${Object.keys(d.profile).length} trường`}</button></td>
                  </> : <td colSpan={7} />}
                </tr>,
                open === x.key && d ? <tr key={x.key + 'd'}><td /><td colSpan={8}>
                  <div className="form-grid">{Object.keys(SCAN_LABEL).map((k) => (
                    <label key={k} className="field"><span className="field-label">{SCAN_LABEL[k]}</span>
                      <input type={k.endsWith('_date') ? 'date' : 'text'} value={d.profile[k] || ''} onChange={(e) => updProf(x.key, k, e.target.value)} /></label>))}</div>
                  <details><summary className="muted">Chữ đọc được ({d.text_length} ký tự)</summary><pre className="pre" style={{ maxHeight: 200, overflow: 'auto', fontSize: 12 }}>{d.text_preview}</pre></details>
                </td></tr> : null,
              ];
            })}</tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export { show as showScanValue };
