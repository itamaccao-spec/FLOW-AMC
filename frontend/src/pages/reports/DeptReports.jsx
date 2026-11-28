import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, StatusBadge, Badge, OrgFilter } from '../../components/ui';
import { DEPT_REPORT_STATUS, REPORT_TYPE_SHORT, fmtDateTime } from '../../constants';
import I from '../../components/Icon';

export default function DeptReports() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [f, setF] = useState({ type: '', status: sp.get('status') || '', company_id: '', department_id: '' });
  const { data, loading } = useFetch(() => api.get('/dept-reports' + qs(f)), [JSON.stringify(f)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const isManager = user.role === 'manager';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Báo cáo phòng ban</h1>
          <div className="sub">{isManager ? 'Tổng hợp báo cáo của phòng gửi Ban Giám đốc' : 'Báo cáo tổng hợp các phòng ban gửi Ban Giám đốc'}</div>
        </div>
        {isManager && (
          <div className="row">
            <button className="btn" onClick={() => nav('/dept-reports/new?type=weekly')}><I n="plus" />Báo cáo tuần</button>
            <button className="btn btn-ghost" onClick={() => nav('/dept-reports/new?type=monthly')}><I n="plus" />Báo cáo tháng</button>
          </div>
        )}
      </div>
      <div className="card">
        <div className="filters">
          <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            <option value="">Tất cả loại</option><option value="daily">Ngày</option><option value="weekly">Tuần</option><option value="monthly">Tháng</option>
          </select>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(DEPT_REPORT_STATUS).filter(([k]) => isManager || k !== 'draft').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        {loading ? <Loading /> : !data.length ? <Empty>Chưa có báo cáo phòng ban</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Phòng ban</th><th>Loại</th><th>Kỳ</th><th>Tóm tắt</th><th className="num">Đã nộp</th><th>Người lập</th><th>Gửi lúc</th><th>Trạng thái</th></tr></thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/dept-reports/${r.id}`)}>
                    <td><Link to={`/dept-reports/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.department_name}</Link><br /><small>{r.company_name}</small></td>
                    <td><Badge color="blue">{REPORT_TYPE_SHORT[r.type]}</Badge></td>
                    <td>{r.period_label}</td>
                    <td className="muted" style={{ maxWidth: 320 }}>{r.summary_short}</td>
                    <td className="num">{r.stats ? `${r.stats.submitted}/${r.stats.members}` : ''}</td>
                    <td>{r.created_by_name}</td>
                    <td>{fmtDateTime(r.submitted_at)}</td>
                    <td><StatusBadge map={DEPT_REPORT_STATUS} value={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
