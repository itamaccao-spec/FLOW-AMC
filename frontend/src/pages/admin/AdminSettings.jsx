import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Field, Loading, useToast, Badge } from '../../components/ui';
import I from '../../components/Icon';
import { useAuth } from '../../auth';

const DAYS = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

export default function AdminSettings() {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.get('/settings').then(setF); }, []);
  if (!f) return <Loading />;
  const save = async () => {
    setErr('');
    try { setF(await api.put('/settings', f)); toast('Đã lưu cấu hình'); } catch (e) { setErr(e.message); }
  };
  return (
    <>
      <div className="page-head"><div><h1>Cấu hình</h1><div className="sub">Hạn nộp báo cáo – báo cáo nộp sau hạn sẽ bị đánh dấu "Muộn"</div></div>
        <Link className="btn" to="/admin/security"><I n="shield" />Kiểm tra bảo mật & lỗi hệ thống</Link></div>
      <div className="card" style={{ maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {err && <div className="error">{err}</div>}
        <Field label="Hạn nộp báo cáo ngày" hint="Giờ trong ngày của kỳ báo cáo">
          <input type="time" value={f.daily_deadline} onChange={(e) => setF({ ...f, daily_deadline: e.target.value })} />
        </Field>
        <Field label="Hạn nộp báo cáo tuần" hint="Ngày trong tuần (23:59)">
          <select value={f.weekly_deadline_day} onChange={(e) => setF({ ...f, weekly_deadline_day: e.target.value })}>
            {DAYS.map((d, i) => <option key={i} value={i + 1}>{d}</option>)}
          </select>
        </Field>
        <Field label="Hạn nộp báo cáo tháng" hint="Số ngày sau khi kết thúc tháng (23:59)">
          <input type="number" min={1} max={28} value={f.monthly_deadline_day} onChange={(e) => setF({ ...f, monthly_deadline_day: e.target.value })} />
        </Field>
        <Field label="Số ngày được nợ mặc định (công nợ)" hint="Dùng tính hạn thanh toán khi nhập hóa đơn nếu NCC chưa đặt số ngày riêng">
          <input type="number" min={0} max={365} value={f.payable_due_days ?? 30} onChange={(e) => setF({ ...f, payable_due_days: e.target.value })} />
        </Field>
        <h3 style={{ margin: '8px 0 0' }}>Workload & nhắc việc tự động</h3>
        <Field label="Ngưỡng quá tải (số việc đang mở / người)">
          <input type="number" min={1} max={200} value={f.workload_max_tasks ?? 10} onChange={(e) => setF({ ...f, workload_max_tasks: e.target.value })} />
        </Field>
        <label className="row"><input type="checkbox" checked={String(f.reminders_enabled ?? '1') !== '0'} onChange={(e) => setF({ ...f, reminders_enabled: e.target.checked ? 1 : 0 })} />
          Tự động nhắc: việc đến hạn ngày mai, việc quá hạn (mỗi ngày 1 lần), nhân viên chưa nộp báo cáo ngày, báo trưởng phòng danh sách chưa nộp</label>
        <Field label="Nhắc nộp báo cáo ngày trước hạn (phút)">
          <input type="number" min={0} max={600} value={f.report_remind_before_min ?? 60} onChange={(e) => setF({ ...f, report_remind_before_min: e.target.value })} />
        </Field>
        <div><button className="btn" onClick={save}>Lưu cấu hình</button></div>
      </div>
      <FeaturesCard />
      <AiKeysCard />
    </>
  );
}

/** Bật / tắt ứng dụng & tính năng con trên toàn hệ thống */
function FeaturesCard() {
  const toast = useToast();
  const { refresh } = useAuth();
  const [d, setD] = useState(null);
  const [off, setOff] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => api.get('/features').then((r) => { setD(r); setOff(r.off); });
  useEffect(() => {
    load();
    if (window.location.hash === '#features') setTimeout(() => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' }), 300);
  }, []);
  if (!d) return null;
  const apps = d.items.filter((x) => !x.parent);
  const kids = (c) => d.items.filter((x) => x.parent === c);
  const dirty = [...off].sort().join() !== [...d.off].sort().join();
  const flip = (c) => setOff((o) => (o.includes(c) ? o.filter((x) => x !== c) : [...o, c]));
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await api.put('/features', { off }); setD(r); setOff(r.off); await refresh(); toast('Đã lưu – menu đã cập nhật'); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const Sw = ({ f, disabled }) => {
    const on = !off.includes(f.code);
    return (
      <label className={`feat-row ${f.parent ? 'feat-kid' : ''} ${disabled ? 'feat-dis' : ''}`}>
        <span className={`feat-sw ${on && !disabled ? 'on' : ''}`}><input type="checkbox" checked={on} disabled={disabled} onChange={() => flip(f.code)} /><i /></span>
        <span style={{ flex: 1 }}><b>{f.name}</b>{f.desc && <small className="muted"> – {f.desc}</small>}</span>
        {!disabled && <Badge color={on ? 'green' : 'gray'}>{on ? 'Đang bật' : 'Đang tắt'}</Badge>}
      </label>
    );
  };
  return (
    <div className="card" id="features" style={{ maxWidth: 760, marginTop: 16 }}>
      <h3 style={{ marginTop: 0 }}><I n="settings" /> Ứng dụng & tính năng</h3>
      <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
        Tắt = ẩn khỏi menu với mọi người (kể cả quản trị) và chặn truy cập; dữ liệu giữ nguyên, bật lại dùng như cũ. Tắt ứng dụng thì các tính năng con cũng tắt theo.
        Quyền ai được dùng ứng dụng vẫn chỉnh ở <Link to="/account">Tài khoản & phân quyền</Link>.
      </div>
      {err && <div className="error">{err}</div>}
      {apps.map((a) => (
        <div key={a.code} className="feat-app">
          <Sw f={a} />
          {kids(a.code).map((k) => <Sw key={k.code} f={k} disabled={off.includes(a.code)} />)}
        </div>
      ))}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" disabled={!dirty || busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
        {dirty && <button className="btn btn-ghost" onClick={() => setOff(d.off)}>Hoàn tác</button>}
      </div>
    </div>
  );
}

const hm = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const dmy = (iso) => new Date(iso).toLocaleDateString('vi-VN');

/** Lượt dùng từng model của 1 khóa (Gemini có nhiều model, mỗi model hạn mức riêng) */
function ModelRows({ k, onChanged }) {
  const toast = useToast();
  const [ed, setEd] = useState(null);
  const saveLim = async (m, v) => { try { await api.put('/ai/limit', { key_id: k.id, model: m, limit_day: v || null }); setEd(null); onChanged(); } catch (e) { toast(e.message, 'err'); } };
  return k.models.map((m) => {
    const pct = m.limit_day ? (m.remaining === 0 ? 100 : Math.min(100, Math.round((m.used / m.limit_day) * 100))) : 0;
    const tone = m.blocked_until || pct >= 90 ? 'r' : pct >= 70 ? 'a' : 'g';
    return (
      <div key={m.model} className="ai-use-row">
        <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
          <span><b>{m.model}</b>{m.model === k.current && <span className="badge badge-blue" style={{ marginLeft: 6 }}>mặc định</span>}</span>
          <span className="nowrap">{m.limit_day ? <><b>{m.used}</b> / {m.limit_day} lượt · <b style={{ color: tone === 'r' ? 'var(--red)' : 'var(--green)' }}>còn {m.remaining}</b></> : <><b>{m.used}</b> lượt thành công</>}</span>
        </div>
        {m.limit_day && <div className={`progress pg-${tone}`}><div className="progress-bar" style={{ width: `${pct}%` }} /></div>}
        <small className="muted">
          {m.blocked_until ? <span className="overdue">Đang hết lượt – mở lại lúc {hm(m.blocked_until)} {dmy(m.blocked_until)}. </span> : ''}
          Phút vừa qua {m.last_min}{m.limit_min ? ` / ${m.limit_min}` : ''} lượt{m.limited_today ? ` · bị từ chối ${m.limited_today} lần hôm nay` : ''}{m.tokens_today ? ` · ${m.tokens_today.toLocaleString('vi-VN')} token` : ''}
          {' · '}hạn mức {m.limit_day ? (m.limit_day_source === 'manual' ? 'anh tự nhập' : 'hãng báo') : 'chưa biết'} ·{' '}
          {ed?.model === m.model
            ? <span className="row" style={{ display: 'inline-flex', gap: 4 }}><input type="number" min={1} style={{ width: 90, padding: '2px 6px' }} value={ed.v} onChange={(e) => setEd({ ...ed, v: e.target.value })} /><button className="link" onClick={() => saveLim(m.model, ed.v)}>Lưu</button><button className="link" onClick={() => setEd(null)}>Hủy</button></span>
            : <button className="link" onClick={() => setEd({ model: m.model, v: m.limit_day || '' })}>{m.limit_day ? 'sửa' : 'nhập hạn mức'}</button>}
        </small>
      </div>
    );
  });
}

/** Form thêm / sửa khóa API */
function KeyForm({ init, providers, onDone, onCancel }) {
  const toast = useToast();
  const edit = !!init?.id;
  const [f, setF] = useState(init?.id ? { ...init, api_key: '', limit_day: init.limit_day || '', base_url: init.base_url || '', model: init.model || '' }
    : { provider: 'gemini', name: '', api_key: '', model: '', base_url: '', vision: true, enabled: true, limit_day: '' });
  const [busy, setBusy] = useState(false);
  const P = providers[f.provider] || {};
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const pick = (pv) => setF((x) => ({ ...x, provider: pv, vision: providers[pv]?.vision ?? true }));
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name || P.label, model: f.model, base_url: f.base_url, vision: f.vision, enabled: f.enabled, limit_day: f.limit_day || null, ...(f.api_key ? { api_key: f.api_key } : {}) };
      if (edit) await api.put(`/ai/keys/${init.id}`, body); else await api.post('/ai/keys', { ...body, provider: f.provider });
      toast(edit ? 'Đã lưu khóa' : 'Đã thêm khóa'); onDone();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="ai-key-form">
      <b>{edit ? `Sửa khóa: ${init.name}` : 'Thêm khóa API'}</b>
      <div className="grid2">
        <Field label="Hãng AI">
          <select value={f.provider} disabled={edit} onChange={(e) => pick(e.target.value)}>
            {Object.entries(providers).map(([k, v]) => <option key={k} value={k}>{v.label}{v.free ? ' – có gói miễn phí' : ''}</option>)}
          </select>
        </Field>
        <Field label="Tên gợi nhớ"><input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder={`VD ${P.label} – tài khoản IT`} /></Field>
      </div>
      <Field label={edit ? 'Khóa API mới (bỏ trống nếu giữ nguyên)' : 'Khóa API'} hint={P.key_url ? <>Lấy khóa tại <a href={P.key_url} target="_blank" rel="noreferrer">{P.key_url.replace(/^https:\/\//, '')}</a></> : undefined}>
        <input type="password" autoComplete="off" value={f.api_key} onChange={(e) => set('api_key', e.target.value)} placeholder={edit ? init.key_masked : P.placeholder} />
      </Field>
      <div className="grid2">
        <Field label={f.provider === 'custom' ? 'Model' : 'Model (tùy chọn)'} hint={f.provider === 'gemini' ? 'Trống = app tự chọn model miễn phí còn lượt' : P.model ? `Trống = ${P.model}` : 'VD qwen/qwen2.5-vl-72b-instruct'}>
          <input value={f.model} onChange={(e) => set('model', e.target.value)} placeholder={f.provider === 'gemini' ? 'tự động' : P.model || 'tên model'} />
        </Field>
        <Field label="Hạn mức tự đặt / ngày" hint="App tự dừng khóa này khi đạt, chuyển khóa kế tiếp. Trống = không giới hạn">
          <input type="number" min={1} value={f.limit_day} onChange={(e) => set('limit_day', e.target.value)} placeholder="không giới hạn" />
        </Field>
      </div>
      <Field label={f.provider === 'custom' ? 'Địa chỉ API (tương thích OpenAI)' : 'Địa chỉ API (tùy chọn)'} hint={f.provider === 'custom' ? 'VD https://openrouter.ai/api/v1 · https://api.groq.com/openai/v1' : `Trống = ${P.base}`}>
        <input value={f.base_url} onChange={(e) => set('base_url', e.target.value)} placeholder={P.base || 'https://…/v1'} />
      </Field>
      <div className="row" style={{ gap: 16 }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.vision} onChange={(e) => set('vision', e.target.checked)} /> Đọc được ảnh (dùng cho chụp tem)</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Đang bật</label>
      </div>
      {f.provider === 'deepseek' && <small className="muted">DeepSeek hiện chỉ đọc chữ, không đọc ảnh – khi chụp tem app sẽ bỏ qua khóa này.</small>}
      <div className="row">
        <button className="btn" disabled={busy || (!edit && !f.api_key)} onClick={save}>{busy ? 'Đang lưu…' : edit ? 'Lưu' : 'Thêm khóa'}</button>
        <button className="btn btn-ghost" onClick={onCancel}>Hủy</button>
      </div>
    </div>
  );
}

/** Kết nối AI nhiều hãng – dùng theo thứ tự ưu tiên (nhận diện ảnh thiết bị khi chụp ảnh ở Tài sản) */
function AiKeysCard() {
  const toast = useToast();
  const [u, setU] = useState(null);
  const [form, setForm] = useState(null); // null | {} (thêm) | key (sửa)
  const [busy, setBusy] = useState('');
  const [test, setTest] = useState(null);
  const [open, setOpen] = useState({});
  const load = () => api.get('/ai/usage').then(setU).catch(() => setU({ error: true }));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  if (!u || u.error) return null;
  const keys = u.keys;
  const run = async (what, fn) => { setBusy(what); try { await fn(); } catch (e) { toast(e.message, 'err'); setTest({ ok: false, msg: e.message }); } finally { setBusy(''); } };
  const check = (k) => run(`t${k?.id || ''}`, async () => {
    const r = await api.post('/ai/test', k ? { key_id: k.id } : {});
    setTest({ ok: true, msg: `${r.key_name}: kết nối được – model ${r.model} trả lời "${r.reply}" sau ${(r.ms / 1000).toFixed(1)} giây` }); load();
  });
  const move = (i, d) => run('mv', async () => { const ids = keys.map((k) => k.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; await api.post('/ai/keys/order', { ids }); load(); });
  const toggle = (k) => run('tg', async () => { await api.put(`/ai/keys/${k.id}`, { enabled: !k.enabled }); load(); });
  const del = (k) => run('rm', async () => { if (!confirm(`Xóa khóa "${k.name}"? Nhật ký lượt dùng vẫn giữ lại.`)) return; await api.del(`/ai/keys/${k.id}`); setTest(null); load(); });
  const on = keys.filter((k) => k.enabled);
  return (
    <div className="card mt" style={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row"><h3 style={{ margin: 0 }}>Kết nối AI</h3>{on.length ? <Badge color="green">{on.length} khóa đang bật</Badge> : <Badge color="gray">Chưa kết nối</Badge>}</div>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.55 }}>Dùng để <b>nhận diện đồ vật khi chụp ảnh</b> ở Tài sản → Ghi cho mượn. Có thể thêm nhiều khóa của nhiều hãng (Gemini, ChatGPT, Claude, DeepSeek, hoặc hãng khác tương thích OpenAI).
        App dùng <b>khóa trên cùng trước</b>; khóa hết lượt, lỗi hoặc đạt hạn mức tự đặt thì <b>tự chuyển khóa kế tiếp</b>. Ảnh được gửi tới hãng AI để nhận diện. Gemini có gói miễn phí; các hãng khác tính tiền theo lượt dùng.</div>
      {!keys.length && <div className="info" style={{ margin: 0 }}>Chưa có khóa nào. Bấm <b>+ Thêm khóa API</b>. Gợi ý: Gemini miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>.</div>}
      {keys.map((k, i) => {
        const pct = k.limit_day ? Math.min(100, Math.round((k.used / k.limit_day) * 100)) : 0;
        const blocked = k.models.length && k.models.every((m) => m.blocked_until) ? k.models.map((m) => m.blocked_until).sort()[0] : null;
        const many = k.models.length > 1;
        return (
          <div key={k.id} className={`ai-key${k.enabled ? '' : ' off'}`}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="ai-key-no">{i + 1}</span><b>{k.name}</b>
                <span className="badge badge-gray">{k.provider_label}</span>
                {!k.vision && <span className="badge badge-amber">không đọc ảnh</span>}
                {!k.enabled && <span className="badge badge-gray">đang tắt</span>}
                {k.enabled && (blocked || k.exhausted) && <span className="badge badge-red">hết lượt</span>}
              </span>
              <span className="row" style={{ gap: 2 }}>
                <button className="btn btn-ghost btn-sm" title="Ưu tiên lên" disabled={!!busy || i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className="btn btn-ghost btn-sm" title="Ưu tiên xuống" disabled={!!busy || i === keys.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => check(k)}>{busy === `t${k.id}` ? 'Đang thử…' : 'Thử'}</button>
                <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => toggle(k)}>{k.enabled ? 'Tắt' : 'Bật'}</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setForm(k)}>Sửa</button>
                <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => del(k)}>Xóa</button>
              </span>
            </div>
            <small className="muted">Khóa {k.key_masked} · model {k.model || (k.provider === 'gemini' ? 'tự động' : k.current)}{k.base_url ? ` · ${k.base_url}` : ''}</small>
            <div className="row" style={{ justifyContent: 'space-between', gap: 6, fontSize: 13 }}>
              <span>Hôm nay: <b>{k.used}</b>{k.limit_day ? <> / {k.limit_day} lượt · <b style={{ color: k.exhausted ? 'var(--red)' : 'var(--green)' }}>còn {k.remaining}</b></> : ' lượt'}{k.tokens_today ? ` · ${k.tokens_today.toLocaleString('vi-VN')} token` : ''} · 7 ngày: {k.week} lượt</span>
              <small className="muted">làm mới lúc {hm(k.reset_at)}{k.provider === 'gemini' ? ' (theo giờ Google)' : ''}</small>
            </div>
            {k.limit_day && <div className={`progress pg-${k.exhausted || pct >= 90 ? 'r' : pct >= 70 ? 'a' : 'g'}`}><div className="progress-bar" style={{ width: `${pct}%` }} /></div>}
            {blocked && <small className="overdue">Đang hết lượt – mở lại lúc {hm(blocked)} {dmy(blocked)}</small>}
            {many && <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen({ ...open, [k.id]: !open[k.id] })}>{open[k.id] ? 'Ẩn' : 'Xem'} lượt dùng từng model ({k.models.length})</button>}
            {(open[k.id] || (!many && (k.provider === 'gemini' || k.models.some((m) => m.limit_day || m.blocked_until || m.limited_today)))) && <div className="ai-use"><ModelRows k={k} onChanged={load} /></div>}
          </div>
        );
      })}
      {test && <div className={test.ok ? 'info' : 'error'} style={{ margin: 0 }}>{test.msg}</div>}
      {form ? <KeyForm init={form} providers={u.providers} onCancel={() => setForm(null)} onDone={() => { setForm(null); load(); }} />
        : <div className="row">
          <button className="btn" onClick={() => setForm({})}>+ Thêm khóa API</button>
          {on.length > 1 && <button className="btn btn-ghost" disabled={!!busy} onClick={() => check(null)}>{busy === 't' ? 'Đang thử…' : 'Thử theo thứ tự ưu tiên'}</button>}
        </div>}
      <small className="muted">Hãng AI không cho xem trực tiếp số lượt còn lại: app tự đếm số lần đã gọi theo từng khóa, và tự ghi nhận hạn mức khi Gemini báo hết lượt. Con số chính xác của Gemini xem ở <a href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer">AI Studio → Rate Limit</a> (cột RPD) – nhập vào "nhập hạn mức" ở từng model cho khớp. Với hãng trả phí, đặt "Hạn mức tự đặt / ngày" để khống chế chi phí.</small>
    </div>
  );
}
