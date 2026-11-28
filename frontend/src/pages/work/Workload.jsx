import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Stat, Badge, OrgFilter, useToast } from '../../components/ui';
import I from '../../components/Icon';

const heat = (n, max) => {
  if (!n) return { background: '#f3f6fa', color: '#aab' };
  const r = n / Math.max(1, max / 2);
  if (r >= 1.5) return { background: '#c0392b', color: '#fff' };
  if (r >= 1) return { background: '#e67e22', color: '#fff' };
  if (r >= 0.5) return { background: '#9db8d9', color: '#fff' };
  return { background: '#dce8f5', color: '#302e6d' };
};

export default function Workload() {
  const { user, atLeast } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ company_id: '', department_id: '', project_id: '' });
  const { data, loading, reload } = useFetch(() => api.get('/workload' + qs(f)), [JSON.stringify(f)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const projects = useFetch(() => api.get('/projects?status=open'), []);
  const [only, setOnly] = useState('');
  const items = (data?.items || []).filter((x) => !only || (only === 'over' ? x.overloaded : only === 'idle' ? x.open === 0 : x.overdue > 0));
  return (
    <>
      <div className="page-head">
        <div><h1>Khối lượng công việc</h1><div className="sub">Ai đang ôm nhiều việc, ai còn trống — ngưỡng quá tải: {data?.max ?? '…'} việc đang mở / người</div></div>
        {atLeast('admin') && <button className="btn btn-ghost" onClick={async () => { const r = await api.post('/workload/run-reminders', {}); toast(`Đã gửi nhắc: ${r.due_soon || 0} sắp hạn, ${r.overdue || 0} quá hạn, ${r.report || 0} chưa nộp báo cáo`); reload(); }}><I n="bell" />Gửi nhắc việc ngay</button>}
      </div>
      {data && (
        <div className="stats">
          <Stat label="Nhân sự" value={data.summary.people} />
          <Stat label="Việc đang mở" value={data.summary.open} />
          <Stat label="Quá tải" value={data.summary.overloaded} tone={data.summary.overloaded ? 'red' : ''} />
          <Stat label="Việc quá hạn" value={data.summary.overdue} tone={data.summary.overdue ? 'amber' : ''} />
          <Stat label="Chưa có việc" value={data.summary.idle} />
        </div>
      )}
      <div className="card">
        <div className="filters">
          {atLeast('company_director') && <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />}
          <select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
            <option value="">Mọi dự án</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="">Tất cả</option><option value="over">Chỉ người quá tải</option><option value="late">Có việc quá hạn</option><option value="idle">Chưa có việc</option>
          </select>
        </div>
        {loading && !data ? <Loading /> : !items.length ? <Empty /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nhân sự</th><th className="num">Đang mở</th><th className="num">Quá hạn</th><th className="num">Hạn 7 ngày</th><th className="num">Chờ nghiệm thu</th><th className="num">Xong 30 ngày</th><th style={{ width: 160 }}>Mức tải</th>
              <th>14 ngày tới (số việc đang chạy mỗi ngày)</th></tr></thead>
            <tbody>{items.map((x) => (
              <tr key={x.id}>
                <td><Link to={`/tasks?scope=all&assignee_id=${x.id}`}>{x.full_name}</Link><br /><small className="muted">{x.department_name || x.company_name}</small></td>
                <td className="num"><b>{x.open}</b></td>
                <td className={`num ${x.overdue ? 'overdue' : ''}`}>{x.overdue || ''}</td>
                <td className="num">{x.due_7d || ''}</td>
                <td className="num">{x.review || ''}</td>
                <td className="num">{x.done_period || ''}</td>
                <td>
                  <div className="progress" title={`${x.load_pct}%`}><div className="progress-bar" style={{ width: `${Math.min(100, x.load_pct)}%`, background: x.overloaded ? '#c0392b' : x.load_pct >= 80 ? '#e67e22' : undefined }} /><span>{x.load_pct}%</span></div>
                  {x.overloaded && <Badge color="red">Quá tải</Badge>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{x.daily.map((n, i) => <span key={i} className="heat" style={{ ...heat(n, data.max), marginRight: 2 }} title={`${data.days[i].split('-').reverse().join('/')}: ${n} việc`}>{n || ''}</span>)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
