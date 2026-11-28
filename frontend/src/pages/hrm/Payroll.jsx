import { useState, useMemo } from 'react';
import { api, qs, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Field, Badge, Stat, useToast, fileToBase64, MoneyInput } from '../../components/ui';
import { todayStr } from '../../constants';
import { FilePicker } from '../payables/PayableModals';
import I from '../../components/Icon';

const VND = (n) => (n == null || n === '' ? '' : (Math.round(Number(n)) || 0).toLocaleString('vi-VN'));
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/* ---------- Nhập file công: tự khớp theo tên ---------- */
export function ImportAttendance({ month, onClose, onDone }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [m, setM] = useState(month || todayStr().slice(0, 7));
  const [pv, setPv] = useState(null);
  const [map, setMap] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [only, setOnly] = useState(false);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const run = async (mode) => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post('/hrm/attendance/import', { data: await fileToBase64(files[0]), month: m, mode, map });
      if (mode === 'preview') { setPv(r); if (r.month && r.month !== m) setM(r.month); }
      else { toast(`Đã ghi công cho ${r.people} nhân viên (${r.saved} ô ngày${r.summaries ? `, ${r.summaries} dòng tổng công` : ''})`); onDone(); }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const rows = (pv?.rows || []).map((r) => (map[r.key] !== undefined ? { ...r, user_id: map[r.key] } : r));
  const nOk = rows.filter((r) => r.user_id).length;
  return (
    <Modal wide title="Nhập file chấm công – tự khớp theo tên nhân viên" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button>
        {!pv ? <button className="btn" disabled={busy || !files.length} onClick={() => run('preview')}>{busy ? 'Đang đọc…' : 'Đọc file'}</button>
          : <button className="btn" disabled={busy || !nOk} onClick={() => run('commit')}>{busy ? 'Đang ghi…' : `Ghi công cho ${nOk} nhân viên`}</button>}</>}>
      <div className="muted" style={{ marginBottom: 8 }}>Nhận 3 kiểu file: <b>bảng công tháng</b> (Họ tên + các cột ngày 1…31 ghi x, P, x/2, KL, CT, L…), <b>file máy chấm công</b> (mỗi dòng 1 lần quẹt: Mã/Tên, Ngày, Giờ) hoặc <b>bảng tổng công</b> (Họ tên, Tổng công, Nghỉ phép, Giờ làm thêm). Nhân viên được khớp theo mã NV / mã chấm công / CCCD, không có mã thì khớp theo <b>họ tên</b> (không phân biệt dấu, trùng tên thì xét phòng ban).</div>
      {err && <div className="error">{err}</div>}
      <div className="form-grid"><Field label="Tháng công"><input type="month" value={m} onChange={(e) => { setM(e.target.value); setPv(null); }} /></Field></div>
      <FilePicker files={files} setFiles={(fn) => { setFiles((cur) => (typeof fn === 'function' ? fn(cur) : fn).slice(-1)); setPv(null); setMap({}); }} accept=".xlsx,.xls,.csv" title="Kéo thả file chấm công (Excel / CSV)" hint="Bảng công tháng, file máy chấm công hoặc bảng tổng công" />
      {pv && <>
        <div className="stats" style={{ marginTop: 10 }}>
          <Stat label="Người trong file" value={pv.total} /><Stat label="Đã khớp nhân viên" value={nOk} /><Stat label="Chưa khớp" value={pv.total - nOk} tone={pv.total - nOk ? 'red' : ''} />
          <Stat label="Kiểu file" value={{ grid: 'Bảng công tháng', daily: 'Máy chấm công', summary: 'Tổng công' }[pv.layout]} />
        </div>
        <label className="row"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Chỉ hiện người chưa khớp</label>
        <div className="table-wrap" style={{ maxHeight: '45vh', marginTop: 6 }}><table>
          <thead><tr><th>Tên trong file</th><th>Mã / bộ phận</th><th>Công</th><th>Nhân viên trong hệ thống</th></tr></thead>
          <tbody>{rows.filter((r) => !only || !r.user_id).map((r) => (
            <tr key={r.key} style={!r.user_id ? { background: 'var(--amber-bg)' } : null}>
              <td><b>{r.name}</b>{r.unknown?.length > 0 && <div><small style={{ color: 'var(--red)' }}>Ký hiệu lạ: {r.unknown.join(', ')}</small></div>}</td>
              <td><small>{[r.code, r.dept].filter(Boolean).join(' · ')}</small></td>
              <td>{r.work_days ?? ''}{r.ot ? <small className="muted"> · OT {r.ot}h</small> : ''}</td>
              <td>
                <select style={{ maxWidth: 360 }} value={r.user_id || ''} onChange={(e) => setMap({ ...map, [r.key]: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">— Chưa khớp / bỏ qua —</option>
                  {r.matched && <option value={r.matched.id}>{r.matched.full_name} – {r.matched.department_name || ''} ({r.how})</option>}
                  {r.candidates.map((u) => <option key={u.id} value={u.id}>{u.full_name} – {u.department_name || ''} · {u.company_name || ''}</option>)}
                  <optgroup label="Tất cả nhân viên">{(dir.data || []).filter((u) => u.id !== r.matched?.id).map((u) => <option key={u.id} value={u.id}>{u.full_name} – {u.department_name || ''}</option>)}</optgroup>
                </select>
                {!r.user_id && r.candidates.length > 1 && <small className="muted"> {r.candidates.length} người trùng tên — chọn đúng người</small>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      </>}
    </Modal>
  );
}

/* ---------- Cấu hình lương ---------- */
function ConfigModal({ onClose }) {
  const toast = useToast();
  const { data } = useFetch(() => api.get('/hrm/payroll/config'), []);
  const [c, setC] = useState(null);
  if (data && !c) setC({ ...data, pit_text: data.pit_brackets.map(([a, r]) => `${a == null ? 'trên' : a}:${r}`).join('\n') });
  const save = async () => {
    try {
      const pit = c.pit_text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [a, r] = l.split(':'); return [/tr[eê]n|^$/i.test(a.trim()) ? null : Number(a.replace(/\D/g, '')), Number(r)]; });
      const { pit_text: _p, ...rest } = c;
      await api.put('/hrm/payroll/config', { ...rest, pit_brackets: pit });
      toast('Đã lưu cấu hình lương'); onClose();
    } catch (e) { toast(e.message, 'err'); }
  };
  const n = (k, l, hint) => <Field label={l} hint={hint}><input type="number" step="0.1" value={c[k]} onChange={(e) => setC({ ...c, [k]: Number(e.target.value) })} /></Field>;
  return (
    <Modal wide title="Cấu hình tính lương" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!c} onClick={save}>Lưu</button></>}>
      {!c ? <Loading /> : <>
        <h3>Bảo hiểm người lao động đóng (%)</h3>
        <div className="form-grid">{n('emp_bhxh', 'BHXH')}{n('emp_bhyt', 'BHYT')}{n('emp_bhtn', 'BHTN')}{n('emp_union', 'Đoàn phí công đoàn')}</div>
        <h3>Công ty đóng (%)</h3>
        <div className="form-grid">{n('com_bhxh', 'BHXH (gồm TNLĐ)')}{n('com_bhyt', 'BHYT')}{n('com_bhtn', 'BHTN')}{n('com_union', 'Kinh phí công đoàn')}</div>
        <div className="form-grid">
          <Field label="Mức trần lương đóng BH (đồng)" hint="= 20 × lương cơ sở"><MoneyInput value={c.insurance_cap} onChange={(v) => setC({ ...c, insurance_cap: v })} /></Field>
          {n('ot_rate', 'Hệ số làm thêm giờ (%)', 'Ngày thường 150%')}
          <Field label="Giảm trừ bản thân / tháng"><MoneyInput value={c.personal_deduction} onChange={(v) => setC({ ...c, personal_deduction: v })} /></Field>
          <Field label="Giảm trừ mỗi người phụ thuộc"><MoneyInput value={c.dependent_deduction} onChange={(v) => setC({ ...c, dependent_deduction: v })} /></Field>
          {n('short_contract_pit', 'Khấu trừ thuế HĐ < 3 tháng / thử việc (%)')}
        </div>
        <Field label="Biểu thuế TNCN lũy tiến (mỗi dòng: thu nhập tính thuế/tháng đến : thuế suất %)" hint="Mặc định biểu 5 bậc 2026: 10tr 5% · 30tr 10% · 60tr 20% · 100tr 30% · trên 35%. Anh đối chiếu văn bản hướng dẫn mới nhất.">
          <textarea rows={6} value={c.pit_text} onChange={(e) => setC({ ...c, pit_text: e.target.value })} style={{ fontFamily: 'monospace' }} />
        </Field>
      </>}
    </Modal>
  );
}

const EDIT = [['bonus', 'Thưởng'], ['other_income', 'Thu nhập khác'], ['ot_hours', 'Giờ làm thêm'], ['advance', 'Tạm ứng'], ['deduction', 'Khấu trừ khác']];
const MORE = [['work_days', 'Ngày công (sửa tay)'], ['paid_leave', 'Phép / lễ có lương'], ['base_salary', 'Lương cơ bản (ghi đè HĐ)'], ['allowance', 'Phụ cấp (ghi đè)'],
  ['insurance_salary', 'Lương đóng BH (ghi đè)'], ['dependents', 'Số người phụ thuộc'], ['non_taxable', 'Khoản không chịu thuế'], ['ot_pay', 'Tiền làm thêm (ghi đè)']];

function ItemModal({ period, row, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ ...row.manual });
  const c = row.calc;
  const save = async () => {
    try { await api.put(`/hrm/payroll/periods/${period.id}/items/${row.user_id}`, f); toast('Đã cập nhật'); onSaved(); } catch (e) { toast(e.message, 'err'); }
  };
  const L = [['Lương cơ bản', c.base], ['Phụ cấp', c.allowance], ['Công chuẩn', c.standard, 1], ['Ngày công thực tế', c.work_days, 1], ['Phép / lễ có lương', c.paid_leave, 1],
    ['Lương theo ngày công', c.salary], ['Phụ cấp thực nhận', c.allowance_paid], ['Tiền làm thêm', c.ot_pay], ['Thưởng', c.bonus], ['Thu nhập khác', c.other_income],
    ['TỔNG THU NHẬP', c.gross, 0, 1], ['BHXH + BHYT + BHTN', -c.insurance], ['Đoàn phí', -c.union_fee], ['Thu nhập tính thuế', c.taxable], ['Thuế TNCN', -c.pit],
    ['Tạm ứng', -c.advance], ['Khấu trừ khác', -c.deduction], ['THỰC LĨNH', c.net, 0, 1], ['Công ty đóng BH', c.company_insurance], ['Tổng chi phí công ty', c.company_cost]];
  return (
    <Modal wide title={`Phiếu lương: ${row.full_name}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Đóng</button>{period.can_edit && <button className="btn" onClick={save}>Lưu & tính lại</button>}</>}>
      <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 16 }}>
        <div><table style={{ width: '100%' }}><tbody>{L.map(([l, v, plain, bold]) => (
          <tr key={l} style={bold ? { fontWeight: 700, background: 'var(--primary-50)' } : null}><td>{l}</td><td className="num">{plain ? v : VND(v)}</td></tr>))}</tbody></table>
          {c.short_term && <small className="muted">HĐ thử việc / dưới 3 tháng: không đóng BH, khấu trừ thuế cố định.</small>}</div>
        <div>
          {period.can_edit ? <>
            <h3 style={{ marginTop: 0 }}>Nhập tay</h3>
            <div className="form-grid">{[...EDIT, ...MORE].map(([k, l]) => <Field key={k} label={l}>{['ot_hours', 'work_days', 'paid_leave', 'dependents'].includes(k)
              ? <input type="number" step="0.5" value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              : <MoneyInput value={f[k] ?? ''} onChange={(v) => setF({ ...f, [k]: v })} />}</Field>)}</div>
            <Field label="Ghi chú"><input value={f.note || ''} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <small className="muted">Để trống = lấy theo hợp đồng / bảng công.</small>
          </> : <div className="muted">{row.manual?.note}</div>}
        </div>
      </div>
    </Modal>
  );
}

export default function Payroll() {
  const { user } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(prevMonth());
  const [company, setCompany] = useState('');
  const [pid, setPid] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(false);
  const [item, setItem] = useState(null);
  const [q, setQ] = useState('');
  const isMgr = user.role === 'admin' || ['group_director', 'company_director'].includes(user.role) || (user.app_admin || []).includes('hrm') || user.perms?.payroll?.view;
  const periods = useFetch(() => (isMgr ? api.get('/hrm/payroll/periods') : Promise.resolve([])), []);
  const mine = useFetch(() => api.get('/hrm/payroll/my'), []);
  const companies = useFetch(() => api.get('/companies'), []);
  const cur = useFetch(() => (pid ? api.get(`/hrm/payroll/periods/${pid}`) : Promise.resolve(null)), [pid]);
  const p = cur.data;
  const compute = async () => {
    setBusy(true);
    try { const r = await api.post('/hrm/payroll/compute', { month, company_id: company ? Number(company) : null }); toast(`Đã tính lương ${r.people} người`); periods.reload(); setPid(r.id); cur.reload(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const rows = useMemo(() => (p?.rows || []).filter((r) => !q || `${r.full_name} ${r.employee_code} ${r.department_name}`.toLowerCase().includes(q.toLowerCase())), [p, q]);
  const sum = (k) => rows.reduce((s, r) => s + Number(r.calc[k] || 0), 0);
  if (!isMgr) {
    return (
      <>
        <div className="page-head"><div><h1>Phiếu lương của tôi</h1></div></div>
        <div className="card">{mine.loading ? <Loading /> : !mine.data.length ? <Empty>Chưa có phiếu lương nào được chốt</Empty> : mine.data.map((x) => (
          <details key={x.id} style={{ borderBottom: '1px solid var(--border)', padding: '8px 0' }}><summary><b>{x.title}</b> — thực lĩnh <b>{VND(x.calc.net)} đ</b></summary>
            <table style={{ width: '100%', maxWidth: 520 }}><tbody>{[['Ngày công', x.calc.work_days, 1], ['Phép / lễ', x.calc.paid_leave, 1], ['Lương theo công', x.calc.salary], ['Phụ cấp', x.calc.allowance_paid], ['Làm thêm', x.calc.ot_pay],
              ['Thưởng', x.calc.bonus], ['Tổng thu nhập', x.calc.gross], ['Bảo hiểm', -x.calc.insurance], ['Thuế TNCN', -x.calc.pit], ['Tạm ứng', -x.calc.advance], ['Khấu trừ', -x.calc.deduction], ['THỰC LĨNH', x.calc.net]]
              .map(([l, v, plain]) => <tr key={l}><td>{l}</td><td className="num">{plain ? v : VND(v)}</td></tr>)}</tbody></table>
          </details>))}</div>
      </>
    );
  }
  return (
    <>
      <div className="page-head">
        <div><h1>Bảng lương</h1><div className="sub">Lương theo ngày công (từ bảng chấm công) + phụ cấp, làm thêm, thưởng − bảo hiểm − thuế TNCN − tạm ứng = thực lĩnh</div></div>
        <div className="row">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          <select value={company} onChange={(e) => setCompany(e.target.value)} style={{ maxWidth: 260 }}><option value="">Toàn bộ (trong phạm vi)</option>{(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <button className="btn" disabled={busy} onClick={compute}>{busy ? 'Đang tính…' : <><I n="settings" />Tính lương tháng</>}</button>
          {(user.role === 'admin' || (user.app_admin || []).includes('hrm')) && <button className="btn btn-ghost" onClick={() => setCfg(true)}>Cấu hình</button>}
        </div>
      </div>
      <div className="card">
        <h2>Các bảng lương</h2>
        {periods.loading ? <Loading /> : !periods.data.length ? <Empty>Chưa có — chọn tháng rồi bấm "Tính lương tháng". Nhớ nhập file chấm công trước (Chấm công → Nhập file công).</Empty> : (
          <div className="row" style={{ flexWrap: 'wrap' }}>{periods.data.map((x) => (
            <button key={x.id} className={`btn ${pid === x.id ? '' : 'btn-ghost'}`} onClick={() => setPid(x.id)}>
              {x.month.slice(5)}/{x.month.slice(0, 4)}{x.company_name ? ` · ${x.company_name}` : ''} · {x.people} người {x.status === 'locked' ? <I n="lock" /> : ''}
            </button>))}</div>
        )}
      </div>
      {pid && (cur.loading && !p ? <Loading /> : p && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0 }}>{p.title}{p.company_name ? ` – ${p.company_name}` : ''} {p.status === 'locked' ? <Badge color="green">Đã chốt</Badge> : <Badge color="amber">Nháp</Badge>}</h2>
            <div className="row">
              <input placeholder="Tìm nhân viên…" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn btn-ghost" onClick={() => download(`/hrm/payroll/periods/${p.id}/export`, `bang-luong-${p.month}.xlsx`)}><I n="download" />Xuất Excel</button>
              {p.status === 'draft' && <button className="btn btn-ghost" onClick={async () => { if (confirm('Chốt bảng lương? Sau khi chốt nhân viên xem được phiếu lương và không sửa được nữa.')) { await api.post(`/hrm/payroll/periods/${p.id}/lock`, { locked: true }); cur.reload(); periods.reload(); } }}><I n="lock" />Chốt</button>}
              {p.status === 'locked' && <button className="btn btn-ghost" onClick={async () => { if (confirm('Mở chốt để sửa / tính lại?')) { await api.post(`/hrm/payroll/periods/${p.id}/lock`, { locked: false }); cur.reload(); periods.reload(); } }}>Mở chốt</button>}
              {p.status === 'draft' && <button className="btn btn-ghost" style={{ color: 'var(--red)' }} onClick={async () => { if (confirm('Xóa bảng lương này?')) { await api.del(`/hrm/payroll/periods/${p.id}`); setPid(null); periods.reload(); } }}>Xóa</button>}
            </div>
          </div>
          <div className="stats" style={{ marginTop: 10 }}>
            <Stat label="Số người" value={rows.length} sub={`Công chuẩn ${p.standard_days}`} /><Stat label="Tổng thu nhập" value={VND(sum('gross'))} />
            <Stat label="BH + thuế NLĐ" value={VND(sum('insurance') + sum('pit'))} /><Stat label="Tổng thực lĩnh" value={VND(sum('net'))} /><Stat label="Chi phí công ty" value={VND(sum('company_cost'))} />
          </div>
          <div className="table-wrap" style={{ maxHeight: '62vh' }}><table className="emp-table">
            <thead><tr><th className="sticky-col">Nhân viên</th><th className="num">Lương CB</th><th className="num">Công</th><th className="num">Lương công</th><th className="num">Phụ cấp</th><th className="num">Làm thêm</th>
              <th className="num">Thưởng</th><th className="num">Tổng TN</th><th className="num">Bảo hiểm</th><th className="num">Thuế TNCN</th><th className="num">Tạm ứng / KT</th><th className="num">Thực lĩnh</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.user_id} className="clickable" onClick={() => setItem(r)}>
                <td className="sticky-col"><b>{r.full_name}</b><br /><small className="muted">{r.department_name}</small>{!r.calc.base && <Badge color="red">Chưa có lương HĐ</Badge>}</td>
                <td className="num">{VND(r.calc.base)}</td><td className="num">{r.calc.paid_days}</td><td className="num">{VND(r.calc.salary)}</td><td className="num">{VND(r.calc.allowance_paid)}</td>
                <td className="num">{VND(r.calc.ot_pay)}</td><td className="num">{VND(r.calc.bonus + r.calc.other_income)}</td><td className="num"><b>{VND(r.calc.gross)}</b></td>
                <td className="num">{VND(r.calc.insurance)}</td><td className="num">{VND(r.calc.pit)}</td><td className="num">{VND(r.calc.advance + r.calc.deduction)}</td><td className="num"><b>{VND(r.calc.net)}</b></td>
              </tr>))}</tbody>
          </table></div>
          <small className="muted">Bấm vào từng người để xem phiếu lương chi tiết, nhập thưởng / tạm ứng / khấu trừ / giờ làm thêm. Lương cơ bản, phụ cấp, lương đóng BH lấy từ hợp đồng đang hiệu lực; số người phụ thuộc lấy từ hồ sơ.</small>
        </div>
      ))}
      {cfg && <ConfigModal onClose={() => setCfg(false)} />}
      {item && p && <ItemModal period={p} row={item} onClose={() => setItem(null)} onSaved={() => { setItem(null); cur.reload(); }} />}
    </>
  );
}
