import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid, PieChart, Pie, Cell, LineChart, Line } from 'recharts';
import { ZoomCard, Chips, FilterBar, addM } from '../../components/DashKit';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Modal, Badge, useToast } from '../../components/ui';
import { fmtDate } from '../../constants';
import I from '../../components/Icon';

const C0 = ['#302e6d', '#d4382c', '#2f80ed', '#16a34a', '#f59e0b', '#8b5cf6', '#0ea5e9', '#ec4899', '#64748b', '#14b8a6'];
// màu đầu tiên theo màu chủ đạo của người dùng
const C = new Proxy(C0, { get: (a, k) => (k === '0' ? (getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || a[0]) : a[k]) });
const VND = (n) => (Number(n) || 0).toLocaleString('vi-VN');
const tr = (n) => `${(Number(n || 0) / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
const ST = { active: 'Đang làm', official: 'Chính thức', probation: 'Thử việc', maternity: 'Thai sản', resigned: 'Đã nghỉ', suspended: 'Tạm nghỉ' };
const GD = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const mLabel = (m) => `T${Number(m.slice(5))}/${m.slice(2, 4)}`;
// biểu đồ bấm vào thì lọc cả dashboard (lọc chéo) thay vì mở danh sách
const XF = { company: 'company_id', dept: 'department_id' };

/* ---------- Danh mục chỉ số / biểu đồ ---------- */
// kpi: [id, nhãn, (data) => giá trị, metric drill, tone, gợi ý]
const KPI = {
  total: ['Tổng nhân sự', (d) => d.kpi.total, 'total'],
  new_month: ['Nhân sự mới trong tháng', (d) => d.kpi.new_month, 'new_month', 'green'],
  new_year: ['Nhân sự mới trong năm', (d) => d.kpi.new_year, 'new_year', 'green'],
  resign_month: ['Nghỉ việc trong tháng', (d) => d.kpi.resign_month, 'resign_month', 'red'],
  resign_year: ['Nghỉ việc trong năm', (d) => d.kpi.resign_year, 'resign_year', 'red'],
  turnover: ['Tỷ lệ nghỉ việc năm', (d) => `${d.kpi.turnover}%`, 'resign_year', 'red'],
  avg_age: ['Tuổi bình quân', (d) => d.kpi.avg_age ?? '—', 'total'],
  avg_years: ['Thâm niên bình quân (năm)', (d) => d.kpi.avg_years ?? '—', 'total'],
  female: ['Tỷ lệ nữ', (d) => (d.kpi.total ? `${Math.round((d.kpi.female / d.kpi.total) * 100)}%` : '—'), 'female'],
  probation: ['Đang thử việc', (d) => d.kpi.probation, 'probation', 'amber'],
  maternity: ['Nghỉ thai sản', (d) => d.kpi.maternity, 'maternity'],
  onboarding: ['Mới vào < 3 tháng', (d) => d.kpi.onboarding, 'onboarding'],
  no_contract: ['Chưa có hợp đồng', (d) => d.kpi.no_contract, 'no_contract', 'red'],
  contract_30: ['HĐ hết hạn trong 30 ngày', (d) => d.kpi.contract_30, 'contract_30', 'red'],
  contract_60: ['HĐ hết hạn trong 60 ngày', (d) => d.kpi.contract_60, 'contract_60', 'amber'],
  contract_expired: ['HĐ đã quá hạn', (d) => d.kpi.contract_expired, 'contract_expired', 'red'],
  probation_end: ['Hết thử việc trong 15 ngày', (d) => d.kpi.probation_end, 'probation_end', 'amber'],
  birthday: ['Sinh nhật trong tháng', (d) => d.kpi.birthday, 'birthday'],
  cccd_exp: ['CCCD sắp / đã hết hạn', (d) => d.kpi.cccd_exp, 'cccd_exp', 'amber'],
  no_birth: ['Thiếu ngày sinh', (d) => d.kpi.no_birth, 'no_birth'],
  att_present: ['Lượt đi làm trong tháng', (d) => VND(d.att.present), null],
  att_late: ['Lượt đi muộn trong tháng', (d) => VND(d.att.late), null, 'amber'],
  att_absent: ['Vắng / không lương', (d) => VND(d.att.absent), null, 'red'],
  pay_net: ['Thực lĩnh kỳ gần nhất', (d) => (d.pay.length ? tr(d.pay[d.pay.length - 1].net) : '—'), null],
  pay_cost: ['Chi phí lương công ty', (d) => (d.pay.length ? tr(d.pay[d.pay.length - 1].cost) : '—'), null],
  pay_avg: ['Thu nhập bình quân / người', (d) => (d.pay.length ? tr(d.pay[d.pay.length - 1].avg_gross) : '—'), null],
};
// chart: [id, tiêu đề, kiểu, (d)=>data, metric drill, các series]
const CHART = {
  trend_head: ['Quân số theo tháng', 'line', (d) => d.trend.map((r) => ({ ...r, name: mLabel(r.month), key: r.month })), null, [['headcount', 'Quân số']]],
  trend_move: ['Vào mới & nghỉ việc theo tháng', 'bar', (d) => d.trend.map((r) => ({ ...r, name: mLabel(r.month), key: r.month })), { joined: 'joined', left_count: 'left' }, [['joined', 'Vào mới'], ['left_count', 'Nghỉ việc']]],
  company: ['Nhân sự theo công ty', 'hbar', (d) => d.byCompany.map((r) => ({ ...r, name: r.label })), 'company', [['n', 'Nhân sự']]],
  company_move: ['Vào / nghỉ trong năm theo công ty', 'hbar', (d) => d.byCompany.filter((r) => r.joined || r.left_count).map((r) => ({ ...r, name: r.label })), { joined: 'company_join', left_count: 'company_left' }, [['joined', 'Vào mới'], ['left_count', 'Nghỉ việc']]],
  dept: ['Top 20 phòng ban đông nhất', 'hbar', (d) => d.byDept.map((r) => ({ ...r, name: r.label })), 'dept', [['n', 'Nhân sự']]],
  status: ['Trạng thái làm việc', 'pie', (d) => d.status, 'status'],
  age: ['Độ tuổi', 'bar', (d) => d.ages.map((r) => ({ ...r, name: r.label })), 'age', [['n', 'Nhân sự']]],
  gender: ['Giới tính', 'pie', (d) => d.gender, 'gender'],
  seniority: ['Thâm niên', 'bar', (d) => d.seniority.map((r) => ({ ...r, name: r.label })), 'seniority', [['n', 'Nhân sự']]],
  edu: ['Trình độ đào tạo', 'hbar', (d) => d.edu.slice(0, 12).map((r) => ({ ...r, name: r.label })), 'edu', [['n', 'Nhân sự']]],
  emp_type: ['Loại hình lao động', 'pie', (d) => d.empType, 'emp_type'],
  location: ['Địa bàn làm việc', 'hbar', (d) => d.location.slice(0, 12).map((r) => ({ ...r, name: r.label })), 'location', [['n', 'Nhân sự']]],
  contract: ['Loại hợp đồng đang hiệu lực', 'pie', (d) => d.contracts, 'contract'],
  reasons: ['Lý do nghỉ việc trong năm', 'hbar', (d) => d.reasons.map((r) => ({ ...r, name: r.label })), 'reason', [['n', 'Người']]],
  pay_trend: ['Quỹ lương theo tháng (triệu đồng)', 'bar', (d) => d.pay.map((r) => ({ name: mLabel(r.month), gross: Math.round(r.gross / 1e6), net: Math.round(r.net / 1e6), cost: Math.round(r.cost / 1e6) })), null, [['gross', 'Tổng thu nhập'], ['net', 'Thực lĩnh'], ['cost', 'Chi phí công ty']]],
};
const TABS = [
  ['overview', 'Tổng quan', ['total', 'new_month', 'new_year', 'resign_month', 'resign_year', 'turnover', 'avg_age', 'avg_years'], ['company', 'trend_head', 'status']],
  ['movement', 'Biến động', ['new_month', 'new_year', 'resign_month', 'resign_year', 'turnover', 'onboarding', 'probation'], ['trend_move', 'company_move', 'reasons']],
  ['structure', 'Cơ cấu – độ tuổi', ['total', 'avg_age', 'female', 'avg_years'], ['age', 'gender', 'seniority', 'edu', 'emp_type', 'dept', 'location']],
  ['alerts', 'Hợp đồng & cảnh báo', ['no_contract', 'contract_30', 'contract_60', 'contract_expired', 'probation_end', 'birthday', 'cccd_exp', 'no_birth'], ['contract']],
  ['payatt', 'Lương & chấm công', ['att_present', 'att_late', 'att_absent', 'pay_net', 'pay_cost', 'pay_avg'], ['pay_trend']],
];
const defaults = () => Object.fromEntries(TABS.map(([k, , kp, ch]) => [k, [...kp, ...ch]]));

/* ---------- Danh sách chi tiết khi bấm ---------- */
function Drill({ q, title, onClose }) {
  const { data, loading } = useFetch(() => api.get('/hrm/dash/list' + qs(q)), [JSON.stringify(q)]);
  const [s, setS] = useState('');
  const rows = (data || []).filter((r) => !s || `${r.full_name} ${r.employee_code} ${r.department_name} ${r.company_name}`.toLowerCase().includes(s.toLowerCase()));
  const csv = () => {
    const head = ['Mã NV', 'Họ tên', 'Công ty', 'Phòng ban', 'Chức danh', 'Trạng thái', 'Ngày sinh', 'Ngày vào', 'Ngày nghỉ', 'Lý do nghỉ', 'Hợp đồng', 'Hết hạn HĐ'];
    const body = rows.map((r) => [r.employee_code, r.full_name, r.company_name, r.department_name, r.position, (ST[r.status] || r.status), fmtDate(r.birth_date), fmtDate(r.start_date), fmtDate(r.resign_date), r.resign_reason, r.contract_type, fmtDate(r.contract_end)]);
    const txt = '﻿' + [head, ...body].map((l) => l.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = `${title}.csv`; a.click();
  };
  return (
    <Modal wide title={`${title}${data ? ` (${rows.length})` : ''}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={csv} disabled={!rows.length}><I n="download" />Xuất danh sách</button><button className="btn right" onClick={onClose}>Đóng</button></>}>
      <input placeholder="Tìm trong danh sách…" value={s} onChange={(e) => setS(e.target.value)} style={{ marginBottom: 8 }} />
      {loading ? <Loading /> : !rows.length ? <Empty>Không có nhân sự</Empty> : (
        <div className="table-wrap" style={{ maxHeight: '60vh' }}><table>
          <thead><tr><th>Nhân sự</th><th>Công ty · Phòng ban</th><th>Trạng thái</th><th>Tuổi</th><th>Ngày vào</th><th>Nghỉ việc</th><th>Hợp đồng</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><Link to={`/hrm/employees/${r.id}`} onClick={onClose}><b>{r.full_name}</b></Link><br /><small className="muted">{r.employee_code}{r.position ? ` · ${r.position}` : ''}</small></td>
              <td><small>{r.company_name}<br />{r.department_name}</small></td>
              <td><Badge color={r.status === 'resigned' ? 'red' : r.status === 'probation' ? 'amber' : 'green'}>{(ST[r.status] || r.status)}</Badge></td>
              <td>{r.age ?? ''}{GD[r.gender] ? <small className="muted"> · {GD[r.gender]}</small> : ''}</td>
              <td className="nowrap">{fmtDate(r.start_date)}</td>
              <td><small>{fmtDate(r.resign_date)}{r.resign_reason ? ` – ${r.resign_reason}` : ''}</small></td>
              <td><small>{r.contract_type}{r.contract_end ? ` · hết ${fmtDate(r.contract_end)}` : ''}</small></td>
            </tr>))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

/* ---------- Ô chỉ số & biểu đồ ---------- */
function KpiCard({ id, d, onDrill }) {
  const [label, fn, metric, tone] = KPI[id];
  return (
    <div className={`stat ${metric ? 'clickable' : ''}`} onClick={() => metric && onDrill({ metric }, label)} title={metric ? 'Bấm để xem danh sách' : ''}
      style={{ cursor: metric ? 'pointer' : 'default', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px' }}>
      <div className="muted" style={{ fontSize: 13 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 700, color: tone === 'red' ? 'var(--red)' : tone === 'green' ? 'var(--green)' : tone === 'amber' ? 'var(--amber)' : 'var(--primary)' }}>{fn(d)}</div>
      {metric && <small className="muted">Xem chi tiết ›</small>}
    </div>
  );
}
function ChartCard({ id, d, onDrill, onFilter, sel }) {
  const [title, type, fn, metric, series0] = CHART[id];
  const data = fn(d);
  const yoy = d.range?.cmp === 'yoy' && /^trend_/.test(id);
  const series = yoy ? series0.flatMap(([k, l]) => [[k, l], [`${k === 'left_count' ? 'left' : k}_prev`, `${l} (năm trước)`, true]]) : series0;
  const xf = XF[metric];
  const drill = (row, sKey) => {
    if (!row) return;
    if (xf) return onFilter({ [xf]: row.key == null ? '' : String(row.key) }, row.name || row.label);
    if (id === 'trend_head' && row.key) return onFilter({ month: row.key, year: row.key.slice(0, 4) });
    if (!metric) return;
    const base = sKey === 'left_prev' ? 'left_count' : sKey.replace(/_prev$/, '');
    const m = typeof metric === 'string' ? metric : metric[base];
    if (!m) return;
    const key = /_prev$/.test(sKey) ? addM(row.key, -12) : (row.key ?? '');
    onDrill({ metric: m, key }, `${title}: ${/_prev$/.test(sKey) ? mLabel(key) : (row.name || row.label)}${typeof metric === 'object' ? ` – ${series0.find(([k]) => k === base)?.[1]}` : ''}`);
  };
  const total = data.reduce((a, r) => a + (Number(r.n) || 0), 0);
  const fmtTip = (v, n, p) => (p?.dataKey === 'n' && total ? [`${VND(v)} (${Math.round((v / total) * 1000) / 10}%)`, n] : [VND(v), n]);
  const h = type === 'hbar' ? Math.max(220, data.length * 30 + 40) : 260;
  const hint = xf ? 'bấm để lọc cả dashboard' : id === 'trend_head' ? 'bấm tháng để xem số liệu tháng đó' : metric ? 'bấm để xem danh sách' : null;
  const fill = (k, i, prev) => (prev ? '#b8c0d6' : C[Math.max(0, series0.findIndex(([x]) => x === k))]);
  const bars = (layout) => series.map(([k, l, prev], i) => (
    <Bar key={k} dataKey={k} name={l} fill={fill(k, i, prev)} fillOpacity={prev ? 0.8 : 1} cursor="pointer" onClick={(row) => drill(row.payload || row, k)} radius={layout === 'v' ? [0, 3, 3, 0] : [3, 3, 0, 0]}>
      {xf && data.map((r) => <Cell key={r.key ?? 'none'} fillOpacity={sel && String(r.key) !== String(sel) ? 0.35 : 1} />)}
    </Bar>
  ));
  return (
    <ZoomCard title={title} hint={hint} height={h}
      render={data.length ? (H) => (
        type === 'pie' ? (
          <PieChart>
            <Pie data={data} dataKey="n" nameKey="label" outerRadius={H * 0.36} innerRadius={H * 0.17} label={({ label, n }) => `${label}: ${n}`} onClick={(e) => drill(e.payload?.payload || e.payload || e, 'n')} style={{ cursor: 'pointer' }}>
              {data.map((_, i) => <Cell key={i} fill={C[i % C.length]} />)}
            </Pie><Tooltip formatter={fmtTip} />
          </PieChart>
        ) : type === 'line' ? (
          <LineChart data={data} style={{ cursor: 'pointer' }} onClick={(e) => e?.activePayload && drill(e.activePayload[0].payload, series[0][0])}>
            <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip formatter={fmtTip} />{series.length > 1 && <Legend />}
            {series.map(([k, l, prev], i) => <Line key={k} dataKey={k} name={l} stroke={prev ? '#9aa3bd' : C[i]} strokeDasharray={prev ? '5 4' : undefined} strokeWidth={2} />)}</LineChart>
        ) : type === 'hbar' ? (
          <BarChart data={data} layout="vertical" margin={{ left: 10 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={230} tick={{ fontSize: 12 }} /><Tooltip formatter={fmtTip} />{series.length > 1 && <Legend />}
            {bars('v')}</BarChart>
        ) : (
          <BarChart data={data}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip formatter={fmtTip} />{series.length > 1 && <Legend />}
            {bars('h')}</BarChart>
        )
      ) : null}>
      <Empty>Chưa có dữ liệu</Empty>
    </ZoomCard>
  );
}

/* ---------- Cấu hình hiển thị ---------- */
function ConfigModal({ cfg, onClose, onSave, isAdmin }) {
  const [c, setC] = useState(JSON.parse(JSON.stringify(cfg)));
  const [tab, setTab] = useState(TABS[0][0]);
  const list = c[tab] || [];
  const toggle = (id) => setC({ ...c, [tab]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] });
  const move = (id, dir) => { const a = [...list]; const i = a.indexOf(id); const j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setC({ ...c, [tab]: a }); };
  const Item = ({ id, label }) => (
    <div className="check-row">
      <label className="row" style={{ flex: 1, minWidth: 0 }}><input type="checkbox" checked={list.includes(id)} onChange={() => toggle(id)} />{label}</label>
      {list.includes(id) && <><button className="icon-btn" onClick={() => move(id, -1)}><I n="up" /></button><button className="icon-btn" onClick={() => move(id, 1)}><I n="arrow-down" /></button></>}
    </div>
  );
  return (
    <Modal wide title="Cấu hình dashboard" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={() => setC(defaults())}>Khôi phục mặc định</button>
        {isAdmin && <button className="btn btn-ghost" onClick={() => onSave(c, true)}>Lưu làm mặc định cho mọi người</button>}
        <button className="btn right" onClick={() => onSave(c, false)}>Lưu cho tôi</button></>}>
      <div className="tabs" style={{ marginTop: 0 }}>{TABS.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="m-stack" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 20 }}>
        <div><h3>Chỉ số (ô số)</h3>{Object.entries(KPI).map(([id, [l]]) => <Item key={id} id={id} label={l} />)}</div>
        <div><h3>Biểu đồ</h3>{Object.entries(CHART).map(([id, [l]]) => <Item key={id} id={id} label={l} />)}
          <small className="muted">Đã chọn hiện theo thứ tự (nút mũi tên lên / xuống). Mỗi dashboard tự chọn chỉ số / biểu đồ muốn xem.</small></div>
      </div>
    </Modal>
  );
}

export default function HrDashboard() {
  const { user } = useAuth();
  const toast = useToast();
  const now = new Date();
  const thisM = now.toISOString().slice(0, 7);
  const [f, setF] = useState({ year: String(now.getFullYear()), month: thisM, company_id: '', department_id: '', from: '', to: '', cmp: '', rq: 'y' });
  const [names, setNames] = useState({});
  const [tab, setTab] = useState('overview');
  const [drill, setDrill] = useState(null);
  const [cfgOpen, setCfgOpen] = useState(false);
  const qf = { ...f, rq: undefined };
  const { data: d, loading, error } = useFetch(() => api.get('/hrm/dash/data' + qs(qf)), [JSON.stringify(qf)]);
  const conf = useFetch(() => api.get('/hrm/dash/config'), []);
  const companies = useFetch(() => api.get('/companies'), []);
  const depts = useFetch(() => api.get('/departments' + qs({ company_id: f.company_id })), [f.company_id]);
  const cfg = useMemo(() => ({ ...defaults(), ...(conf.data?.tabs || {}) }), [conf.data]);
  const items = cfg[tab] || [];
  const onDrill = (q, title) => setDrill({ q: { ...qf, ...q }, title });
  const onFilter = (patch, label) => {
    const k = Object.keys(patch)[0];
    if (k === 'department_id' || k === 'company_id') {
      const off = patch[k] && f[k] === patch[k];
      setNames({ ...names, [`${k}:${patch[k]}`]: label });
      setF({ ...f, [k]: off ? '' : patch[k], ...(k === 'company_id' ? { department_id: '' } : {}) });
    } else setF({ ...f, ...patch });
  };
  const quick = (k) => {
    const y = now.getFullYear();
    const r = { y: ['', ''], ly: [`${y - 1}-01`, `${y - 1}-12`], 12: [addM(thisM, -11), thisM], 24: [addM(thisM, -23), thisM], 36: [addM(thisM, -35), thisM] }[k];
    setF({ ...f, rq: k, from: r[0], to: r[1], ...(k === 'y' ? { year: String(y) } : {}) });
  };
  const save = async (c, asDefault) => {
    try { await api.put(`/hrm/dash/config${asDefault ? '?default=1' : ''}`, { tabs: c }); toast('Đã lưu cấu hình'); setCfgOpen(false); conf.reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const years = [0, 1, 2, 3, 4].map((i) => String(now.getFullYear() - i));
  const coName = (id) => names[`company_id:${id}`] || (companies.data || []).find((c) => String(c.id) === String(id))?.name || id;
  const dpName = (id) => names[`department_id:${id}`] || (depts.data || []).find((x) => String(x.id) === String(id))?.name || id;
  return (
    <>
      <div className="page-head">
        <div><h1>Báo cáo nhân sự</h1><div className="sub">Bấm vào chỉ số / cột / phần biểu đồ để lọc hoặc xem danh sách chi tiết · ⤢ để phóng to</div></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })} style={{ width: 220 }}><option value="">Toàn tập đoàn</option>{(companies.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })} style={{ width: 200 }}><option value="">Tất cả phòng ban</option>{(depts.data || []).map((x) => <option key={x.id} value={x.id}>{x.name}{!f.company_id ? ` · ${x.company_code || ''}` : ''}</option>)}</select>
          <select style={{ width: 110 }} value={f.year} onChange={(e) => setF({ ...f, year: e.target.value, month: `${e.target.value}-${f.month.slice(5)}`, ...(f.rq === 'y' ? {} : {}) })}>{years.map((y) => <option key={y} value={y}>Năm {y}</option>)}</select>
          <input type="month" style={{ width: 160 }} value={f.month} title="Tháng tính các chỉ số 'trong tháng'" onChange={(e) => setF({ ...f, month: e.target.value, year: e.target.value.slice(0, 4) })} />
          <button className="btn btn-ghost nowrap" onClick={() => setCfgOpen(true)}><I n="settings" />Cấu hình</button>
        </div>
      </div>
      <div className="fin-fbar">
        <span className="muted" style={{ fontSize: 13 }}>Biểu đồ theo tháng:</span>
        <Chips value={f.rq} onPick={quick} items={[['y', `Năm ${f.year}`], ['12', '12 tháng gần nhất'], ['24', '24 tháng'], ['36', '36 tháng'], ['ly', 'Năm trước']]} />
        <span className="dk-dates"><input type="month" value={d?.range?.from || ''} onChange={(e) => setF({ ...f, rq: '', from: e.target.value, to: f.to || thisM })} />→<input type="month" value={d?.range?.to || ''} onChange={(e) => setF({ ...f, rq: '', to: e.target.value, from: f.from || d?.range?.from })} /></span>
        <label className="row" style={{ gap: 4, fontSize: 13 }}><input type="checkbox" checked={f.cmp === 'yoy'} onChange={(e) => setF({ ...f, cmp: e.target.checked ? 'yoy' : '' })} />So cùng kỳ năm trước</label>
        {loading && d && <small className="muted">đang tải…</small>}
      </div>
      <FilterBar list={[
        f.company_id && ['Công ty', coName(f.company_id), () => setF({ ...f, company_id: '', department_id: '' })],
        f.department_id && ['Phòng ban', dpName(f.department_id), () => setF({ ...f, department_id: '' })],
        f.month !== thisM && ['Tháng', `${f.month.slice(5)}/${f.month.slice(0, 4)}`, () => setF({ ...f, month: thisM, year: thisM.slice(0, 4) })],
      ]} />
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      {error && <div className="error">{error}</div>}
      {loading && !d ? <Loading /> : d && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(190px, 100%), 1fr))', gap: 12, marginBottom: 14 }}>
            {items.filter((id) => KPI[id]).map((id) => <KpiCard key={id} id={id} d={d} onDrill={onDrill} />)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(480px, 100%), 1fr))', gap: 14 }}>
            {items.filter((id) => CHART[id]).map((id) => <ChartCard key={id} id={id} d={d} onDrill={onDrill} onFilter={onFilter} sel={XF[CHART[id][3]] ? f[XF[CHART[id][3]]] : null} />)}
          </div>
          {!items.length && <Empty>Dashboard trống — bấm Cấu hình để chọn chỉ số muốn xem</Empty>}
        </>
      )}
      {drill && <Drill q={drill.q} title={drill.title} onClose={() => setDrill(null)} />}
      {cfgOpen && <ConfigModal cfg={cfg} isAdmin={user.role === 'admin'} onClose={() => setCfgOpen(false)} onSave={save} />}
    </>
  );
}
