/**
 * Báo cáo tài chính (Work+) – dashboard kiểu Power BI từ báo cáo Excel / PDF các đơn vị nộp.
 * Tab: Dashboard · Nộp báo cáo · Theo dõi nộp · Mẫu báo cáo
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, LineChart, Line, PieChart, Pie, Cell } from 'recharts';
import { api, qs, download } from '../../api';
import { useFetch, Loading, Empty, Modal, Field, fileToBase64, useToast } from '../../components/ui';
import I from '../../components/Icon';
import FinDashboard, { FinDetail } from './FinDashboard';
import FinBanner from '../../components/FinBanner';

/* ---------------- tiện ích ---------------- */
const PAL = ['#302e6d', '#e07b39', '#2a9d8f', '#e9c46a', '#8d6cab', '#4c8bd6', '#d1495b', '#66a182', '#a0a4ab', '#c77dff'];
const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const fmt = (v) => (typeof v === 'number' ? nf.format(v) : v ?? '');
const short = (v) => {
  if (typeof v !== 'number') return '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf.format(+(v / 1e9).toFixed(1))} tỷ`;
  if (a >= 1e6) return `${nf.format(+(v / 1e6).toFixed(1))} tr`;
  if (a >= 1e3) return `${nf.format(+(v / 1e3).toFixed(1))}K`;
  return nf.format(+v.toFixed(1));
};
const pctOf = (a, b) => (typeof a === 'number' && typeof b === 'number' && b > 0 ? (a / b) * 100 : null); // kỳ gốc âm / bằng 0 → không tính %
const pctTxt = (p) => (p == null ? '–' : `${nf.format(+p.toFixed(1))}%`);
const tone = (p) => (p == null ? '' : p < 80 ? 'fr-red' : p < 100 ? 'fr-amber' : 'fr-green');
const cut = (s, n = 28) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);
const isTotal = (r) => r.total || /^(tổng cộng|cộng)(\s|:|$)/i.test(r.label || '');
const FREQ = { '10d': '10 ngày', month: 'Tháng', quarter: 'Quý', year: 'Năm' };
const pad = (n) => String(n).padStart(2, '0');

/** n kỳ gần nhất (giống backend) */
function recentPeriods(freq, n = 12) {
  const d = new Date(); let y = d.getFullYear(); let mo = d.getMonth() + 1; const out = [];
  if (freq === 'year') for (let i = 0; i < n; i++) out.push([String(y - i), `Năm ${y - i}`]);
  else if (freq === 'quarter') { let q = Math.ceil(mo / 3); for (let i = 0; i < n; i++) { out.push([`${y}-Q${q}`, `Quý ${q}/${y}`]); if (--q === 0) { q = 4; y--; } } }
  else if (freq === 'month') for (let i = 0; i < n; i++) { out.push([`${y}-${pad(mo)}`, `Tháng ${mo}/${y}`]); if (--mo === 0) { mo = 12; y--; } }
  else { const dd = d.getDate(); let k = dd <= 10 ? 1 : dd <= 20 ? 2 : 3; for (let i = 0; i < n; i++) { out.push([`${y}-${pad(mo)}-K${k}`, `Kỳ ${k} tháng ${mo}/${y}`]); if (--k === 0) { k = 3; if (--mo === 0) { mo = 12; y--; } } } }
  return out;
}

export function BasisSwitch({ value, onChange }) {
  return <div className="seg fin-seg">{[['ytd', 'Lũy kế'], ['period', 'Trong kỳ']].map(([k, l]) => <button key={k} type="button" className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
/** ngày đầu kỳ của mã kỳ */
function periodStart(freq, key) {
  let m;
  if ((m = /^(\d{4})-(\d{2})-K([123])$/.exec(key))) return `${m[1]}-${m[2]}-${pad(+m[3] * 10 - 9)}`;
  if ((m = /^(\d{4})-(\d{2})$/.exec(key))) return `${m[1]}-${m[2]}-01`;
  if ((m = /^(\d{4})-Q([1-4])$/.exec(key))) return `${m[1]}-${pad(+m[2] * 3 - 2)}-01`;
  return `${key}-01-01`;
}
/** đoán số trong file là lũy kế hay trong kỳ (giống backend) */
function guessBasis(t, key, asFrom) {
  if (!t || t.accumulate !== 'flow') return 'period';
  if (asFrom === 'ytd') return 'ytd';
  if (/^\d{4}-\d{2}-\d{2}$/.test(asFrom || '')) return asFrom.endsWith('-01-01') && !periodStart(t.freq, key).endsWith('-01-01') ? 'ytd' : 'period';
  return t.default_basis || 'period';
}

/** 36 tháng gần nhất cho bộ lọc khoảng thời gian */
function monthList() {
  const out = []; const d = new Date();
  for (let i = 0; i < 36; i++) {
    const dt = new Date(d.getFullYear(), d.getMonth() - i + 1, 0);
    out.push({ first: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-01`, last: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`, label: `T${dt.getMonth() + 1}/${dt.getFullYear()}` });
  }
  return out;
}

/** Chọn cột chỉ số & cột so sánh theo vai trò cột */
function pickMeasures(cols, values = {}) {
  const cnt = (k) => Object.values(values).filter((rv) => typeof rv?.[k] === 'number' && rv[k] !== 0).length;
  const nums = cols.filter((c) => c.type !== 'text' && c.role !== 'note' && cnt(c.key) > 0);
  if (!nums.length) return { act: cols.find((c) => c.type === 'number')?.key || null, cmp: '' };
  const most = [...nums].sort((a, b) => cnt(b.key) - cnt(a.key))[0];
  const act = nums.find((c) => ['ytd', 'actual', 'actual_year', 'total'].includes(c.role) && c.type === 'number' && cnt(c.key) >= cnt(most.key) / 2) || nums.find((c) => c.type === 'number' && c === most) || most;
  const pre = (c) => (c?.label || '').split(' – ')[0];
  const planRole = { ytd: ['ytd_plan', 'plan_year'], actual: ['plan'], actual_year: ['plan_year'] }[act?.role] || ['plan', 'plan_year', 'ytd_plan'];
  const plan = nums.find((c) => planRole.includes(c.role) && pre(c) === pre(act)) || nums.find((c) => planRole.includes(c.role))
    || nums.find((c) => ['prev', 'prev_ytd'].includes(c.role)) || (cols.some((c) => c.key === 'prev') ? cols.find((c) => c.key === 'prev') : null);
  return { act: act?.key || null, cmp: plan && plan.key !== act?.key ? plan.key : '' };
}

/* =============================== trang chính =============================== */
export default function FinReports() {
  const meta = useFetch(() => api.get('/fin-reports/meta'), []);
  const [tab, setTab] = useState(() => localStorage.getItem('fin_tab') || 'board');
  const go = (t) => { setTab(t); localStorage.setItem('fin_tab', t); };
  useEffect(() => { const h = () => meta.reload(); window.addEventListener('fin-meta', h); return () => window.removeEventListener('fin-meta', h); }, [meta.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  if (meta.loading && !meta.data) return <Loading />;
  if (meta.error) return <div className="card"><Empty>{meta.error}</Empty></div>;
  const m = meta.data;
  if (!m.companies.length && !m.submit_companies.length) {
    return <div className="card"><Empty>Bạn chưa được cấp quyền <b>Báo cáo tài chính</b>. Liên hệ quản trị để được thêm vào nhóm quyền (Xem / Nộp báo cáo).</Empty></div>;
  }
  const tabs = [['board', 'Dashboard', 'dashboard'], ['dash', 'Phân tích theo mẫu', 'chart'], ['submit', 'Nộp báo cáo', 'upload'], ['track', 'Theo dõi nộp', 'calendar-check'], ...(m.can_manage ? [['tpl', 'Mẫu báo cáo', 'file-cog']] : [])];
  return (
    <div className="fin">
      <div className="page-head fin-noprint">
        <div><h1 style={{ margin: 0 }}>Báo cáo tài chính</h1><div className="sub">Các đơn vị nộp bằng Excel / PDF → dashboard hợp nhất, so sánh đơn vị, kế hoạch – thực hiện, xu hướng</div></div>
      </div>
      <div className="tabs fin-noprint">
        {tabs.map(([k, l, ic]) => <button key={k} type="button" className={`tab ${tab === k ? 'active' : ''}`} onClick={() => go(k)}><I n={ic} size={15} /> {l}</button>)}
      </div>
      {tab === 'board' && <FinDashboard meta={m} />}
      {tab === 'dash' && <Dashboard meta={m} />}
      {tab === 'submit' && <Submit meta={m} />}
      {tab === 'track' && <Tracking />}
      {tab === 'tpl' && <Templates />}
    </div>
  );
}

function TemplateSelect({ list, value, onChange, all, style }) {
  const groups = useMemo(() => {
    const g = new Map();
    for (const t of list || []) { const k = t.group_name || 'Khác'; if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
    return [...g];
  }, [list]);
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} style={style}>
      {all && <option value="">{all}</option>}
      {groups.map(([g, ts]) => <optgroup key={g} label={g}>{ts.map((t) => <option key={t.id} value={t.id}>{t.code} – {t.name}{t.sub_count === 0 ? ' (chưa có dữ liệu)' : ''}</option>)}</optgroup>)}
    </select>
  );
}

/* tương tác của trang Phân tích theo mẫu: nhấn đơn vị / kỳ / chỉ tiêu */
const XCtx = createContext({});
const BigX = createContext(1);
function RCx({ height, ...p }) { const k = useContext(BigX); return <ResponsiveContainer {...p} height={Math.round(height * k)} />; }
/* =============================== DASHBOARD =============================== */
function Dashboard({ meta }) {
  const tpls = useFetch(() => api.get('/fin-reports/templates'), []);
  const [tid, setTid] = useState(() => Number(localStorage.getItem('fin_tid')) || null);
  const [company, setCompany] = useState('');
  const [period, setPeriod] = useState('');
  const [view, setView] = useState('');
  const [addNew, setAddNew] = useState(false);
  const [fo, setFo] = useState(false); // mở bộ lọc trên điện thoại
  const [range, setRange] = useState({ from: '', to: '' }); const [cmpMode, setCmpMode] = useState(''); const [detail, setDetail] = useState(null);
  const [act, setAct] = useState(''); const [cmp, setCmp] = useState(null); const [rowKey, setRowKey] = useState('');
  useEffect(() => {
    if (tpls.data && (!tid || !tpls.data.some((t) => t.id === tid))) setTid((tpls.data.find((t) => t.sub_count > 0) || tpls.data[0])?.id || null);
  }, [tpls.data, tid]);
  const data = useFetch(() => (tid ? api.get(`/fin-reports/data${qs({ template_id: tid, period, company, view, from: range.from, to: range.to, cmp: cmpMode })}`) : Promise.resolve(null)), [tid, period, company, view, range.from, range.to, cmpMode]);
  const d = data.data;
  const ms = useMemo(() => (d ? pickMeasures(d.columns, d.values) : {}), [d]);
  const A = act && d?.columns.some((c) => c.key === act) ? act : ms.act;
  const C = cmp === null ? ms.cmp : cmp;
  const setT = (v) => { setTid(v); localStorage.setItem('fin_tid', v || ''); setPeriod(''); setAct(''); setCmp(null); setRowKey(''); };
  if (tpls.loading) return <Loading />;
  const numCols = (d?.columns || []).filter((c) => c.type !== 'text' && c.role !== 'note');
  const colLabel = (k) => d?.columns.find((c) => c.key === k)?.label || k;

  return (
    <>
      <button type="button" className="fin-filter-tg fin-noprint" onClick={() => setFo(!fo)}><I n="settings" size={14} />{fo ? 'Thu gọn bộ lọc' : 'Bộ lọc & thao tác'}<I n={fo ? 'up' : 'down'} size={14} /></button>
      <div className={`fin-slicers card fin-noprint ${fo ? 'open' : ''}`}>
        <label><span>Mẫu báo cáo</span><div style={{ display: 'flex', gap: 6 }}><TemplateSelect list={tpls.data} value={tid} onChange={setT} style={{ flex: 1, minWidth: 0 }} />
          {meta.can_manage && <button type="button" className="btn btn-ghost" title="Báo cáo mới chưa có mẫu: tải file lên để tạo mẫu và lưu số liệu luôn" onClick={() => setAddNew(true)}><I n="plus" />Thêm báo cáo từ file</button>}</div></label>
        <label><span>Đơn vị</span>
          <select value={company || d?.company || ''} onChange={(e) => setCompany(e.target.value)}>
            {(meta.can_group || meta.companies.length > 1) && <option value="all">Hợp nhất ({meta.companies.length} đơn vị)</option>}
            {meta.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <label><span>Kỳ báo cáo</span>
          <select value={period || d?.period || ''} onChange={(e) => setPeriod(e.target.value)} disabled={!d?.periods.length}>
            {!d?.periods.length && <option value="">Chưa có dữ liệu</option>}
            {d?.periods.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select></label>
        {d && d.template.kind !== 'aging' && <>
          <label><span>Chỉ số</span><select value={A || ''} onChange={(e) => setAct(e.target.value)}>{numCols.map((c) => <option key={c.key} value={c.key}>{cut(c.label, 48)}</option>)}</select></label>
          <label><span>So sánh với</span><select value={C || ''} onChange={(e) => setCmp(e.target.value)}><option value="">— Không —</option>{numCols.filter((c) => c.key !== A).map((c) => <option key={c.key} value={c.key}>{cut(c.label, 48)}</option>)}</select></label>
        </>}
        {d?.accumulate === 'flow' && <label style={{ minWidth: 0 }}><span>Số liệu</span><BasisSwitch value={d.view} onChange={setView} /></label>}
        <label><span>Xu hướng từ</span><select value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })}><option value="">Từ đầu</option>{monthList().map((m) => <option key={m.first} value={m.first}>{m.label}</option>)}</select></label>
        <label><span>Đến</span><select value={range.to} onChange={(e) => { setRange({ ...range, to: e.target.value }); setPeriod(''); }}><option value="">Kỳ mới nhất</option>{monthList().map((m) => <option key={m.last} value={m.last}>{m.label}</option>)}</select></label>
        <label><span>So sánh 2 kỳ</span><select value={cmpMode} onChange={(e) => setCmpMode(e.target.value)}><option value="">— Không —</option><option value="prev">Kỳ liền trước</option><option value="yoy">Cùng kỳ năm trước</option>{d?.periods.filter((p) => p.key !== d.period).slice(0, 12).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
        <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'end' }} onClick={() => window.print()}><I n="print" />In / PDF</button>
      </div>
      {data.loading && !d ? <Loading /> : data.error ? <div className="card"><Empty>{data.error}</Empty></div> : !d ? <div className="card"><Empty>Chưa có mẫu báo cáo</Empty></div> : (
        <XCtx.Provider value={{ onCompany: (id) => setCompany(String(id)), onPeriod: (key) => setPeriod(key), onDetail: (row) => setDetail(row), cmp: d.cmp }}>
        <div className="fin-report">
          <FinBanner companies={meta.companies} value={d.company} onChange={setCompany} canAll={meta.can_group || meta.companies.length > 1}
            withData={new Set(d.companies.filter((c) => c.submitted).map((c) => c.id))}
            sub={`${d.template.code} – ${d.template.name} · ${d.periods.find((p) => p.key === d.period)?.label || 'chưa có kỳ'}${d.accumulate === 'flow' ? (d.view === 'ytd' ? ' · lũy kế từ đầu năm' : ' · số trong kỳ') : ''}${d.unit ? ` · ĐVT: ${d.unit}` : ''}`} />
          <div className="fin-title">
            {d.incomplete?.length > 0 && <small className="fr-amber" style={{ width: '100%' }}><I n="warn" size={13} /> {d.incomplete.length} đơn vị chưa tính được số {d.view === 'ytd' ? 'lũy kế' : 'trong kỳ'} vì thiếu báo cáo kỳ liền trước ({d.incomplete.map((x) => d.companies.find((c) => c.id === x.company_id)?.code || x.company_id).join(', ')}) – chuyển sang “{d.view === 'ytd' ? 'Trong kỳ' : 'Lũy kế'}” hoặc nộp bổ sung kỳ trước</small>}
          </div>
          {!d.period ? <div className="card"><Empty>Chưa đơn vị nào nộp báo cáo này. Vào tab <b>Nộp báo cáo</b> để tải file Excel / PDF lên.</Empty></div>
            : d.template.kind === 'aging' ? <AgingView d={d} rowKey={rowKey} setRowKey={setRowKey} />
              : <MatrixView d={d} A={A} C={C} colLabel={colLabel} rowKey={rowKey} setRowKey={setRowKey} />}
        </div>
        {detail && <FinDetail w={{ col: d.template.kind === 'aging' ? (d.columns.find((c) => c.role === 'total')?.key || A) : A, cmp: d.template.kind === 'aging' ? '' : C }} row={detail} pack={{ d }} companies={meta.companies}
          onClose={() => setDetail(null)} onCompany={(id) => { setDetail(null); setCompany(String(id)); }} />}
        </XCtx.Provider>
      )}
      {addNew && <NewReportModal meta={meta} tpls={tpls.data || []} onClose={() => setAddNew(false)}
        onDone={async (r) => { setAddNew(false); await tpls.reload(); const first = r.saved[0]; if (first) { setT(first.template_id); setPeriod(first.period); setCompany(String(r.company_id)); } }} />}
    </>
  );
}

/** Thêm báo cáo mới từ file: sheet chưa có mẫu → tạo mẫu mới; sheet đã có mẫu → nộp vào mẫu đó (lưu số liệu luôn) */
function guessFreq(asFrom, asOf, title) {
  const t = (title || '').toLowerCase();
  if (/quý/.test(t)) return 'quarter';
  if (/\bnăm\b/.test(t) && !/tháng|quý/.test(t) && !asFrom) return 'year';
  if (asOf && /^\d{4}-\d{2}-\d{2}$/.test(asFrom || '')) {
    const days = (new Date(asOf) - new Date(asFrom)) / 864e5 + 1;
    if (days <= 11) return '10d';
    if (days <= 31) return 'month';
    if (days <= 92) return 'quarter';
    if (days >= 360) return 'year';
    return Number(asOf.slice(5, 7)) % 3 === 0 ? 'quarter' : 'month';
  }
  return 'month';
}
const codeFrom = (s) => (s.code || `BC-${(s.title || s.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/^bao cao\s*/i, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 8)}`).slice(0, 60);
function NewReportModal({ meta, tpls, onClose, onDone }) {
  const toast = useToast();
  const [company, setCompany] = useState(meta.submit_companies[0]?.id || '');
  const [file, setFile] = useState(null); const [b64, setB64] = useState('');
  const [prev, setPrev] = useState(null); const [rows, setRows] = useState({}); const [busy, setBusy] = useState(false);
  const tById = Object.fromEntries(tpls.map((t) => [t.id, t]));
  const pick = async (f) => {
    if (!f) return; setFile(f); setPrev(null); setBusy(true);
    try {
      const content = await fileToBase64(f); setB64(content);
      const r = await api.post('/fin-reports/upload/preview', { file: content, file_name: f.name });
      setPrev(r); if (r.company_id) setCompany(r.company_id); else if (r.org) setCompany('__auto');
      setRows(Object.fromEntries(r.sheets.map((s) => {
        const freq = s.template_id ? tById[s.template_id]?.freq : guessFreq(s.as_from, s.as_of, s.title);
        const pk = periodOfDate(freq, s.as_of) || recentPeriods(freq, 2)[1];
        const flow = s.template_id ? tById[s.template_id]?.accumulate === 'flow' : s.flow_guess;
        return [s.index, { on: s.filled > 0 && !s.alt_template_id, tid: s.template_id || null, code: codeFrom(s), name: (s.title || s.name || '').replace(/\s+/g, ' ').trim().slice(0, 200), freq, kind: s.kind_guess || 'matrix',
          accumulate: flow ? 'flow' : 'none', period: pk[0], basis: /^\d{4}-01-01$/.test(s.as_from || '') && !periodStart(freq, pk[0]).endsWith('-01-01') ? 'ytd' : 'period' }];
      })));
    } catch (e) { toast(e.message, 'error'); setFile(null); } finally { setBusy(false); }
  };
  const upd = (i, patch) => setRows((r) => {
    const x = { ...r[i], ...patch };
    if ('freq' in patch || 'tid' in patch) { const fq = x.tid ? tById[x.tid]?.freq : x.freq; const s = prev.sheets.find((z) => z.index === i); x.period = (periodOfDate(fq, s?.as_of) || recentPeriods(fq, 2)[1])[0]; }
    return { ...r, [i]: x };
  });
  const chosen = Object.entries(rows).filter(([, x]) => x.on);
  const save = async () => {
    setBusy(true);
    try {
      const sheets = chosen.map(([i, x]) => (x.tid
        ? { index: Number(i), template_id: x.tid, period_key: x.period, ...(tById[x.tid]?.accumulate === 'flow' ? { basis: x.basis } : {}) }
        : { index: Number(i), code: x.code, name: x.name, freq: x.freq, kind: x.kind, accumulate: x.accumulate, period_key: x.period, ...(x.accumulate === 'flow' ? { basis: x.basis } : {}) }));
      const r = await api.post('/fin-reports/upload/new-template', { file: b64, file_name: file.name, ...(company === '__auto' ? { company_name: prev.org } : { company_id: Number(company) }), sheets });
      toast(`Đã lưu ${r.saved.length} báo cáo${r.saved.some((x) => x.created) ? ` (tạo mẫu mới: ${r.saved.filter((x) => x.created).map((x) => x.code).join(', ')})` : ''}`);
      if (company === '__auto') window.dispatchEvent(new Event('fin-meta'));
      onDone(r);
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Thêm báo cáo từ file" onClose={onClose} wide
      footer={<><button type="button" className="btn btn-ghost" onClick={onClose}>Hủy</button><button type="button" className="btn" disabled={busy || !chosen.length || !company} onClick={save}><I n="check" />Tạo mẫu & lưu {chosen.length} báo cáo</button></>}>
      <div className="fin-hint" style={{ margin: '0 0 10px' }}><I n="info" size={14} /> Dùng cho báo cáo mới chưa có mẫu: hệ thống lấy cấu trúc từ chính file để tạo mẫu, đồng thời lưu số liệu trong file làm báo cáo của đơn vị. Sheet đã có mẫu thì nộp thẳng vào mẫu đó.</div>
      <Field label="Đơn vị của file"><select value={company} onChange={(e) => setCompany(e.target.value === '__auto' ? '__auto' : Number(e.target.value))}>
        {prev?.org && !prev.company_id && <option value="__auto">➕ Tự tạo mới: {prev.org}</option>}
        {meta.submit_companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      {prev?.org && <div className="muted" style={{ fontSize: 12.5, margin: '-6px 0 8px' }}>Tên trên file: <b>{prev.org}</b>{prev.company_id ? ' – đã tự chọn' : ' – chưa có, sẽ tự tạo đơn vị mới khi lưu'}</div>}
      <label className={`fin-drop ${busy ? 'busy' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
        <input type="file" accept=".xlsx,.xls,.xlsm,.pdf" hidden onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
        <I n="excel" size={24} /><div><b>{file ? file.name : 'Chọn file Excel / PDF báo cáo'}</b><small>{busy ? 'Đang xử lý…' : 'Kéo thả hoặc bấm để chọn'}</small></div>
      </label>
      {prev && <div className="fin-newlist">{prev.sheets.map((s) => {
        const x = rows[s.index] || {}; const fq = x.tid ? tById[x.tid]?.freq : x.freq;
        const flow = x.tid ? tById[x.tid]?.accumulate === 'flow' : x.accumulate === 'flow';
        return (
          <div key={s.index} className={`fin-new ${x.on ? 'on' : ''}`}>
            <label className="fin-new-h"><input type="checkbox" checked={!!x.on} onChange={(e) => upd(s.index, { on: e.target.checked })} />
              <b>{s.name}</b><span className="muted">{cut(s.title, 70)} · {s.rows} dòng · {s.filled} ô có số</span></label>
            {x.on && <div className="fin-new-b">
              <Field label="Mẫu báo cáo">
                <select value={x.tid || ''} onChange={(e) => upd(s.index, { tid: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">➕ Tạo mẫu mới từ sheet này</option>
                  {tpls.map((t) => <option key={t.id} value={t.id}>Nộp vào mẫu có sẵn: {t.code} – {t.name}</option>)}
                </select></Field>
              {!x.tid && <div className="grid grid-2">
                <Field label="Mã mẫu" required><input value={x.code} onChange={(e) => upd(s.index, { code: e.target.value })} /></Field>
                <Field label="Tên báo cáo" required><input value={x.name} onChange={(e) => upd(s.index, { name: e.target.value })} /></Field>
                <Field label="Tần suất nộp"><select value={x.freq} onChange={(e) => upd(s.index, { freq: e.target.value })}>{Object.entries(FREQ).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label="Loại báo cáo"><select value={x.kind} onChange={(e) => upd(s.index, { kind: e.target.value })}><option value="matrix">Bảng chỉ tiêu</option><option value="aging">Công nợ theo tuổi nợ</option><option value="list">Danh sách chi tiết</option><option value="statement">BCTC chuẩn</option></select></Field>
                <Field label="Loại chỉ tiêu"><select value={x.accumulate} onChange={(e) => upd(s.index, { accumulate: e.target.value })}><option value="none">Số dư (tài sản, công nợ…)</option><option value="flow">Phát sinh (doanh thu, chi phí, lợi nhuận…)</option></select></Field>
              </div>}
              <div className="grid grid-2">
                <Field label="Kỳ báo cáo" hint={s.as_of ? `Đọc từ file: ${/^\d{4}-/.test(s.as_from || '') ? `từ ${s.as_from.split('-').reverse().join('/')} ` : ''}đến ${s.as_of.split('-').reverse().join('/')}` : null}>
                  <select value={x.period} onChange={(e) => upd(s.index, { period: e.target.value })}>
                    {[...(periodOfDate(fq, s.as_of) ? [periodOfDate(fq, s.as_of)] : []), ...recentPeriods(fq, 12)].filter((p, i, a) => a.findIndex((q) => q[0] === p[0]) === i).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select></Field>
                {flow && <Field label="Số trong file"><select value={x.basis} onChange={(e) => upd(s.index, { basis: e.target.value })}><option value="ytd">Lũy kế từ đầu năm</option><option value="period">Riêng trong kỳ</option></select></Field>}
              </div>
            </div>}
          </div>
        );
      })}</div>}
    </Modal>
  );
}

const v = (vals, r, c) => { const x = vals?.[r]?.[c]; return typeof x === 'number' ? x : null; };

function Kpi({ label, value, sub, p, unit, onClick }) {
  return (
    <div className={`fin-kpi ${onClick ? 'fin-click' : ''}`} onClick={onClick} title={onClick ? 'Nhấn để xem chi tiết từng đơn vị' : undefined}>
      <div className="fin-kpi-l" title={label}>{label}</div>
      <div className="fin-kpi-v">{typeof value === 'number' ? short(value) : value ?? '–'}{unit && <small> {unit}</small>}</div>
      {(sub || p != null) && <div className="fin-kpi-s">{p != null && <span className={`fin-pill ${tone(p)}`}>{pctTxt(p)}</span>} {sub}</div>}
    </div>
  );
}
function Panel({ title, children, span, right }) {
  const [z, setZ] = useState(false);
  return (
    <div className={`card fin-panel ${span ? 'span-2' : ''}`}>
      <div className="fin-panel-h"><b>{title}</b><span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{right}<button type="button" className="fin-w-menu fin-noprint" title="Phóng to" onClick={() => setZ(true)}>⤢</button></span></div>
      {children}
      {z && <Modal title={title} onClose={() => setZ(false)} wide><BigX.Provider value={2}><div className="fin-zoom">{children}</div></BigX.Provider></Modal>}
    </div>
  );
}
const TT = ({ active, payload, label }) => (active && payload?.length ? (
  <div className="fin-tt"><b>{label}</b>{payload.map((p) => <div key={p.dataKey}><i style={{ background: p.color }} />{p.name}: <b>{fmt(p.value)}</b></div>)}</div>
) : null);

/** So sánh đơn vị & xu hướng – dùng chung */
function CompareTrend({ d, row, A, C, aLabel, cLabel }) {
  const x = useContext(XCtx);
  const xL = !C && d.cmp?.has ? d.cmp.label : '';
  const comp = d.company === 'all' ? d.companies.filter((c) => d.by_company[c.id]).map((c) => ({ _id: c.id, name: c.code || cut(c.name, 18), [aLabel]: v(d.by_company[c.id], row, A), ...(C ? { [cLabel]: v(d.by_company[c.id], row, C) } : {}), ...(xL ? { [xL]: v(d.cmp.by_company[c.id], row, A) } : {}) })) : [];
  const trend = d.trend.map((t) => ({ _key: t.period, name: t.label, [aLabel]: v(t.values, row, A), ...(C ? { [cLabel]: v(t.values, row, C) } : {}) }));
  const pickC = (st) => { const id = st?.activePayload?.[0]?.payload?._id; if (id) x.onCompany?.(id); };
  const pickP = (st) => { const k = st?.activePayload?.[0]?.payload?._key; if (k) x.onPeriod?.(k); };
  return (
    <>
      {comp.length > 1 && (
        <Panel title="So sánh đơn vị" right={<small className="muted fin-noprint">nhấn cột để xem đơn vị</small>}>
          <RCx width="100%" height={260}>
            <BarChart data={comp} margin={{ left: 0, right: 8, top: 8 }} onClick={pickC} style={{ cursor: 'pointer' }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={comp.length > 4 ? -20 : 0} textAnchor={comp.length > 4 ? 'end' : 'middle'} height={comp.length > 4 ? 50 : 30} />
              <YAxis tickFormatter={short} tick={{ fontSize: 11 }} width={52} /><Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
              {C && <Bar dataKey={cLabel} fill="#c9cbe0" radius={[3, 3, 0, 0]} />}{xL && <Bar dataKey={xL} fill={PAL[3]} fillOpacity={0.6} radius={[3, 3, 0, 0]} />}<Bar dataKey={aLabel} fill={PAL[0]} radius={[3, 3, 0, 0]} />
            </BarChart>
          </RCx>
        </Panel>
      )}
      <Panel title="Xu hướng theo kỳ" span={comp.length <= 1} right={<small className="muted fin-noprint">nhấn điểm để chọn kỳ</small>}>
        {trend.length < 2 ? <Empty>Cần dữ liệu từ 2 kỳ trở lên để vẽ xu hướng</Empty> : (
          <RCx width="100%" height={260}>
            <LineChart data={trend} margin={{ left: 0, right: 12, top: 8 }} onClick={pickP} style={{ cursor: 'pointer' }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tickFormatter={short} tick={{ fontSize: 11 }} width={52} />
              <Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Line dataKey={aLabel} stroke={PAL[0]} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
              {C && <Line dataKey={cLabel} stroke={PAL[1]} strokeDasharray="5 4" strokeWidth={2} dot={{ r: 2 }} connectNulls />}
            </LineChart>
          </RCx>
        )}
      </Panel>
    </>
  );
}

/* ---------- bảng chỉ tiêu / BCTC ---------- */
function MatrixView({ d, A, C, colLabel, rowKey, setRowKey }) {
  const x = useContext(XCtx);
  const vals = d.values;
  const withVal = d.rows.filter((r) => v(vals, r.key, A) != null);
  const minLv = Math.min(...withVal.map((r) => r.level || 0), 9);
  const top = withVal.filter((r) => (r.level || 0) === minLv && !isTotal(r));
  const kpis = (top.length ? top : withVal).slice(0, 4);
  const row = rowKey && d.rows.some((r) => r.key === rowKey) ? rowKey : kpis[0]?.key;
  const aL = cut(colLabel(A), 30); const cL = C ? cut(colLabel(C), 30) : '';
  const bars = (top.length >= 2 ? top : withVal).slice(0, 10).map((r) => ({ _row: r.key, name: cut(r.label, 22), full: r.label, [aL]: v(vals, r.key, A), ...(C ? { [cL]: v(vals, r.key, C) } : {}) }));
  const pctCols = d.columns.filter((c) => c.type === 'percent' || c.role === 'pct');
  const showCols = d.columns.filter((c) => c.type !== 'text' && c.role !== 'note');
  const [full, setFull] = useState(false);
  const rowsShown = full ? d.rows : d.rows.slice(0, 40);
  return (
    <>
      <div className="fin-kpis">
        {kpis.map((r) => <Kpi key={r.key} onClick={() => x.onDetail?.(r.key)} label={r.label} value={v(vals, r.key, A)} p={C ? pctOf(v(vals, r.key, A), v(vals, r.key, C)) : null} sub={d.cmp?.has && v(d.cmp.values, r.key, A) ? `${v(vals, r.key, A) >= v(d.cmp.values, r.key, A) ? '▲' : '▼'} ${pctTxt(Math.abs(((v(vals, r.key, A) - v(d.cmp.values, r.key, A)) / Math.abs(v(d.cmp.values, r.key, A))) * 100))} vs ${d.cmp.label}` : C ? `so với ${cut(colLabel(C), 26)}` : cut(colLabel(A), 30)} />)}
        <StatementKpis d={d} />
      </div>
      <div className="grid grid-2 fin-grid">
        <Panel title={C ? `${aL} so với ${cL}` : `Cơ cấu – ${aL}`} span>
          <RCx width="100%" height={Math.max(220, bars.length * 34)}>
            <BarChart data={bars} layout="vertical" margin={{ left: 8, right: 24 }} style={{ cursor: 'pointer' }} onClick={(st) => { const r = st?.activePayload?.[0]?.payload?._row; if (r) { setRowKey(r); x.onDetail?.(r); } }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" tickFormatter={short} tick={{ fontSize: 11 }} />
              <YAxis type="category" dataKey="name" width={170} tick={{ fontSize: 11 }} /><Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
              {C && <Bar dataKey={cL} fill="#c9cbe0" radius={[0, 3, 3, 0]} barSize={12} />}<Bar dataKey={aL} fill={PAL[0]} radius={[0, 3, 3, 0]} barSize={12} />
            </BarChart>
          </RCx>
        </Panel>
      </div>
      <div className="fin-rowpick fin-noprint">
        <span>Chỉ tiêu so sánh đơn vị / xu hướng:</span>
        <select value={row || ''} onChange={(e) => setRowKey(e.target.value)}>{withVal.map((r) => <option key={r.key} value={r.key}>{'  '.repeat(r.level || 0)}{r.tt ? `${r.tt}. ` : ''}{cut(r.label, 70)}</option>)}</select>
      </div>
      <div className="grid grid-2 fin-grid"><CompareTrend d={d} row={row} A={A} C={C} aLabel={aL} cLabel={cL} /></div>
      <div className="card fin-panel">
        <div className="fin-panel-h"><b>Bảng số liệu chi tiết</b>{d.rows.length > 40 && <button type="button" className="link fin-noprint" onClick={() => setFull(!full)}>{full ? 'Thu gọn' : `Xem đủ ${d.rows.length} dòng`}</button>}</div>
        <div className="table-wrap">
          <table className="fin-table">
            <thead><tr><th>TT</th><th>Chỉ tiêu</th>{showCols.map((c) => <th key={c.key} className="num" title={c.label}>{cut(c.label, 26)}</th>)}{C && !pctCols.length && <th className="num">% {cut(colLabel(A), 10)}/{cut(colLabel(C), 10)}</th>}</tr></thead>
            <tbody>
              {rowsShown.map((r) => {
                const p = C ? pctOf(v(vals, r.key, A), v(vals, r.key, C)) : null;
                return (
                  <tr key={r.key} className={`lv${Math.min(r.level || 0, 3)} ${isTotal(r) ? 'tot' : ''} ${r.key === row ? 'sel' : ''}`} onClick={() => setRowKey(r.key)}>
                    <td className="muted">{r.tt || r.code}</td><td style={{ paddingLeft: 8 + (r.level || 0) * 14 }}>{r.label}{v(vals, r.key, A) != null && <button type="button" className="fin-det-btn fin-noprint" title="Chi tiết từng đơn vị" onClick={(e) => { e.stopPropagation(); x.onDetail?.(r.key); }}>⌕</button>}</td>
                    {showCols.map((c) => {
                      const x = v(vals, r.key, c.key);
                      if (c.type === 'percent' || c.role === 'pct') { const pp = x == null ? null : Math.abs(x) <= 3 ? x * 100 : x; return <td key={c.key} className={`num ${tone(pp)}`}>{x == null ? '' : pctTxt(pp)}</td>; }
                      return <td key={c.key} className={`num ${c.key === A ? 'act' : ''}`}>{fmt(x)}</td>;
                    })}
                    {C && !pctCols.length && <td className={`num ${tone(p)}`}>{pctTxt(p)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** Chỉ số tài chính cho BCTC chuẩn B01 / B02 / B03 */
function StatementKpis({ d }) {
  if (d.template.kind !== 'statement') return null;
  const g = (c, k = 'cur') => v(d.values, `c${c}`, k);
  const code = d.template.code.slice(0, 3);
  if (code === 'B02') {
    return <>
      <Kpi label="Biên lợi nhuận gộp" value={pctTxt(pctOf(g('20'), g('10')))} sub={`kỳ trước ${pctTxt(pctOf(g('20', 'prev'), g('10', 'prev')))}`} />
      <Kpi label="Biên lợi nhuận ròng" value={pctTxt(pctOf(g('60'), g('10')))} sub={`kỳ trước ${pctTxt(pctOf(g('60', 'prev'), g('10', 'prev')))}`} />
      <Kpi label="Tăng trưởng doanh thu" value={pctTxt(g('10') != null && g('10', 'prev') ? (g('10') / g('10', 'prev') - 1) * 100 : null)} sub="so với kỳ trước" />
    </>;
  }
  if (code === 'B01') {
    const r = (a, b) => (a != null && b ? nf.format(+(a / b).toFixed(2)) : '–');
    return <>
      <Kpi label="Thanh toán hiện hành" value={r(g('100'), g('310'))} sub="TS ngắn hạn / Nợ ngắn hạn" />
      <Kpi label="Thanh toán tức thời" value={r(g('110'), g('310'))} sub="Tiền / Nợ ngắn hạn" />
      <Kpi label="Nợ / Vốn chủ sở hữu" value={r(g('300'), g('400'))} sub="Đòn bẩy tài chính" />
      <Kpi label="Tỷ lệ tự tài trợ" value={pctTxt(pctOf(g('400'), g('440') ?? g('270')))} sub="VCSH / Tổng nguồn vốn" />
    </>;
  }
  return null;
}

/* ---------- công nợ theo tuổi nợ ---------- */
function AgingView({ d, rowKey, setRowKey }) {
  const vals = d.values;
  const totalCol = d.columns.find((c) => c.role === 'total' && c.type === 'number');
  const buckets = d.columns.filter((c) => c.role === 'bucket' && c.type === 'number');
  const objs = d.rows.filter((r) => !isTotal(r) && (r.level || 0) >= Math.min(...d.rows.map((x) => x.level || 0)));
  const leaf = objs.filter((r) => buckets.some((b) => v(vals, r.key, b.key)) || (totalCol && v(vals, r.key, totalCol.key)));
  const tot = (r) => (totalCol ? v(vals, r.key, totalCol.key) : null) ?? buckets.reduce((s, b) => s + (v(vals, r.key, b.key) || 0), 0);
  const bucketSum = buckets.map((b, i) => ({ name: b.label, value: leaf.reduce((s, r) => s + (v(vals, r.key, b.key) || 0), 0), color: PAL[i % PAL.length] })).filter((x) => x.value);
  const total = leaf.reduce((s, r) => s + (tot(r) || 0), 0);
  const overdue = bucketSum.filter((b) => /quá hạn|nợ xấu|không/i.test(b.name) && !/chưa/i.test(b.name)).reduce((s, b) => s + b.value, 0);
  const bad = bucketSum.filter((b) => /nợ xấu|không|> ?(12|24|36)|trên 1 năm/i.test(b.name)).reduce((s, b) => s + b.value, 0);
  const top = [...leaf].sort((a, b) => (tot(b) || 0) - (tot(a) || 0)).slice(0, 10);
  const stack = top.map((r) => ({ name: cut(r.label, 24), ...Object.fromEntries(buckets.map((b) => [cut(b.label, 24), v(vals, r.key, b.key) || 0])) }));
  const row = rowKey && d.rows.some((r) => r.key === rowKey) ? rowKey : (d.rows.find(isTotal) || top[0])?.key;
  const A = totalCol?.key || buckets[0]?.key;
  return (
    <>
      <div className="fin-kpis">
        <Kpi label="Tổng dư nợ" value={total} sub={`${leaf.length} đối tượng`} />
        <Kpi label="Nợ quá hạn" value={overdue} p={pctOf(overdue, total)} sub="trên tổng dư nợ" />
        <Kpi label="Nợ xấu / khó thu hồi" value={bad} p={pctOf(bad, total)} sub="trên tổng dư nợ" />
        <Kpi label="Đối tượng lớn nhất" value={top[0] ? tot(top[0]) : null} sub={cut(top[0]?.label, 30)} />
      </div>
      <div className="grid grid-2 fin-grid">
        <Panel title="Cơ cấu tuổi nợ">
          {!bucketSum.length ? <Empty /> : (
            <RCx width="100%" height={280}>
              <PieChart><Pie data={bucketSum} dataKey="value" nameKey="name" innerRadius={60} outerRadius={100} paddingAngle={2}>{bucketSum.map((b) => <Cell key={b.name} fill={b.color} />)}</Pie>
                <Tooltip formatter={(x) => fmt(x)} /><Legend wrapperStyle={{ fontSize: 11 }} /></PieChart>
            </RCx>
          )}
        </Panel>
        <Panel title="Top 10 đối tượng theo dư nợ">
          {!stack.length ? <Empty>Bản nộp chưa có chi tiết đối tượng</Empty> : (
            <RCx width="100%" height={Math.max(240, stack.length * 30)}>
              <BarChart data={stack} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" tickFormatter={short} tick={{ fontSize: 11 }} /><YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 11 }} />
                <Tooltip content={<TT />} />
                {buckets.map((b, i) => <Bar key={b.key} dataKey={cut(b.label, 24)} stackId="a" fill={PAL[i % PAL.length]} />)}
              </BarChart>
            </RCx>
          )}
        </Panel>
      </div>
      <div className="fin-rowpick fin-noprint"><span>Dòng so sánh đơn vị / xu hướng:</span>
        <select value={row || ''} onChange={(e) => setRowKey(e.target.value)}>{d.rows.map((r) => <option key={r.key} value={r.key}>{cut(r.label, 70)}</option>)}</select></div>
      <div className="grid grid-2 fin-grid"><CompareTrend d={d} row={row} A={A} C="" aLabel={cut(totalCol?.label || 'Dư nợ', 30)} cLabel="" /></div>
      <div className="card fin-panel">
        <div className="fin-panel-h"><b>Chi tiết công nợ</b></div>
        <div className="table-wrap"><table className="fin-table">
          <thead><tr><th>TT</th><th>Đối tượng</th>{d.columns.filter((c) => c.type !== 'text').map((c) => <th key={c.key} className="num" title={c.label}>{cut(c.label, 22)}</th>)}<th className="num">% quá hạn</th></tr></thead>
          <tbody>{d.rows.map((r) => {
            const od = buckets.filter((b) => /quá hạn|xấu|không/i.test(b.label) && !/chưa/i.test(b.label)).reduce((s, b) => s + (v(vals, r.key, b.key) || 0), 0);
            const p = pctOf(od, tot(r));
            return <tr key={r.key} className={`${isTotal(r) ? 'tot' : ''} ${r.key === row ? 'sel' : ''}`} onClick={() => setRowKey(r.key)}><td className="muted">{r.tt}</td><td>{r.label}</td>
              {d.columns.filter((c) => c.type !== 'text').map((c) => <td key={c.key} className="num">{fmt(v(vals, r.key, c.key))}</td>)}
              <td className={`num ${p == null ? '' : p > 30 ? 'fr-red' : p > 10 ? 'fr-amber' : 'fr-green'}`}>{pctTxt(p)}</td></tr>;
          })}</tbody>
        </table></div>
      </div>
    </>
  );
}

/* =============================== NỘP BÁO CÁO =============================== */
/** kỳ chứa ngày d (YYYY-MM-DD) theo tần suất */
function periodOfDate(freq, d) {
  if (!d) return null;
  const [y, m, day] = d.split('-').map(Number);
  if (freq === 'year') return [String(y), `Năm ${y}`];
  if (freq === 'quarter') { const q = Math.ceil(m / 3); return [`${y}-Q${q}`, `Quý ${q}/${y}`]; }
  if (freq === 'month') return [`${y}-${pad(m)}`, `Tháng ${m}/${y}`];
  const k = day <= 10 ? 1 : day <= 20 ? 2 : 3; return [`${y}-${pad(m)}-K${k}`, `Kỳ ${k} tháng ${m}/${y}`];
}
function Submit({ meta }) {
  const toast = useToast();
  const tpls = useFetch(() => api.get('/fin-reports/templates'), []);
  const subs = useFetch(() => api.get('/fin-reports/submissions'), []);
  const [comps, setComps] = useState(meta.submit_companies);
  const [company, setCompany] = useState(meta.submit_companies[0]?.id || '');
  const [newCo, setNewCo] = useState(null); // { name, code } khi đang thêm công ty
  const addCompany = async () => {
    try {
      const c = await api.post('/fin-reports/companies', { name: newCo.name, code: newCo.code || null });
      if (!comps.some((x) => x.id === c.id)) setComps([...comps, c].sort((a, b) => a.name.localeCompare(b.name, 'vi')));
      setCompany(c.id); setNewCo(null); if (prev && !prev.company_id) setPrev({ ...prev, company_id: c.id });
      toast(c.existed ? `Công ty đã có sẵn: ${c.name}` : `Đã thêm công ty ${c.name} (mã ${c.code})`);
    } catch (e) { toast(e.message, 'error'); }
  };
  const [file, setFile] = useState(null); const [b64, setB64] = useState('');
  const [prev, setPrev] = useState(null); const [sel, setSel] = useState({}); const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const tById = useMemo(() => Object.fromEntries((tpls.data || []).map((t) => [t.id, t])), [tpls.data]);
  /** danh sách kỳ cho 1 dòng: kỳ đọc được từ file + các kỳ gần đây */
  const optsFor = (tid, asOf) => {
    const t = tById[tid]; if (!t) return [];
    const list = recentPeriods(t.freq, t.freq === '10d' ? 9 : t.freq === 'year' ? 5 : 12);
    const det = periodOfDate(t.freq, asOf);
    return det && !list.some((x) => x[0] === det[0]) ? [det, ...list] : list;
  };
  const defPeriod = (tid, asOf) => { const t = tById[tid]; if (!t) return ''; const det = periodOfDate(t.freq, asOf); return det ? det[0] : recentPeriods(t.freq, 2)[1][0]; };

  const pick = async (f) => {
    if (!f) return;
    setFile(f); setPrev(null); setBusy(true);
    try {
      const content = await fileToBase64(f); setB64(content);
      const r = await api.post('/fin-reports/upload/preview', { file: content, file_name: f.name });
      setPrev(r);
      if (r.company_id) setCompany(r.company_id); else if (r.org && meta.can_add_company) { setCompany('__auto'); setNewCo(null); }
      setSel(Object.fromEntries(r.sheets.map((x) => { const pk = defPeriod(x.template_id, x.as_of); return [x.index, { on: !!x.template_id && x.filled > 0, tid: x.template_id, period: pk, basis: guessBasis(tById[x.template_id], pk, x.as_from) }]; })));
    } catch (e) { toast(e.message, 'error'); setFile(null); } finally { setBusy(false); }
  };
  const items = Object.entries(sel).filter(([, x]) => x.on && x.tid && x.period).map(([k, x]) => ({ index: Number(k), template_id: x.tid, period_key: x.period, ...(tById[x.tid]?.accumulate === 'flow' ? { basis: x.basis } : {}) }));
  const commit = async () => {
    setBusy(true);
    try {
      const auto = company === '__auto';
      const r = await api.post('/fin-reports/upload/commit', { file: b64, file_name: file.name, ...(auto ? { company_name: prev.org } : { company_id: Number(company) }), note, items });
      if (auto) { if (!comps.some((x) => x.id === r.company_id)) setComps([...comps, { id: r.company_id, name: prev.org, code: '' }]); setCompany(r.company_id); toast(`Đã tự tạo đơn vị mới: ${prev.org}`); window.dispatchEvent(new Event('fin-meta')); }
      toast(`Đã nộp ${r.saved.length} báo cáo (${r.saved.map((x) => `${x.template} – ${x.period}${x.replaced ? ' (cập nhật)' : ''}`).join(', ')})`);
      setFile(null); setPrev(null); setB64(''); setNote(''); subs.reload(); tpls.reload();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const del = async (s) => {
    if (!window.confirm(`Xóa bản nộp ${s.template_code} – ${s.company_name} – ${s.period_label}?`)) return;
    try { await api.del(`/fin-reports/submissions/${s.id}`); subs.reload(); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      {meta.submit_companies.length > 0 && (
        <div className="card">
          <div className="card-head"><h2>Nộp báo cáo</h2><small className="muted">Excel theo mẫu BMAMC · Excel xuất từ Fast / Bravo / MISA · PDF BCTC (B01, B02, B03)</small></div>
          <div className="fin-slicers" style={{ padding: 0, border: 0, boxShadow: 'none' }}>
            <label style={{ flex: '1 1 380px' }}><span>Đơn vị nộp</span>
              <select value={newCo ? '__new' : company} onChange={(e) => (e.target.value === '__new' ? setNewCo({ name: prev?.org && !prev.company_id ? prev.org : '', code: '' }) : (setNewCo(null), setCompany(e.target.value === '__auto' ? '__auto' : Number(e.target.value))))}>
                {prev?.org && !prev.company_id && meta.can_add_company && <option value="__auto">➕ Tự tạo mới khi nộp: {prev.org}</option>}
                {comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {meta.can_add_company && <option value="__new">+ Thêm công ty / đơn vị khác…</option>}
              </select></label>
            {newCo && <>
              <label style={{ flex: '1 1 320px' }}><span>Tên công ty / đơn vị mới</span><input autoFocus value={newCo.name} onChange={(e) => setNewCo({ ...newCo, name: e.target.value })} placeholder="vd Chi nhánh miền Bắc – Công ty CP …" /></label>
              <label style={{ minWidth: 110, flex: '0 0 120px' }}><span>Mã viết tắt</span><input value={newCo.code} onChange={(e) => setNewCo({ ...newCo, code: e.target.value })} placeholder="tự tạo" /></label>
              <div className="fin-acts" style={{ marginLeft: 0 }}><button type="button" className="btn" disabled={newCo.name.trim().length < 3} onClick={addCompany}><I n="plus" />Thêm</button><button type="button" className="btn btn-ghost" onClick={() => setNewCo(null)}>Hủy</button></div>
            </>}
          </div>
          {prev?.org && !newCo && (
            <div className="fin-hint" style={{ margin: '8px 0 0' }}>
              <I n="info" size={14} /> File của: <b>{prev.org}</b>
              {prev.company_id ? <span>– đã tự chọn đơn vị nộp</span> : meta.can_add_company
                ? (company === '__auto' ? <span>– chưa có trong danh sách, <b>sẽ tự tạo đơn vị mới</b> khi bấm Nộp (hoặc chọn đơn vị có sẵn ở trên)</span>
                  : <>– chưa có trong danh sách. <button type="button" className="link" onClick={() => setCompany('__auto')}>Tự tạo khi nộp</button></>)
                : <span>– chưa có trong danh sách, kiểm tra lại đơn vị nộp</span>}
            </div>
          )}
          <label className={`fin-drop ${busy ? 'busy' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
            <input type="file" accept=".xlsx,.xls,.xlsm,.pdf" hidden onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
            <I n="upload" size={26} />
            <div><b>{file ? file.name : 'Kéo thả hoặc bấm để chọn file Excel / PDF'}</b><small>{busy ? 'Đang đọc file…' : 'Hệ thống tự nhận dạng mẫu báo cáo và kỳ báo cáo của từng sheet'}</small></div>
          </label>
          {prev && (
            <>
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table>
                  <thead><tr><th style={{ width: 30 }} /><th>Sheet trong file</th><th>Nhận dạng là mẫu</th><th>Kỳ báo cáo</th><th className="num">Số dòng</th><th className="num">Ô có số</th></tr></thead>
                  <tbody>{prev.sheets.map((s) => {
                    const x = sel[s.index] || {};
                    return (
                      <tr key={s.index}>
                        <td><input type="checkbox" checked={!!x.on} disabled={!x.tid} onChange={(e) => setSel({ ...sel, [s.index]: { ...x, on: e.target.checked } })} /></td>
                        <td><b>{s.name}</b><div className="muted" style={{ fontSize: 12 }}>{cut(s.title, 60)}</div></td>
                        <td>
                          <TemplateSelect list={tpls.data} value={x.tid} all="— Bỏ qua sheet này —" onChange={(tid) => { const pk = defPeriod(tid, s.as_of); setSel({ ...sel, [s.index]: { tid, on: !!tid, period: pk, basis: guessBasis(tById[tid], pk, s.as_from) } }); }} style={{ minWidth: 240 }} />
                          {!x.tid && s.alt_template_id && <div className="muted" style={{ fontSize: 12 }}>Giống mẫu {tById[s.alt_template_id]?.code} (đã gán cho sheet khác)</div>}
                        </td>
                        <td>
                          {x.tid ? <select value={x.period} onChange={(e) => setSel({ ...sel, [s.index]: { ...x, period: e.target.value, basis: guessBasis(tById[x.tid], e.target.value, s.as_from) } })} style={{ minWidth: 150 }}>
                            {optsFor(x.tid, s.as_of).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select> : <span className="muted">—</span>}
                          {x.tid && tById[x.tid]?.accumulate === 'flow' && (
                            <select value={x.basis} onChange={(e) => setSel({ ...sel, [s.index]: { ...x, basis: e.target.value } })} style={{ minWidth: 150, marginTop: 4 }} title="Số trong file là lũy kế từ đầu năm hay chỉ riêng kỳ này">
                              <option value="ytd">Số lũy kế từ đầu năm</option><option value="period">Số riêng trong kỳ</option>
                            </select>)}
                          {x.tid && s.as_of && <div className="muted" style={{ fontSize: 11.5 }}>Đọc từ file: {/^\d{4}-/.test(s.as_from || '') ? `từ ${s.as_from.split('-').reverse().join('/')} ` : ''}đến {s.as_of.split('-').reverse().join('/')}</div>}
                        </td>
                        <td className="num">{s.rows}</td><td className="num">{s.filled || <span className="fr-amber">0</span>}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
              <Field label="Ghi chú / giải trình (không bắt buộc)"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => { setFile(null); setPrev(null); }}>Hủy</button>
                <button type="button" className="btn" disabled={busy || !items.length} onClick={commit}><I n="check" />Nộp {items.length} báo cáo</button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="card">
        <div className="card-head"><h2>Báo cáo đã nộp</h2></div>
        {subs.loading ? <Loading /> : !subs.data?.length ? <Empty>Chưa có báo cáo nào</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mẫu</th><th>Đơn vị</th><th>Kỳ</th><th>Nộp lúc</th><th>Người nộp</th><th>Hạn</th><th>File</th><th /></tr></thead>
            <tbody>{subs.data.map((s) => (
              <tr key={s.id}>
                <td><b>{s.template_code}</b><div className="muted" style={{ fontSize: 12 }}>{cut(s.template_name, 40)}</div></td>
                <td>{s.company_name}</td><td>{s.period_label}{s.basis === 'ytd' && <div className="muted" style={{ fontSize: 11.5 }}>lũy kế</div>}</td>
                <td>{new Date(s.submitted_at).toLocaleString('vi-VN')}{s.late && <span className="fin-pill fr-red" style={{ marginLeft: 6 }}>Trễ hạn</span>}</td>
                <td>{s.submitted_by_name}</td><td>{s.due.split('-').reverse().join('/')}</td>
                <td><button type="button" className="link" onClick={() => download(`/fin-reports/submissions/${s.id}/file`, s.file_name || 'bao-cao')}><I n="download" />{cut(s.file_name, 24)}</button></td>
                <td><button type="button" className="link" style={{ color: 'var(--danger, #d1495b)' }} onClick={() => del(s)}><I n="trash" /></button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

/* =============================== THEO DÕI NỘP =============================== */
const ST = { ontime: ['Đúng hạn', 'ok'], late: ['Nộp trễ', 'late'], missing: ['Chưa nộp – quá hạn', 'miss'], pending: ['Chưa đến hạn', 'pend'], na: ['Trước khi áp dụng', 'na'] };
function Cell1({ c }) {
  if (!c) return <td />;
  const [l, k] = ST[c.st];
  return <td className="fin-dotc" title={`${l} · hạn ${c.due.split('-').reverse().join('/')}${c.at ? ` · nộp ${new Date(c.at).toLocaleDateString('vi-VN')}` : ''}`}><span className={`fin-dot ${k}`} /></td>;
}
function Tracking() {
  const [tid, setTid] = useState(null);
  const ov = useFetch(() => api.get('/fin-reports/tracking'), []);
  const one = useFetch(() => (tid ? api.get(`/fin-reports/tracking${qs({ template_id: tid, n: 12 })}`) : Promise.resolve(null)), [tid]);
  if (ov.loading) return <Loading />;
  if (ov.error) return <div className="card"><Empty>{ov.error}</Empty></div>;
  const { companies, rows } = ov.data;
  const cnt = { ontime: 0, late: 0, missing: 0, pending: 0, na: 0 };
  rows.forEach((r) => Object.values(r.cells).forEach((c) => { cnt[c.st]++; }));
  const legend = <div className="fin-legend">{Object.entries(ST).map(([k, [l, c]]) => <span key={k}><span className={`fin-dot ${c}`} />{l}</span>)}</div>;
  return (
    <>
      <div className="fin-kpis">
        <Kpi label="Đúng hạn" value={cnt.ontime} /><Kpi label="Nộp trễ" value={cnt.late} />
        <Kpi label="Chưa nộp – quá hạn" value={cnt.missing} /><Kpi label="Tỷ lệ nộp đúng hạn" value={pctTxt(pctOf(cnt.ontime, cnt.ontime + cnt.late + cnt.missing))} />
      </div>
      <div className="card fin-panel">
        <div className="fin-panel-h"><b>Tình hình nộp – kỳ gần nhất đã đến hạn của mỗi mẫu</b>{legend}</div>
        <div className="table-wrap"><table className="fin-track">
          <thead><tr><th>Mẫu báo cáo</th><th>Kỳ</th>{companies.map((c) => <th key={c.id} title={c.name}>{c.code || cut(c.name, 12)}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.template.id} className={`clickable ${tid === r.template.id ? 'sel' : ''}`} onClick={() => setTid(r.template.id)}>
              <td><b>{r.template.code}</b> <span className="muted">{cut(r.template.name, 40)}</span></td><td style={{ whiteSpace: 'nowrap' }}>{r.period.label}</td>
              {companies.map((c) => (r.cells[c.id] ? <Cell1 key={c.id} c={r.cells[c.id]} /> : <td key={c.id} className="fin-dotc muted" title="Không bắt buộc nộp">·</td>))}
            </tr>
          ))}</tbody>
        </table></div>
      </div>
      {tid && (
        <div className="card fin-panel">
          <div className="fin-panel-h"><b>{one.data ? `${one.data.template.code} – ${one.data.template.name}: 12 kỳ gần nhất` : 'Đang tải…'}</b><button type="button" className="link" onClick={() => setTid(null)}>Đóng</button></div>
          {one.data && <div className="table-wrap"><table className="fin-track">
            <thead><tr><th>Đơn vị</th>{[...one.data.periods].reverse().map((p) => <th key={p.key}>{p.label}</th>)}</tr></thead>
            <tbody>{one.data.companies.map((c) => <tr key={c.id}><td>{c.name}</td>{[...one.data.periods].reverse().map((p) => <Cell1 key={p.key} c={one.data.cells[c.id][p.key]} />)}</tr>)}</tbody>
          </table></div>}
        </div>
      )}
    </>
  );
}

/* =============================== MẪU BÁO CÁO =============================== */
function Templates() {
  const toast = useToast();
  const meta = useFetch(() => api.get('/fin-reports/meta'), []);
  const list = useFetch(() => api.get('/fin-reports/templates?all=1'), []);
  const [edit, setEdit] = useState(null);
  const open = async (t) => setEdit(t ? await api.get(`/fin-reports/templates/${t.id}`) : { code: '', name: '', freq: 'month', due_days: 3, kind: 'matrix', group_name: '', is_active: true, company_ids: [], accumulate: 'none', default_basis: 'period', columns: [], rows: [] });
  const del = async (t) => {
    if (!window.confirm(`Xóa mẫu ${t.code}? (Mẫu đã có dữ liệu sẽ chỉ bị ẩn)`)) return;
    try { const r = await api.del(`/fin-reports/templates/${t.id}`); toast(r.archived ? 'Mẫu đã có dữ liệu nên được ẩn đi' : 'Đã xóa'); list.reload(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="card">
      <div className="card-head"><h2>Mẫu báo cáo</h2><button type="button" className="btn" onClick={() => open(null)}><I n="plus" />Tạo mẫu từ file Excel</button></div>
      {list.loading ? <Loading /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mã</th><th>Tên báo cáo</th><th>Nhóm</th><th>Kỳ</th><th>Hạn nộp</th><th className="num">Dòng × cột</th><th className="num">Bản nộp</th><th /></tr></thead>
          <tbody>{list.data.map((t) => (
            <tr key={t.id} style={{ opacity: t.is_active ? 1 : 0.5 }}>
              <td><b>{t.code}</b></td><td>{t.name}{!t.is_active && ' (ẩn)'}</td><td className="muted">{t.group_name}</td><td>{FREQ[t.freq]}</td>
              <td>{t.due_note || `+${t.due_days} ngày sau kỳ`}<div className="muted" style={{ fontSize: 12 }}>{t.company_ids?.length ? `${t.company_ids.length} đơn vị phải nộp` : 'Tất cả đơn vị'}</div></td><td className="num">{t.row_count} × {t.col_count}</td><td className="num">{t.sub_count}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button type="button" className="link" title="Tải mẫu Excel trống" onClick={() => download(`/fin-reports/templates/${t.id}/xlsx`, `${t.code.replace(/[/\\]/g, '-')}.xlsx`)}><I n="excel" /></button>{' '}
                <button type="button" className="link" onClick={() => open(t)}><I n="edit" /></button>{' '}
                <button type="button" className="link" onClick={() => del(t)}><I n="trash" /></button>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <TemplateModal companies={meta.data?.companies || []} t={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}

function TemplateModal({ t, companies, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(t); const [sheets, setSheets] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const load = async (file) => {
    if (!file) return; setBusy(true);
    try { setSheets(await api.post('/fin-reports/templates/parse', { file: await fileToBase64(file), file_name: file.name })); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const useSheet = (s) => setF({ ...f, columns: s.columns, rows: s.rows, kind: f.id ? f.kind : s.kind, unit: s.unit || f.unit, code: f.code || s.code || '', name: f.name || (s.title || s.name || '').replace(/^báo cáo\s*/i, (m) => m) });
  const save = async () => {
    setBusy(true);
    const body = { ...f, due_days: Number(f.due_days) || 0, columns: f.columns, rows: f.rows };
    try { if (f.id) await api.put(`/fin-reports/templates/${f.id}`, body); else await api.post('/fin-reports/templates', body); onSaved(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={f.id ? `Sửa mẫu ${t.code}` : 'Tạo mẫu báo cáo mới'} onClose={onClose} wide
      footer={<><button type="button" className="btn btn-ghost" onClick={onClose}>Hủy</button><button type="button" className="btn" disabled={busy || !f.rows?.length} onClick={save}>Lưu mẫu</button></>}>
      <div className="grid grid-2">
        <Field label="Mã mẫu" required><input value={f.code} onChange={set('code')} placeholder="vd BMAMC-TC/M30" /></Field>
        <Field label="Tên báo cáo" required><input value={f.name} onChange={set('name')} /></Field>
        <Field label="Nhóm"><input value={f.group_name || ''} onChange={set('group_name')} placeholder="vd Báo cáo nhanh" /></Field>
        <Field label="Loại báo cáo"><select value={f.kind} onChange={set('kind')}><option value="matrix">Bảng chỉ tiêu (KH / TH / lũy kế)</option><option value="aging">Công nợ theo tuổi nợ</option><option value="list">Danh sách chi tiết</option><option value="statement">BCTC chuẩn (cột Kỳ này / Kỳ trước)</option></select></Field>
        <Field label="Tần suất nộp"><select value={f.freq} onChange={set('freq')}>{Object.entries(FREQ).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Hạn nộp (số ngày sau khi kết thúc kỳ)"><input type="number" min={0} value={f.due_days} onChange={set('due_days')} /></Field>
        <Field label="Ghi chú hạn nộp"><input value={f.due_note || ''} onChange={set('due_note')} placeholder="vd Ngày 03 tháng sau" /></Field>
        <Field label="Đơn vị tính"><input value={f.unit || ''} onChange={set('unit')} /></Field>
        <Field label="Loại chỉ tiêu" hint="Chỉ tiêu phát sinh (doanh thu, chi phí, lợi nhuận, dòng tiền) mới cộng dồn / trừ lũy kế được; số dư (tài sản, công nợ) thì không">
          <select value={f.accumulate || 'none'} onChange={set('accumulate')}><option value="none">Số dư / không quy đổi lũy kế</option><option value="flow">Chỉ tiêu phát sinh – tự quy đổi lũy kế ↔ trong kỳ</option></select></Field>
        {f.accumulate === 'flow' && <Field label="Các đơn vị thường nộp"><select value={f.default_basis || 'period'} onChange={set('default_basis')}><option value="ytd">Số lũy kế từ đầu năm (vd 9 tháng)</option><option value="period">Số riêng trong kỳ</option></select></Field>}
      </div>
      <Field label={`Đơn vị phải nộp (${f.company_ids?.length ? `${f.company_ids.length} đơn vị` : 'tất cả'}) – dùng cho theo dõi nộp`}>
        <div className="fin-comps">{companies.map((c) => {
          const on = (f.company_ids || []).includes(c.id);
          return <label key={c.id} className={on ? 'on' : ''}><input type="checkbox" checked={on} onChange={() => setF({ ...f, company_ids: on ? f.company_ids.filter((x) => x !== c.id) : [...(f.company_ids || []), c.id] })} />{c.name}</label>;
        })}</div>
      </Field>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0 12px' }}><input type="checkbox" checked={!!f.is_active} onChange={set('is_active')} style={{ width: 'auto' }} />Đang dùng</label>
      <label className={`fin-drop ${busy ? 'busy' : ''}`}>
        <input type="file" accept=".xlsx,.xls,.xlsm" hidden onChange={(e) => { load(e.target.files[0]); e.target.value = ''; }} />
        <I n="excel" size={24} /><div><b>{f.id ? 'Cập nhật cấu trúc từ file Excel (không bắt buộc)' : 'Chọn file Excel mẫu (trống hoặc đã điền)'}</b><small>Hệ thống tự đọc dòng tiêu đề, cột chỉ tiêu, mã số…</small></div>
      </label>
      {sheets && <div className="fin-sheets">{sheets.map((s) => <button key={s.index} type="button" className="btn btn-ghost btn-sm" onClick={() => useSheet(s)}>{s.name} ({s.rows.length} dòng)</button>)}</div>}
      {f.rows?.length > 0 && (
        <div className="fin-prevtpl">
          <div className="muted" style={{ margin: '10px 0 6px' }}>Cấu trúc: {f.rows.length} dòng · Cột: {f.columns.map((c) => c.label).join(' | ')}</div>
          <div className="table-wrap" style={{ maxHeight: 240 }}><table className="fin-table"><tbody>{f.rows.slice(0, 60).map((r) => <tr key={r.key} className={`lv${Math.min(r.level || 0, 3)}`}><td className="muted">{r.tt || r.code}</td><td style={{ paddingLeft: 8 + (r.level || 0) * 14 }}>{r.label}</td></tr>)}</tbody></table></div>
        </div>
      )}
    </Modal>
  );
}
