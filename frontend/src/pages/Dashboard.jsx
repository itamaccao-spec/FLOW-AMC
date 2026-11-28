import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell, ReferenceLine } from 'recharts';
import { api, qs } from '../api';
import { useAuth } from '../auth';
import { useFetch, Stat, Loading, StatusBadge, Empty, Progress, Badge, Modal } from '../components/ui';
import { REPORT_STATUS, REPORT_TYPES, fmtDate } from '../constants';
import { ZoomCard, Chips, FilterBar, Delta, ymd, addD, dmy, DashNav, StickyBar } from '../components/DashKit';

const PRI = () => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#4a47a6';
const TASK_PIE = [['todo', 'Chưa bắt đầu', '#94a3b8'], ['in_progress', 'Đang làm', '#2f80ed'], ['review', 'Chờ nghiệm thu', '#f5a524'], ['done', 'Hoàn thành', '#16a34a']];

/** Bảng ai đã nộp / chưa nộp trong một ngày */
function DayDetail({ q, onClose }) {
  const { data, loading } = useFetch(() => api.get('/dashboard/day-detail' + qs(q)), [JSON.stringify(q)]);
  const [tab, setTab] = useState('missing');
  const items = data?.items || [];
  const isSub = (r) => r.report_id && r.status !== 'draft';
  const groups = { missing: items.filter((r) => !isSub(r)), late: items.filter((r) => isSub(r) && r.is_late), done: items.filter(isSub) };
  const rows = groups[tab];
  return (
    <Modal wide title={`Báo cáo ngày ${dmy(q.date)}${q.label ? ` – ${q.label}` : ''}`} onClose={onClose}>
      <Chips value={tab} onPick={setTab} items={[['missing', `Chưa nộp (${groups.missing.length})`], ['late', `Nộp muộn (${groups.late.length})`], ['done', `Đã nộp (${groups.done.length})`]]} />
      {loading ? <Loading /> : !rows.length ? <Empty>Không có ai</Empty> : (
        <div className="table-wrap" style={{ maxHeight: '60vh', marginTop: 10 }}><table>
          <thead><tr><th>Nhân sự</th><th>Phòng ban</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td><b>{r.full_name}</b>{r.position && <><br /><small className="muted">{r.position}</small></>}</td>
              <td><small>{r.department_name}<br />{r.company_name}</small></td>
              <td>{isSub(r) ? <><StatusBadge map={REPORT_STATUS} value={r.status} />{r.is_late && <Badge color="amber">Muộn</Badge>}</> : <Badge color="red">{r.report_id ? 'Bản nháp' : 'Chưa lập'}</Badge>}</td>
              <td>{r.report_id && <Link to={`/reports/${r.report_id}`} onClick={onClose}>Xem →</Link>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}


function MyReportCard({ type, period, report }) {
  const nav = useNavigate();
  return (
    <div className="stat">
      <div className="stat-label">{REPORT_TYPES[type]}</div>
      <div className="dk-mine-p">{period.label}</div>
      <div className="row">
        {report ? <StatusBadge map={REPORT_STATUS} value={report.status} /> : <Badge color="red">Chưa lập</Badge>}
        <button className="btn btn-sm right" onClick={() => nav(report ? `/reports/${report.id}` : `/reports/new?type=${type}`)}>
          {report ? 'Xem' : 'Lập báo cáo'}
        </button>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ range: '14', from: '', to: '', day: '', company_id: '', department_id: '' });
  const [detail, setDetail] = useState(null);
  const query = { from: f.from, to: f.to, day: f.day, company_id: f.company_id, department_id: f.department_id };
  const { data, loading, error } = useFetch(() => api.get('/dashboard' + qs(query)), [JSON.stringify(query)]);
  const big = ['admin', 'group_director'].includes(user.role);
  const canDept = big || user.role === 'company_director';
  const comps = useFetch(() => (big ? api.get('/companies') : Promise.resolve([])), [big]);
  const depts = useFetch(() => (canDept ? api.get('/departments' + qs({ company_id: big ? f.company_id : user.company_id })) : Promise.resolve([])), [canDept, f.company_id]);
  if (loading && !data) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const { personal, periods, management: m } = data;
  const today = data.date;
  const quick = (k) => {
    const end = k === 'lm' ? ymd(new Date(new Date(`${today.slice(0, 8)}01T00:00:00`).getTime() - 864e5)) : today;
    const start = k === 'tm' ? `${today.slice(0, 8)}01` : k === 'lm' ? `${end.slice(0, 8)}01` : addD(end, -(Number(k) - 1));
    setF({ ...f, range: k, from: start, to: end, day: '' });
  };
  const set = (patch) => setF({ ...f, ...patch });
  const coName = (id) => (comps.data || []).find((c) => String(c.id) === String(id))?.name || id;
  const dpName = (id) => (depts.data || []).find((d) => String(d.id) === String(id))?.name || m?.byDepartment.find((d) => String(d.id) === String(id))?.department_name || id;
  const rg = m?.range;
  const trend = m ? m.trend.map((t) => ({ ...t, label: fmtDate(t.date).slice(0, 5), ontime: t.submitted - t.late })) : [];
  const deptChart = m ? m.byDepartment.map((d) => ({ ...d, name: d.department_name })) : [];
  const ts = m?.taskStats || {};
  const taskPie = TASK_PIE.map(([k, l, c]) => ({ key: k, name: l, value: Number(ts[k]) || 0, fill: c })).filter((x) => x.value);
  const dayLabel = rg && rg.day === today ? 'hôm nay' : rg ? dmy(rg.day) : '';
  const tip = (v, n, p) => (p.dataKey === 'rate' ? [`${v}%`, n] : [v, n]);

  return (
    <>
      {m && <DashNav />}
      <div className="page-head">
        <div>
          <h1>Xin chào, {user.full_name}</h1>
          <div className="sub">Hôm nay {fmtDate(data.date)} · {user.role_label}</div>
        </div>
      </div>

      <div className="grid grid-4 dk-mine">
        <MyReportCard type="daily" period={periods.day} report={personal.reports.daily} />
        <MyReportCard type="weekly" period={periods.week} report={personal.reports.weekly} />
        <MyReportCard type="monthly" period={periods.month} report={personal.reports.monthly} />
        <Link to="/tasks" className="stat" style={{ color: 'inherit', textDecoration: 'none' }}>
          <div className="stat-label">Đầu việc của tôi</div>
          <div className="stat-value">{personal.tasks.open}</div>
          <div className="stat-sub">
            {personal.tasks.overdue > 0 && <span className="overdue">{personal.tasks.overdue} quá hạn · </span>}
            {personal.tasks.review} chờ nghiệm thu · {personal.tasks.done_month} xong trong tháng
          </div>
        </Link>
      </div>

      {m && (
        <>
          <div className="dk-section"><h2>Tình hình đơn vị</h2>{loading && <small className="muted">đang tải…</small>}</div>
          <StickyBar>
            <Chips value={f.range} onPick={quick} items={[['7', '7 ngày'], ['14', '14 ngày'], ['30', '30 ngày'], ['tm', 'Tháng này'], ['lm', 'Tháng trước']]} />
            <span className="dk-dates"><input type="date" value={rg.from} max={rg.to} onChange={(e) => set({ range: '', from: e.target.value, day: '' })} />→<input type="date" value={rg.to} max={today} onChange={(e) => set({ range: '', to: e.target.value, day: '' })} /></span>
            <span className="dk-sp" />
            {big && <select value={f.company_id} onChange={(e) => set({ company_id: e.target.value, department_id: '' })}><option value="">Tất cả công ty</option>{(comps.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            {canDept && <select value={f.department_id} onChange={(e) => set({ department_id: e.target.value })}><option value="">Tất cả phòng ban</option>{(depts.data || []).map((d) => <option key={d.id} value={d.id}>{d.name}{big && !f.company_id ? ` · ${d.company_code || ''}` : ''}</option>)}</select>}
          </StickyBar>
          <FilterBar list={[
            f.day && ['Ngày', dmy(f.day), () => set({ day: '' })],
            f.company_id && ['Công ty', coName(f.company_id), () => set({ company_id: '', department_id: '' })],
            f.department_id && ['Phòng ban', dpName(f.department_id), () => set({ department_id: '' })],
          ]} />
          <div className="grid grid-4">
            <div className="clickable" onClick={() => setDetail({ date: rg.day })} title="Bấm để xem ai chưa nộp">
              <Stat label={`Đã nộp báo cáo ${dayLabel}`} value={`${m.today.submitted}/${m.today.members}`}
                sub={`${m.today.members ? Math.round((m.today.submitted / m.today.members) * 100) : 0}% · ${m.today.late} nộp muộn · xem chi tiết ›`}
                tone={m.today.submitted >= m.today.members ? 'green' : 'amber'} />
            </div>
            <Stat label={`Tỷ lệ nộp ${rg.days} ngày (${dmy(rg.from).slice(0, 5)}–${dmy(rg.to).slice(0, 5)})`} value={`${rg.rate}%`}
              sub={<>{rg.submitted} báo cáo · {rg.late} muộn {rg.prev.submitted ? <> · <Delta cur={rg.submitted} prev={rg.prev.submitted} /> so kỳ trước</> : ''}</>}
              tone={rg.rate >= 90 ? 'green' : rg.rate >= 70 ? 'amber' : 'red'} />
            <Link to="/reports?tab=pending" style={{ textDecoration: 'none', color: 'inherit' }}>
              <Stat label="Báo cáo chờ tôi duyệt" value={m.pendingReview} tone={m.pendingReview ? 'amber' : 'green'} sub="Bấm để duyệt" />
            </Link>
            {user.role === 'manager'
              ? <Link to="/tasks?scope=all&overdue=1" style={{ textDecoration: 'none', color: 'inherit' }}>
                  <Stat label="Đầu việc quá hạn" value={ts.overdue} tone={ts.overdue ? 'red' : 'green'} sub={`${ts.in_progress} đang làm · ${ts.review} chờ nghiệm thu`} />
                </Link>
              : <Link to="/dept-reports?status=submitted" style={{ textDecoration: 'none', color: 'inherit' }}>
                  <Stat label="Báo cáo phòng chờ cho ý kiến" value={m.pendingDeptReports} tone={m.pendingDeptReports ? 'amber' : 'green'} />
                </Link>}
          </div>

          <div className="grid grid-2 mt">
            <ZoomCard title="Báo cáo ngày đã nộp & tỷ lệ nộp" hint="bấm vào một ngày để xem chi tiết"
              render={() => (
                <ComposedChart data={trend} style={{ cursor: 'pointer' }} onClick={(e) => e?.activePayload && set({ day: e.activePayload[0].payload.date })}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" fontSize={11} interval="preserveStartEnd" />
                  <YAxis yAxisId="n" allowDecimals={false} fontSize={11} />
                  <YAxis yAxisId="r" orientation="right" unit="%" domain={[0, 100]} fontSize={11} width={40} />
                  <Tooltip formatter={tip} labelFormatter={(l, p) => (p?.[0] ? `${dmy(p[0].payload.date)} · ${p[0].payload.members} người phải nộp` : l)} />
                  <Legend />
                  {rg.day && <ReferenceLine yAxisId="n" x={trend.find((t) => t.date === rg.day)?.label} stroke="#d4382c" strokeDasharray="4 3" />}
                  <Bar yAxisId="n" dataKey="ontime" name="Đúng hạn" stackId="a" fill={PRI()} />
                  <Bar yAxisId="n" dataKey="late" name="Muộn" stackId="a" fill="#f5a524" radius={[4, 4, 0, 0]} />
                  <Line yAxisId="r" dataKey="rate" name="Tỷ lệ nộp" stroke="#16a34a" strokeWidth={2} dot={trend.length <= 31} />
                </ComposedChart>
              )} />
            <ZoomCard title={`So sánh tỷ lệ nộp theo phòng ban`} hint={canDept || big ? 'bấm cột để lọc theo phòng' : null} height={Math.max(260, deptChart.length * 34 + 50)}
              render={() => (
                <BarChart data={deptChart} layout="vertical" margin={{ left: 4 }} style={{ cursor: 'pointer' }}
                  onClick={(e) => { const d = e?.activePayload?.[0]?.payload; if (d && canDept) set({ department_id: String(d.id) === f.department_id ? '' : String(d.id) }); }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" unit="%" domain={[0, 100]} fontSize={11} />
                  <YAxis type="category" dataKey="name" width={140} fontSize={11} />
                  <Tooltip formatter={(v, n) => [`${v}%`, n]} labelFormatter={(l, p) => (p?.[0] ? `${l} · ${p[0].payload.company_name} · ${p[0].payload.submitted}/${p[0].payload.members} nộp ${dayLabel}` : l)} />
                  <Legend />
                  <Bar dataKey="rate" name={`Ngày ${dayLabel}`} fill={PRI()} radius={[0, 4, 4, 0]} />
                  <Bar dataKey="range_rate" name={`Bình quân ${rg.days} ngày`} fill="#9aa8c7" radius={[0, 4, 4, 0]} />
                </BarChart>
              )} />
          </div>

          <div className="grid grid-2 mt">
            <div className="card" style={{ margin: 0 }}>
              <div className="card-head"><h2>Tỷ lệ nộp {dayLabel} theo phòng ban</h2><Link to="/submission">Chi tiết →</Link></div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Phòng ban</th><th className="num">Nộp</th><th style={{ width: 150 }}>Tỷ lệ</th><th className="num">TB {rg.days} ngày</th></tr></thead>
                  <tbody>
                    {m.byDepartment.map((d) => (
                      <tr key={d.id} className="fin-click" title="Bấm để xem ai đã / chưa nộp" onClick={() => setDetail({ date: rg.day, department_id: d.id, label: d.department_name })}>
                        <td>{d.department_name}<br /><small>{d.company_name}</small></td>
                        <td className="num">{d.submitted}/{d.members}</td>
                        <td><Progress value={d.rate} rate /></td>
                        <td className="num">{d.range_rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!m.byDepartment.length && <Empty />}
              </div>
            </div>
            <ZoomCard title="Đầu việc theo trạng thái" hint="bấm để mở danh sách"
              render={(h) => (
                <PieChart>
                  <Pie data={taskPie} dataKey="value" nameKey="name" innerRadius={h * 0.2} outerRadius={h * 0.36} paddingAngle={2} style={{ cursor: 'pointer' }}
                    label={({ name, value }) => `${name}: ${value}`} onClick={(e) => nav(`/tasks?scope=all&status=${e.payload?.key || e.key}${f.department_id ? `&department_id=${f.department_id}` : ''}${f.company_id ? `&company_id=${f.company_id}` : ''}`)}>
                    {taskPie.map((x) => <Cell key={x.key} fill={x.fill} />)}
                  </Pie>
                  <Tooltip /><Legend />
                </PieChart>
              )}
              extra={ts.overdue > 0 && <Link to="/tasks?scope=all&overdue=1" className="overdue" style={{ fontSize: 13 }}>{ts.overdue} quá hạn</Link>} />
          </div>

          <div className="card mt">
            <div className="card-head"><h2>Đầu việc quá hạn</h2><Link to="/tasks?scope=all&overdue=1">Xem tất cả →</Link></div>
            {m.overdueTasks.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Đầu việc</th><th>Người thực hiện</th><th>Phòng ban</th><th>Hạn</th><th>Tiến độ</th></tr></thead>
                  <tbody>
                    {m.overdueTasks.map((t) => (
                      <tr key={t.id}>
                        <td><Link to={`/tasks/${t.id}`}>{t.title}</Link></td>
                        <td>{t.assignee_name}</td>
                        <td>{t.department_name}</td>
                        <td className="overdue">{fmtDate(t.due_date)}</td>
                        <td style={{ width: 140 }}><Progress value={t.progress} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>Không có đầu việc quá hạn</Empty>}
          </div>
          {detail && <DayDetail q={{ ...detail, company_id: f.company_id, department_id: detail.department_id || f.department_id }} onClose={() => setDetail(null)} />}
        </>
      )}
    </>
  );
}
