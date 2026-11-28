/**
 * Theo dõi tài khoản AI (Công nợ): báo cáo chi phí, hóa đơn mua AI, tài khoản & người dùng, xuất bảng kê thanh toán.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { api, qs, download, blobUrl } from '../../api';
import PayAllSelect from '../../components/PayAllSelect';
import { useFetch, Loading, Empty, Modal, Field, Badge, useToast, fileToBase64 } from '../../components/ui';
import { money, fmtDate, todayStr } from '../../constants';
import { ZoomCard, Chips } from '../../components/DashKit';
import I from '../../components/Icon';

const PAL = ['#302e6d', '#d4382c', '#2f80ed', '#16a34a', '#f59e0b', '#8b5cf6', '#0ea5e9', '#ec4899', '#64748b', '#14b8a6'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cur2 = (v, c) => (c === 'VND' ? money(v) : Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (r) => `${Math.round(Number(r || 0) * 1000) / 10}%`;
const calcTax = (sub, r, mode, c) => { const t = mode === 'gross' && r < 1 ? (sub * r) / (1 - r) : sub * r; return c === 'VND' ? Math.round(t) : Math.round(t * 100) / 100; };

const uLabel = (u) => `${u.full_name}${u.department_name ? ` – ${u.department_name}` : ''}${u.company_code ? ` (${u.company_code})` : ''}`;
/** Người dùng: chọn nhân viên có sẵn (gợi ý khi gõ) hoặc gõ tên người ngoài */
function UserOrName({ users, value, onChange, autoFocus, onKeyDown, onBlur, placeholder = 'Chọn nhân viên hoặc gõ tên…' }) {
  const list = users || [];
  const init = value.user_id ? uLabel(list.find((u) => u.id === Number(value.user_id)) || { full_name: value.user_label || '' }) : value.user_name || '';
  const [t, setT] = useState(init);
  const id = useMemo(() => `uon-${Math.random().toString(36).slice(2)}`, []);
  const pick = (txt) => { setT(txt); const u = list.find((x) => uLabel(x) === txt); onChange(u ? { user_id: u.id, user_name: null } : { user_id: null, user_name: txt.trim() || null }); };
  return (<>
    <input list={id} value={t} autoFocus={autoFocus} placeholder={placeholder} onChange={(e) => pick(e.target.value)} onKeyDown={onKeyDown} onBlur={onBlur} />
    <datalist id={id}>{list.map((u) => <option key={u.id} value={uLabel(u)} />)}</datalist>
  </>);
}

/** Xem / in / tải file hóa đơn gốc */
function FileViewer({ inv, onClose, onChanged, canEdit }) {
  const toast = useToast();
  const [url, setUrl] = useState(null);
  const frame = useRef(null); const up = useRef(null);
  const ext = (inv.file_name || '').split('.').pop().toLowerCase();
  const isImg = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
  useEffect(() => { let u; blobUrl(`/ai-tools/invoices/${inv.id}/file`).then((x) => { u = x; setUrl(x); }).catch((e) => toast(e.message, 'err')); return () => u && URL.revokeObjectURL(u); }, [inv.id]);
  const print = () => {
    if (isImg) { const w = window.open('', '_blank'); w.document.write(`<title>${inv.file_name}</title><img src="${url}" style="max-width:100%" onload="setTimeout(()=>print(),200)">`); w.document.close(); return; }
    try { frame.current.contentWindow.focus(); frame.current.contentWindow.print(); } catch { window.open(url, '_blank'); }
  };
  const save = () => { const a = document.createElement('a'); a.href = url; a.download = inv.file_name || 'hoa-don'; a.click(); };
  const replace = async (file) => { try { await api.put(`/ai-tools/invoices/${inv.id}/file`, { name: file.name, content: await fileToBase64(file) }); toast('Đã thay file hóa đơn'); onChanged(); } catch (e) { toast(e.message, 'err'); } };
  const remove = async () => { if (!confirm('Gỡ file hóa đơn này?')) return; try { await api.del(`/ai-tools/invoices/${inv.id}/file`); onChanged(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal wide title={`Hóa đơn ${inv.tool} · ${fmtDate(inv.pay_date)} · ${inv.file_name || ''}`} onClose={onClose}
      footer={<>
        {canEdit && <><button className="btn btn-ghost" onClick={() => up.current?.click()}><I n="upload" />Thay file</button>
          <input ref={up} type="file" hidden accept=".pdf,image/*,.eml,.html" onChange={(e) => { if (e.target.files[0]) replace(e.target.files[0]); e.target.value = ''; }} />
          <button className="btn btn-ghost" onClick={remove}><I n="trash" />Gỡ file</button></>}
        <button className="btn btn-ghost right" disabled={!url} onClick={save}><I n="download" />Tải về</button>
        <button className="btn" disabled={!url} onClick={print}><I n="file" />In</button></>}>
      {!url ? <Loading /> : isImg ? <img src={url} alt="" className="ai-file-img" /> : <iframe ref={frame} src={url} title="hóa đơn" className="ai-file-frame" />}
    </Modal>
  );
}

/** Kỳ nhanh: tuần / tháng */
function periodOf(k) {
  const d = new Date(); const dow = (d.getDay() + 6) % 7;
  const mon = new Date(d); mon.setDate(d.getDate() - dow);
  const add = (x, n) => { const y = new Date(x); y.setDate(y.getDate() + n); return y; };
  if (k === 'tw') return [ymd(mon), ymd(add(mon, 6))];
  if (k === 'lw') return [ymd(add(mon, -7)), ymd(add(mon, -1))];
  if (k === 'tm') return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
  if (k === 'lm') return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 0))];
  if (k === 'ty') return [`${d.getFullYear()}-01-01`, `${d.getFullYear()}-12-31`];
  return ['', ''];
}
const QUICK = [['tw', 'Tuần này'], ['lw', 'Tuần trước'], ['tm', 'Tháng này'], ['lm', 'Tháng trước'], ['ty', 'Năm nay'], ['all', 'Tất cả']];

function PeriodBar({ f, setF, comps, extra }) {
  return (
    <div className="filters" style={{ alignItems: 'center' }}>
      <Chips value={f.rq} onPick={(k) => { const [from, to] = periodOf(k); setF({ ...f, rq: k, from, to }); }} items={QUICK} />
      <span className="dk-dates"><input type="date" value={f.from} onChange={(e) => setF({ ...f, rq: '', from: e.target.value })} />→<input type="date" value={f.to} onChange={(e) => setF({ ...f, rq: '', to: e.target.value })} /></span>
      {(comps || []).length > 1 && <select style={{ maxWidth: 280 }} value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}><option value="">Mọi công ty thanh toán</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      {extra}
    </div>
  );
}

/* ---------- tài khoản AI ---------- */
function AccountForm({ acc, meta, onClose, onSaved }) {
  const toast = useToast();
  const comps = useFetch(() => api.get('/companies'), []);
  const users = useFetch(() => api.get('/users/directory'), []);
  const [f, setF] = useState(acc ? { ...acc, unit_price: acc.unit_price ?? '', members: acc.members.map((m) => ({ ...m, ext: !m.user_id })) } : { tool: '', vendor: '', plan: '', login_email: '', seats: 1, cycle: 'month', currency: 'USD', unit_price: '', tax_rate: 0.1, tax_mode: 'net', company_id: '', card: '', next_renewal: '', status: 'active', note: '', members: [] });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const pickTool = (t) => { const v = meta.tools.find((x) => x.tool === t); setF((s) => ({ ...s, tool: t, ...(v && !acc ? { vendor: v.vendor, tax_mode: v.tax_mode, tax_rate: v.tax_rate } : {}) })); };
  const setM = (i, patch) => set('members', f.members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const save = async () => {
    try {
      const body = { ...f, members: f.members.map((m) => ({ user_id: m.ext ? null : m.user_id, user_name: m.ext ? m.user_name : null, company_id: m.company_id || null, from_date: m.from_date || null, to_date: m.to_date || null, note: m.note || null })) };
      if (acc) await api.put(`/ai-tools/accounts/${acc.id}`, body); else await api.post('/ai-tools/accounts', body);
      toast('Đã lưu tài khoản AI'); onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Modal wide title={acc ? `Sửa tài khoản ${acc.tool}` : 'Thêm tài khoản AI'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.tool} onClick={save}>Lưu</button></>}>
      <div className="form-grid">
        <Field label="Công cụ AI" required><input list="ai-tools" value={f.tool} onChange={(e) => pickTool(e.target.value)} placeholder="Claude, ChatGPT, Gemini…" /><datalist id="ai-tools">{meta.tools.map((t) => <option key={t.tool} value={t.tool} />)}</datalist></Field>
        <Field label="Nhà cung cấp"><input value={f.vendor || ''} onChange={(e) => set('vendor', e.target.value)} /></Field>
        <Field label="Gói dịch vụ"><input value={f.plan || ''} onChange={(e) => set('plan', e.target.value)} placeholder="Team – Standard, ChatGPT Plus…" /></Field>
        <Field label="Email đăng nhập / tài khoản"><input value={f.login_email || ''} onChange={(e) => set('login_email', e.target.value)} /></Field>
        <Field label="Số chỗ (seat)"><input type="number" min={1} value={f.seats} onChange={(e) => set('seats', e.target.value)} /></Field>
        <Field label="Chu kỳ"><select value={f.cycle} onChange={(e) => set('cycle', e.target.value)}><option value="month">Hằng tháng</option><option value="year">Hằng năm</option><option value="prepaid">Nạp trước (API)</option></select></Field>
        <Field label="Đơn giá / chỗ / kỳ (chưa thuế)"><div className="row" style={{ flexWrap: 'nowrap' }}><input type="number" step="0.01" value={f.unit_price} onChange={(e) => set('unit_price', e.target.value)} /><select style={{ maxWidth: 90 }} value={f.currency} onChange={(e) => set('currency', e.target.value)}><option>USD</option><option>VND</option><option>EUR</option></select></div></Field>
        <Field label="Thuế" hint="Gộp: thuế = giá/(1−t)×t (Anthropic, Google) · Cộng thêm: thuế = giá×t"><div className="row" style={{ flexWrap: 'nowrap' }}><input type="number" step="0.01" value={f.tax_rate} onChange={(e) => set('tax_rate', e.target.value)} style={{ maxWidth: 100 }} /><select value={f.tax_mode} onChange={(e) => set('tax_mode', e.target.value)}><option value="net">Cộng thêm</option><option value="gross">Tính trên giá gộp</option></select></div></Field>
        <Field label="Công ty thanh toán"><select value={f.company_id || ''} onChange={(e) => set('company_id', e.target.value)}><option value="">— Công ty của tôi —</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Thẻ thanh toán"><input value={f.card || ''} onChange={(e) => set('card', e.target.value)} placeholder="Mastercard 7859" /></Field>
        <Field label="Gia hạn tiếp theo"><input type="date" value={f.next_renewal || ''} onChange={(e) => set('next_renewal', e.target.value)} /></Field>
        <Field label="Trạng thái"><select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="active">Đang dùng</option><option value="paused">Tạm dừng</option><option value="cancelled">Đã hủy</option></select></Field>
      </div>
      <div className="ql-sec"><b>Người dùng ({f.members.length}/{f.seats} chỗ)</b><button className="btn btn-sm btn-ghost" onClick={() => set('members', [...f.members, { ext: false, user_id: null, user_name: '', company_id: '' }])}><I n="plus" />Thêm người dùng</button></div>
      {f.members.map((m, i) => (
        <div key={i} className="ai-mem">
          <div className="seg"><button type="button" className={!m.ext ? 'active' : ''} onClick={() => setM(i, { ext: false })}>Có sẵn</button><button type="button" className={m.ext ? 'active' : ''} onClick={() => setM(i, { ext: true })}>Gõ tên</button></div>
          {m.ext ? <input value={m.user_name || ''} onChange={(e) => setM(i, { user_name: e.target.value })} placeholder="Họ tên" />
            : <select value={m.user_id || ''} onChange={(e) => { const u = (users.data || []).find((x) => String(x.id) === e.target.value); setM(i, { user_id: e.target.value ? Number(e.target.value) : null, company_id: u?.company_id || m.company_id }); }}>
              <option value="">— Chọn người —</option>{(users.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.department_name ? ` – ${u.department_name}` : ''}{u.company_code ? ` (${u.company_code})` : ''}</option>)}</select>}
          <select value={m.company_id || ''} onChange={(e) => setM(i, { company_id: e.target.value })} title="Công ty của người dùng (tính chi phí)"><option value="">— Công ty người dùng —</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <input type="date" value={m.from_date || ''} onChange={(e) => setM(i, { from_date: e.target.value })} title="Dùng từ ngày" />
          <input type="date" value={m.to_date || ''} onChange={(e) => setM(i, { to_date: e.target.value })} title="Đến ngày (bỏ trống = đang dùng)" />
          <button className="icon-btn" title="Bỏ" onClick={() => set('members', f.members.filter((_, j) => j !== i))}><I n="x" /></button>
        </div>
      ))}
      {!f.members.length && <small className="muted">Chưa gán người dùng – chi phí sẽ tính cho công ty thanh toán.</small>}
      <Field label="Ghi chú"><textarea value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></Field>
    </Modal>
  );
}
function Accounts({ meta }) {
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/ai-tools/accounts'), []);
  const [ed, setEd] = useState(null);
  const del = async (a) => { if (!confirm(`Xóa tài khoản ${a.tool} – ${a.plan || ''}? Hóa đơn đã nhập vẫn giữ.`)) return; try { await api.del(`/ai-tools/accounts/${a.id}`); reload(); } catch (e) { toast(e.message, 'err'); } };
  const soon = (d) => d && d <= ymd(new Date(Date.now() + 7 * 864e5));
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>{meta.perms.create && <button className="btn" onClick={() => setEd({})}><I n="plus" />Thêm tài khoản AI</button>}<span className="muted" style={{ fontSize: 13 }}>Gán người dùng cho từng tài khoản – hóa đơn nhập vào tự khớp theo email / công cụ / gói và chia chi phí theo từng chỗ.</span></div>
      {loading ? <Loading /> : !data.length ? <Empty>Chưa có tài khoản AI</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Công cụ · gói</th><th>Tài khoản</th><th>Người dùng</th><th>Công ty thanh toán</th><th className="num">Giá / chỗ</th><th>Gia hạn</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{data.map((a) => (
            <tr key={a.id}>
              <td><b>{a.tool}</b><br /><small className="muted">{a.plan}{a.vendor ? ` · ${a.vendor}` : ''}</small></td>
              <td><small>{a.login_email}{a.card ? <><br />{a.card}</> : ''}</small></td>
              <td><div className="ai-chips">{a.members.map((m) => <span key={m.id} className="ai-chip" title={m.company_name || ''}>{m.user_name}</span>)}<small className="muted">{a.members.length}/{a.seats} chỗ</small></div></td>
              <td><small>{a.company_name}</small></td>
              <td className="num nowrap">{a.unit_price != null ? `${cur2(a.unit_price, a.currency)} ${a.currency}` : ''}<br /><small className="muted">{{ month: '/tháng', year: '/năm', prepaid: 'nạp trước' }[a.cycle]}</small></td>
              <td className="nowrap"><span className={soon(a.next_renewal) ? 'overdue' : ''}>{fmtDate(a.next_renewal)}</span>{a.last_paid && <><br /><small className="muted">TT gần nhất {fmtDate(a.last_paid)}</small></>}</td>
              <td><Badge color={a.status === 'active' ? 'green' : a.status === 'paused' ? 'amber' : 'gray'}>{{ active: 'Đang dùng', paused: 'Tạm dừng', cancelled: 'Đã hủy' }[a.status]}</Badge></td>
              <td className="nowrap">{meta.perms.edit && <button className="icon-btn" title="Sửa" onClick={() => setEd(a)}><I n="pen" size={15} /></button>}{meta.perms.delete && <button className="icon-btn" title="Xóa" onClick={() => del(a)}><I n="trash" size={15} /></button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {ed && <AccountForm acc={ed.id ? ed : null} meta={meta} onClose={() => setEd(null)} onSaved={() => { setEd(null); reload(); }} />}
    </div>
  );
}

/* ---------- hóa đơn ---------- */
function InvForm({ inv, meta, accounts, comps, users, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(inv?.id ? { ...inv, rate: inv.rate ?? '' } : { tool: '', vendor: '', plan: '', doc_no: '', pay_date: todayStr(), currency: 'USD', qty: 1, unit_price: '', tax_rate: 0.1, tax_mode: 'net', account_id: '', company_id: '', note: '', ...inv });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const pickAcc = (id) => { const a = accounts.find((x) => String(x.id) === String(id)); setF((s) => ({ ...s, account_id: id, ...(a ? { tool: a.tool, vendor: a.vendor, plan: a.plan, currency: a.currency, qty: a.seats, unit_price: a.unit_price ?? s.unit_price, tax_rate: a.tax_rate, tax_mode: a.tax_mode, company_id: a.company_id || s.company_id } : {}) })); };
  const sub = Number(f.qty || 0) * Number(f.unit_price || 0); const tax = calcTax(sub, Number(f.tax_rate || 0), f.tax_mode, f.currency);
  const save = async () => { try { if (inv?.id) await api.put(`/ai-tools/invoices/${inv.id}`, f); else await api.post('/ai-tools/invoices', f); toast('Đã lưu hóa đơn'); onSaved(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal wide title={inv?.id ? 'Sửa hóa đơn AI' : 'Thêm hóa đơn AI'} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.tool || !f.pay_date} onClick={save}>Lưu</button></>}>
      <div className="form-grid">
        <Field label="Tài khoản AI" hint="Chọn để tự điền gói, giá, thuế, người dùng"><select value={f.account_id || ''} onChange={(e) => pickAcc(e.target.value)}><option value="">— Chưa gán tài khoản —</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.tool} – {a.plan || ''} {a.login_email ? `(${a.login_email})` : ''}</option>)}</select></Field>
        <Field label="Công ty thanh toán"><select value={f.company_id || ''} onChange={(e) => set('company_id', e.target.value)}><option value="">—</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Công cụ" required><input list="ai-tools2" value={f.tool || ''} onChange={(e) => set('tool', e.target.value)} /><datalist id="ai-tools2">{meta.tools.map((t) => <option key={t.tool} value={t.tool} />)}</datalist></Field>
        <Field label="Nhà cung cấp"><input value={f.vendor || ''} onChange={(e) => set('vendor', e.target.value)} /></Field>
        <Field label="Gói dịch vụ"><input value={f.plan || ''} onChange={(e) => set('plan', e.target.value)} /></Field>
        <Field label="Số hóa đơn / chứng từ"><textarea rows={2} style={{ minHeight: 40 }} value={f.doc_no || ''} onChange={(e) => set('doc_no', e.target.value)} placeholder={'HĐ ...\nBL ...'} /></Field>
        <Field label="Ngày thanh toán" required><input type="date" value={f.pay_date || ''} onChange={(e) => set('pay_date', e.target.value)} /></Field>
        <Field label="Kỳ sử dụng"><div className="row" style={{ flexWrap: 'nowrap' }}><input type="date" value={f.period_from || ''} onChange={(e) => set('period_from', e.target.value)} /><input type="date" value={f.period_to || ''} onChange={(e) => set('period_to', e.target.value)} /></div></Field>
        <Field label="Tiền tệ · SL · Đơn giá"><div className="row" style={{ flexWrap: 'nowrap' }}><select style={{ maxWidth: 90 }} value={f.currency} onChange={(e) => set('currency', e.target.value)}><option>USD</option><option>VND</option><option>EUR</option></select><input type="number" min={0} value={f.qty} onChange={(e) => set('qty', e.target.value)} style={{ maxWidth: 80 }} /><input type="number" step="0.01" value={f.unit_price} onChange={(e) => set('unit_price', e.target.value)} /></div></Field>
        <Field label="Thuế suất · cách tính"><div className="row" style={{ flexWrap: 'nowrap' }}><input type="number" step="0.01" value={f.tax_rate} onChange={(e) => set('tax_rate', e.target.value)} style={{ maxWidth: 90 }} /><select value={f.tax_mode} onChange={(e) => set('tax_mode', e.target.value)}><option value="net">Cộng thêm (giá×t)</option><option value="gross">Trên giá gộp (giá/(1−t)×t)</option></select></div></Field>
        <Field label="Người dùng" hint="Chọn nhân viên hoặc gõ tên. Trống = theo người dùng của tài khoản AI"><UserOrName users={users} value={{ user_id: f.user_id, user_name: f.user_name, user_label: f.inv_user }} onChange={(v) => setF((s) => ({ ...s, ...v }))} /></Field>
        <Field label="Email tài khoản"><input value={f.account_email || ''} onChange={(e) => set('account_email', e.target.value)} /></Field>
        <Field label="Tỷ giá riêng (USD)" hint="Bỏ trống = tỷ giá chung"><input type="number" value={f.rate || ''} onChange={(e) => set('rate', e.target.value)} /></Field>
      </div>
      <div className="info" style={{ margin: 0 }}>Trước thuế {cur2(sub, f.currency)} · Thuế {cur2(tax, f.currency)} · <b>Tổng {cur2(sub + tax, f.currency)} {f.currency}</b></div>
      <Field label="Ghi chú"><input value={f.note || ''} onChange={(e) => set('note', e.target.value)} placeholder="Thẻ thanh toán, tài khoản, khuyến mại…" /></Field>
    </Modal>
  );
}

/** Xem trước hóa đơn đọc từ file / Excel trước khi lưu */
function Preview({ items: init, accounts, comps, users, onClose, onSaved }) {
  const toast = useToast();
  const [rows, setRows] = useState(init.map((x, i) => ({ ...x, _k: i, _on: !x.error })));
  const [busy, setBusy] = useState(false);
  const setR = (k, patch) => setRows(rows.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const pickAcc = (r, id) => { const a = accounts.find((x) => String(x.id) === String(id)); setR(r._k, { account_id: id, ...(a ? { company_id: a.company_id || r.company_id, tax_mode: a.tax_mode, plan: r.plan || a.plan } : {}) }); };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post('/ai-tools/invoices/batch', { items: rows.filter((x) => x._on && !x.error).map(({ _content, _k, _on, file, ...x }) => ({ ...x, file: _content ? { name: file, content: _content } : null })) });
      toast(`Đã lưu ${r.created} hóa đơn${r.duplicate ? ` · ${r.duplicate} trùng bỏ qua` : ''}${r.errors.length ? ` · lỗi: ${r.errors.join('; ')}` : ''}`, r.errors.length ? 'err' : undefined);
      onSaved();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`Kiểm tra trước khi lưu (${rows.filter((r) => r._on).length}/${rows.length})`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy || !rows.some((r) => r._on && !r.error)} onClick={save}><I n="check" />{busy ? 'Đang lưu…' : 'Lưu hóa đơn'}</button></>}>
      <div className="muted" style={{ fontSize: 13 }}>App đã đọc tự động{rows.some((r) => r.ai) ? ` bằng AI (${[...new Set(rows.map((r) => r.ai).filter(Boolean))].join(', ')})` : ''} – kiểm tra lại các ô (đặc biệt số tiền, thuế, tài khoản). Dòng nền cam là đọc chưa chắc. File gốc được lưu kèm để xem / in sau.</div>
      {rows.some((r) => r.ai_error) && <div className="error" style={{ margin: 0 }}>AI chưa đọc được: {[...new Set(rows.map((r) => r.ai_error).filter(Boolean))].join(' · ')} – đã dùng cách đọc chữ thông thường.</div>}
      <div className="table-wrap ai-prev"><table>
        <thead><tr><th /><th>File / công cụ</th><th>Gói · số chứng từ</th><th>Ngày TT</th><th>Tiền</th><th>Thuế</th><th>Tài khoản AI · công ty</th><th>Người dùng</th></tr></thead>
        <tbody>{rows.map((r) => (r.error ? (
          <tr key={r._k}><td /><td colSpan={7}><b>{r.file}</b> – <span className="overdue">{r.error}</span></td></tr>
        ) : (
          <tr key={r._k} className={r.confidence === 'low' ? 'ai-low' : ''}>
            <td><input type="checkbox" checked={r._on} onChange={(e) => setR(r._k, { _on: e.target.checked })} /></td>
            <td>{r.file && <small className="muted">{r.file}{r.ai ? ' · AI' : ''}<br /></small>}<input value={r.tool || ''} onChange={(e) => setR(r._k, { tool: e.target.value })} placeholder="Công cụ" /></td>
            <td><input value={r.plan || ''} onChange={(e) => setR(r._k, { plan: e.target.value })} placeholder="Gói" /><textarea rows={2} value={r.doc_no || ''} onChange={(e) => setR(r._k, { doc_no: e.target.value })} placeholder="Số HĐ / BL" /></td>
            <td><input type="date" value={r.pay_date || ''} onChange={(e) => setR(r._k, { pay_date: e.target.value })} /></td>
            <td className="ai-money"><select value={r.currency} onChange={(e) => setR(r._k, { currency: e.target.value })}><option>USD</option><option>VND</option></select>
              <span><input type="number" value={r.qty} onChange={(e) => setR(r._k, { qty: e.target.value })} title="Số lượng" />×<input type="number" step="0.01" value={r.unit_price} onChange={(e) => setR(r._k, { unit_price: e.target.value })} title="Đơn giá" /></span></td>
            <td className="ai-money"><input type="number" step="0.01" value={r.tax_rate} onChange={(e) => setR(r._k, { tax_rate: e.target.value })} /><select value={r.tax_mode} onChange={(e) => setR(r._k, { tax_mode: e.target.value })}><option value="net">cộng thêm</option><option value="gross">giá gộp</option></select>
              <small>= {cur2(Number(r.qty) * Number(r.unit_price) + calcTax(Number(r.qty) * Number(r.unit_price), Number(r.tax_rate), r.tax_mode, r.currency), r.currency)} {r.currency}</small></td>
            <td><select value={r.account_id || ''} onChange={(e) => pickAcc(r, e.target.value)}><option value="">— Chưa gán —</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.tool} – {a.plan || ''} {a.login_email || ''}</option>)}</select>
              <select value={r.company_id || ''} onChange={(e) => setR(r._k, { company_id: e.target.value })}><option value="">— Công ty của tôi —</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              {r.account_email && <small className="muted">{r.account_email}</small>}</td>
            <td style={{ minWidth: 170 }}><UserOrName users={users} value={{ user_id: r.user_id, user_name: r.user_name }} onChange={(v) => setR(r._k, v)} placeholder="Chọn / gõ tên" /></td>
          </tr>
        )))}</tbody>
      </table></div>
    </Modal>
  );
}

function ExportModal({ f0, comps, rate0, ids, onClose }) {
  const toast = useToast();
  const [f, setF] = useState({ from: f0.from, to: f0.to, company_id: f0.company_id || (comps[0]?.id ?? ''), rate: rate0, place: 'Hà Nội', date: todayStr(), label: '' });
  const go = async () => {
    const q = ids?.length ? { ids: ids.join(','), co: f.company_id, rate: f.rate, place: f.place, date: f.date, label: f.label } : f;
    try { await download('/ai-tools/export' + qs(q), `Bang_ke_cong_cu_AI_${ids?.length ? `${ids.length}_hoa_don` : `${f.from || ''}_${f.to || ''}`}.xlsx`); onClose(); } catch (e) { toast('Không có hóa đơn trong kỳ / công ty đã chọn', 'err'); }
  };
  return (
    <Modal title="Xuất bảng kê thanh toán (Excel theo mẫu)" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" onClick={go}><I n="download" />Xuất Excel</button></>}>
      {ids?.length ? <div className="info" style={{ margin: 0 }}>Chỉ xuất <b>{ids.length} hóa đơn đã tích chọn</b>. Bỏ tích hết để xuất theo kỳ.</div>
        : <Chips value="" onPick={(k) => { const [from, to] = periodOf(k); setF({ ...f, from, to }); }} items={QUICK.slice(0, 4)} />}
      <div className="form-grid">
        {!ids?.length && <><Field label="Từ ngày"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="Đến ngày"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field></>}
        <Field label={ids?.length ? 'Công ty lập bảng kê' : 'Công ty thanh toán'}><select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Tỷ giá USD/VNĐ"><input type="number" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
        <Field label="Nơi lập"><input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></Field>
        <Field label="Ngày lập"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      </div>
      <Field label="Tên kỳ (tùy chọn)" hint='Bỏ trống: tự ghi "Tháng 11/2026" hoặc "Từ … đến …"'><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="VD: Tuần 47/2026" /></Field>
    </Modal>
  );
}

function Invoices({ meta, f, setF, comps }) {
  const toast = useToast();
  const accs = useFetch(() => api.get('/ai-tools/accounts'), []);
  const users = useFetch(() => api.get('/users/directory'), []);
  const [sel, setSel] = useState(new Set());
  const [edU, setEdU] = useState(null); // { id, v }
  const attachRef = useRef(null); const attachFor = useRef(null);
  const q = { from: f.from, to: f.to, company_id: f.company_id, tool: f.tool, q: f.q };
  const { data, loading, reload } = useFetch(() => api.get('/ai-tools/invoices' + qs(q)), [JSON.stringify(q)]);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState('');
  const fileRef = useRef(null); const xlsRef = useRef(null);
  const P = meta.perms;
  const items = data?.items || [];
  const tools = [...new Set(items.map((x) => x.tool))];
  const parse = async (files) => {
    setBusy('Đang đọc hóa đơn…');
    try {
      const payload = await Promise.all([...files].map(async (x) => ({ name: x.name, content: await fileToBase64(x) })));
      const items = await api.post('/ai-tools/invoices/parse', { files: payload });
      setModal({ t: 'prev', items: items.map((it, i) => ({ ...it, _content: payload.find((p) => p.name === it.file)?.content || payload[i]?.content })) });
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const xls = async (file) => { setBusy('Đang đọc Excel…'); try { setModal({ t: 'prev', items: await api.post('/ai-tools/invoices/import-excel', { content: await fileToBase64(file) }) }); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); } };
  const gmail = async (since) => {
    setBusy('Đang lấy hóa đơn từ email…');
    try { const r = await api.post('/ai-tools/gmail-sync', { since }); toast(`Email ${r.mailbox}: ${r.created.length} hóa đơn mới · ${r.duplicate} đã có · ${r.skipped.length} email không đọc được`); setModal(null); reload(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const del = async (x) => { if (!confirm(`Xóa hóa đơn ${x.tool} ${fmtDate(x.pay_date)}?`)) return; try { await api.del(`/ai-tools/invoices/${x.id}`); reload(); } catch (e) { toast(e.message, 'err'); } };
  const attach = async (file) => { const x = attachFor.current; if (!x) return; setBusy('Đang đính kèm…'); try { await api.put(`/ai-tools/invoices/${x.id}/file`, { name: file.name, content: await fileToBase64(file) }); toast('Đã đính kèm hóa đơn'); reload(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(''); } };
  const saveUser = async () => { const e = edU; setEdU(null); if (!e?.v) return; try { await api.put(`/ai-tools/invoices/${e.id}/user`, e.v); reload(); } catch (er) { toast(er.message, 'err'); } };
  const shown = new Set(items.map((x) => x.id));
  const picked = [...sel].filter((id) => shown.has(id));
  const allOn = items.length > 0 && picked.length === items.length;
  const tog = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const total = items.reduce((s, x) => s + x.vnd, 0);
  const selTotal = items.filter((x) => sel.has(x.id)).reduce((s, x) => s + x.vnd, 0);
  return (
    <div className="card">
      <PeriodBar f={f} setF={setF} comps={comps} extra={<>
        {tools.length > 1 && <select style={{ maxWidth: 160 }} value={f.tool || ''} onChange={(e) => setF({ ...f, tool: e.target.value })}><option value="">Mọi công cụ</option>{tools.map((t) => <option key={t}>{t}</option>)}</select>}
        <input style={{ maxWidth: 220 }} placeholder="Tìm gói, số HĐ, email…" value={f.q || ''} onChange={(e) => setF({ ...f, q: e.target.value })} /></>} />
      <div className="row" style={{ marginBottom: 10 }}>
        {P.create && <>
          <button className="btn" onClick={() => fileRef.current?.click()}><I n="upload" />Tải hóa đơn lên (PDF / ảnh)</button>
          <input ref={fileRef} type="file" hidden multiple accept=".pdf,image/*,.eml,.html" onChange={(e) => { if (e.target.files.length) parse(e.target.files); e.target.value = ''; }} />
          <button className="btn btn-ghost" onClick={() => setModal({ t: 'gmail' })}><I n="mail" />Lấy từ email</button>
          <button className="btn btn-ghost" onClick={() => xlsRef.current?.click()}><I n="upload" />Nhập Excel theo mẫu</button>
          <input ref={xlsRef} type="file" hidden accept=".xlsx" onChange={(e) => { if (e.target.files[0]) xls(e.target.files[0]); e.target.value = ''; }} />
          <button className="btn btn-ghost" onClick={() => setModal({ t: 'form', inv: {} })}><I n="plus" />Nhập tay</button></>}
        {P.export && <button className="btn btn-green right" onClick={() => setModal({ t: 'export' })}><I n="download" />{picked.length ? `Xuất bảng kê (${picked.length} đã chọn)` : 'Xuất bảng kê thanh toán'}</button>}
        <input ref={attachRef} type="file" hidden accept=".pdf,image/*,.eml,.html" onChange={(e) => { if (e.target.files[0]) attach(e.target.files[0]); e.target.value = ''; }} />
      </div>
      {busy && <div className="info">{busy}</div>}
      {loading ? <Loading /> : !items.length ? <Empty>Chưa có hóa đơn AI trong kỳ</Empty> : (
        <>
          <div className="row muted" style={{ fontSize: 13, marginBottom: 8, gap: 16 }}><span>{items.length} hóa đơn</span><span>Tổng <b style={{ color: 'var(--text)' }}>{money(total)} đ</b></span><span>Tỷ giá chung {money(data.rate)}</span>
            {picked.length > 0 && <span className="ai-sel">Đã chọn <b>{picked.length}</b> · {money(selTotal)} đ <button className="link" onClick={() => setSel(new Set())}>bỏ chọn</button></span>}</div>
          <div className="table-wrap"><table>
            <thead><tr><th className="ai-ck"><input type="checkbox" title="Chọn tất cả" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(items.map((x) => x.id)))} /></th><th>Ngày TT</th><th>Công cụ · gói</th><th>Số chứng từ</th><th>Người dùng</th><th>Công ty TT</th><th className="num">SL × đơn giá</th><th className="num">Thuế</th><th className="num">Tổng (nguyên tệ)</th><th className="num">Thành tiền (VNĐ)</th><th>Hóa đơn</th><th /></tr></thead>
            <tbody>{items.map((x) => (
              <tr key={x.id} className={sel.has(x.id) ? 'row-sel' : ''}>
                <td className="ai-ck"><input type="checkbox" checked={sel.has(x.id)} onChange={() => tog(x.id)} /></td>
                <td className="nowrap">{fmtDate(x.pay_date)}{x.period_to && <><br /><small className="muted">đến {fmtDate(x.period_to)}</small></>}</td>
                <td><b>{x.tool}</b><br /><small className="muted">{x.plan}</small></td>
                <td><small className="pre">{x.doc_no}</small></td>
                <td className="ai-user">{edU?.id === x.id
                  ? <UserOrName users={users.data} autoFocus value={{ user_id: x.user_id, user_name: x.user_name, user_label: x.inv_user }} onChange={(v) => setEdU({ id: x.id, v })}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveUser(); if (e.key === 'Escape') setEdU(null); }} onBlur={saveUser} />
                  : <small className={P.edit ? 'ai-user-edit' : ''} title={P.edit ? 'Bấm để chọn / gõ tên người dùng' : undefined} onClick={() => P.edit && setEdU({ id: x.id, v: null })}>
                    {x.inv_user ? <b>{x.inv_user}</b> : x.users || (x.account_id ? <span className="muted">chưa gán người</span> : <span className="overdue">chưa gán tài khoản</span>)}
                    {P.edit && <I n="pen" size={12} />}</small>}</td>
                <td><small>{x.company_name}</small></td>
                <td className="num nowrap">{Number(x.qty)} × {cur2(x.unit_price, x.currency)}</td>
                <td className="num nowrap"><small>{pct(x.tax_rate)}{x.tax_mode === 'gross' ? ' gộp' : ''}</small><br />{cur2(x.tax, x.currency)}</td>
                <td className="num nowrap">{cur2(x.total, x.currency)} {x.currency}</td>
                <td className="num nowrap"><b>{money(x.vnd)}</b></td>
                <td className="nowrap">{x.has_file
                  ? <button className="ai-file-btn" title={`Xem / in ${x.file_name || 'hóa đơn'}`} onClick={() => setModal({ t: 'file', inv: x })}><I n="file" size={14} />{(x.file_name || '').split('.').pop().toUpperCase().slice(0, 4) || 'Xem'}</button>
                  : P.edit ? <button className="link" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }} onClick={() => { attachFor.current = x; attachRef.current?.click(); }}>+ Đính kèm</button> : <small className="muted">—</small>}</td>
                <td className="nowrap">{P.edit && <button className="icon-btn" title="Sửa" onClick={() => setModal({ t: 'form', inv: x })}><I n="pen" size={15} /></button>}
                  {P.delete && <button className="icon-btn" title="Xóa" onClick={() => del(x)}><I n="trash" size={15} /></button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
      {modal?.t === 'file' && <FileViewer inv={modal.inv} canEdit={P.edit} onClose={() => setModal(null)} onChanged={() => { setModal(null); reload(); }} />}
      {modal?.t === 'form' && <InvForm inv={modal.inv} meta={meta} accounts={accs.data || []} comps={comps} users={users.data} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal?.t === 'prev' && <Preview items={modal.items} accounts={accs.data || []} comps={comps} users={users.data} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal?.t === 'export' && <ExportModal f0={f} comps={comps} rate0={data?.rate || meta.rate} ids={picked} onClose={() => setModal(null)} />}
      {modal?.t === 'gmail' && <GmailModal busy={!!busy} onClose={() => setModal(null)} onRun={gmail} />}
    </div>
  );
}
function GmailModal({ busy, onClose, onRun }) {
  const [since, setSince] = useState(ymd(new Date(Date.now() - 31 * 864e5)));
  return (
    <Modal title="Lấy hóa đơn AI từ email" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={busy} onClick={() => onRun(since)}><I n="mail" />{busy ? 'Đang lấy…' : 'Lấy hóa đơn'}</button></>}>
      <div className="muted" style={{ fontSize: 13 }}>Tìm email hóa đơn / biên lai từ Anthropic (Claude), OpenAI (ChatGPT), Google Play (Gemini), DeepSeek, Cursor, Perplexity… trong email đã kết nối của bạn, đọc file PDF đính kèm và tự khớp tài khoản. Email đã lấy sẽ không lấy lại.</div>
      <Field label="Lấy từ ngày"><input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></Field>
    </Modal>
  );
}

/* ---------- báo cáo ---------- */
function Report({ f, setF, comps }) {
  const q = { from: f.from, to: f.to, company_id: f.company_id };
  const { data: d, loading } = useFetch(() => api.get('/ai-tools/report' + qs(q)), [JSON.stringify(q)]);
  const [by, setBy] = useState('user');
  if (loading) return <Loading />;
  const users = new Set(d.items.filter((x) => x.user_id || !/^\(/.test(x.user)).map((x) => x.user)).size;
  const tip = (v) => [`${money(v)} đ`, 'Chi phí'];
  return (
    <>
      <div className="card" style={{ marginBottom: 14 }}><PeriodBar f={f} setF={setF} comps={comps} /></div>
      <div className="grid grid-4">
        <div className="stat"><div className="stat-label">Tổng chi phí AI</div><div className="stat-value">{money(d.total)}</div><div className="stat-sub">đồng · tỷ giá {money(d.rate)}</div></div>
        <div className="stat"><div className="stat-label">Số hóa đơn</div><div className="stat-value">{d.invoices}</div></div>
        <div className="stat"><div className="stat-label">Người dùng</div><div className="stat-value">{users}</div><div className="stat-sub">{users ? `bình quân ${money(Math.round(d.total / users))} đ/người` : ''}</div></div>
        <div className="stat"><div className="stat-label">Công cụ AI</div><div className="stat-value">{d.by_tool.length}</div><div className="stat-sub">{d.by_tool.slice(0, 3).map((x) => x.label).join(', ')}</div></div>
      </div>
      <div className="grid grid-2 mt">
        <ZoomCard title="Chi phí theo công cụ AI" render={(h) => (
          <PieChart><Pie data={d.by_tool} dataKey="vnd" nameKey="label" innerRadius={h * 0.2} outerRadius={h * 0.36} paddingAngle={2} label={({ label, vnd }) => `${label}: ${Math.round(vnd / 1000).toLocaleString('vi-VN')}k`}>
            {d.by_tool.map((x, i) => <Cell key={x.label} fill={PAL[i % PAL.length]} />)}</Pie><Tooltip formatter={tip} /></PieChart>)} />
        <ZoomCard title="Chi phí theo công ty người dùng" height={Math.max(260, d.by_company.length * 34 + 40)} render={() => (
          <BarChart data={d.by_company} layout="vertical" margin={{ left: 10 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" tickFormatter={(v) => `${Math.round(v / 1e6 * 10) / 10}tr`} />
            <YAxis type="category" dataKey="label" width={210} fontSize={12} /><Tooltip formatter={tip} /><Bar dataKey="vnd" fill="var(--primary)" radius={[0, 4, 4, 0]} /></BarChart>)} />
      </div>
      <div className="grid grid-2 mt">
        <ZoomCard title="Chi phí theo tháng" render={() => (
          <BarChart data={d.by_month.map((x) => ({ ...x, name: `T${Number(x.label.slice(5))}/${x.label.slice(2, 4)}` }))}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" /><YAxis tickFormatter={(v) => `${Math.round(v / 1e6 * 10) / 10}tr`} />
            <Tooltip formatter={tip} /><Bar dataKey="vnd" fill="#d4382c" radius={[4, 4, 0, 0]} /></BarChart>)} />
        <div className="card" style={{ margin: 0 }}>
          <div className="card-head"><h2>Chi tiết</h2><Chips value={by} onPick={setBy} items={[['user', 'Theo người dùng'], ['tool', 'Theo công cụ'], ['company', 'Theo công ty'], ['pay_company', 'Công ty thanh toán']]} /></div>
          <div className="table-wrap" style={{ maxHeight: 340 }}><table>
            <thead><tr><th>{{ user: 'Người dùng', tool: 'Công cụ', company: 'Công ty người dùng', pay_company: 'Công ty thanh toán' }[by]}</th><th className="num">Lượt</th><th className="num">Chi phí (đ)</th><th className="num">Tỷ trọng</th></tr></thead>
            <tbody>{d[`by_${by}`].map((x) => <tr key={x.label}><td>{x.label}</td><td className="num">{x.n}</td><td className="num"><b>{money(x.vnd)}</b></td><td className="num">{d.total ? `${Math.round((x.vnd / d.total) * 1000) / 10}%` : ''}</td></tr>)}</tbody>
          </table></div>
        </div>
      </div>
    </>
  );
}

export default function AiTools() {
  const [sp, setSp] = useSearchParams();
  const meta = useFetch(() => api.get('/ai-tools/meta'), []);
  const comps = useFetch(() => api.get('/companies'), []);
  const [f, setF] = useState(() => { const [from, to] = periodOf('tm'); return { rq: 'tm', from, to, company_id: '', tool: '', q: '' }; });
  const tab = sp.get('tab') || 'report';
  const tabs = useMemo(() => [['report', 'Báo cáo chi phí'], ['invoices', 'Hóa đơn & bảng kê'], ['accounts', 'Tài khoản & người dùng']], []);
  if (meta.loading) return <Loading />;
  if (meta.error) return <div className="error">{meta.error}</div>;
  return (
    <>
      <div className="page-head"><div><h1>Theo dõi tài khoản AI</h1><div className="sub">Ai dùng gói AI nào, chi phí bao nhiêu, công ty nào – nhập hóa đơn và xuất bảng kê thanh toán theo tuần / tháng.</div></div><div className="row"><PayAllSelect /></div></div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k })}>{l}</button>)}</div>
      {tab === 'report' && <Report f={f} setF={setF} comps={comps.data || []} />}
      {tab === 'invoices' && <Invoices meta={meta.data} f={f} setF={setF} comps={comps.data || []} />}
      {tab === 'accounts' && <Accounts meta={meta.data} />}
    </>
  );
}
