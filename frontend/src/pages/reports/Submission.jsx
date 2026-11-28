import { useState, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Empty, Badge, Stat, OrgFilter, StatusBadge } from '../../components/ui';
import { REPORT_STATUS, fmtDateTime, todayStr } from '../../constants';

export default function Submission() {
  const { user } = useAuth();
  const [f, setF] = useState({ type: 'daily', date: todayStr(), company_id: '', department_id: '', show: 'all' });
  const { data, loading } = useFetch(() => api.get('/reports/submission-status' + qs({ ...f, show: undefined })), [f.type, f.date, f.company_id, f.department_id]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);

  const rows = (data?.items || []).filter((r) =>
    f.show === 'all' ? true : f.show === 'missing' ? !r.status || r.status === 'draft' : r.status && r.status !== 'draft');
  // nhóm theo phòng ban
  const groups = rows.reduce((a, r) => {
    const k = `${r.company_name} › ${r.department_name}`;
    (a[k] = a[k] || []).push(r);
    return a;
  }, {});
  const s = data?.summary;

  return (
    <>
      <div className="page-head">
        <div><h1>Tình hình nộp báo cáo</h1><div className="sub">{data?.period.label}</div></div>
      </div>
      <div className="filters">
        <div className="seg">
          {[['daily', 'Ngày'], ['weekly', 'Tuần'], ['monthly', 'Tháng']].map(([k, v]) =>
            <button key={k} className={f.type === k ? 'active' : ''} onClick={() => setF({ ...f, type: k })}>{v}</button>)}
        </div>
        <input type="date" value={f.date} max={todayStr()} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={setF} />
        <select value={f.show} onChange={(e) => setF({ ...f, show: e.target.value })}>
          <option value="all">Tất cả nhân sự</option><option value="missing">Chỉ người chưa nộp</option><option value="done">Chỉ người đã nộp</option>
        </select>
      </div>
      {s && (
        <div className="grid grid-4" style={{ marginBottom: 16 }}>
          <Stat label="Tổng nhân sự" value={s.total} />
          <Stat label="Đã nộp" value={s.submitted} sub={`${s.total ? Math.round((s.submitted / s.total) * 100) : 0}%`} tone="green" />
          <Stat label="Chưa nộp" value={s.missing} tone={s.missing ? 'red' : 'green'} />
          <Stat label="Nộp muộn" value={s.late} tone={s.late ? 'amber' : undefined} sub={`${s.approved} đã được duyệt`} />
        </div>
      )}
      <div className="card">
        {loading ? <Loading /> : !rows.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Họ tên</th><th>Chức vụ</th><th>Trạng thái</th><th>Nộp lúc</th><th></th></tr></thead>
              <tbody>
                {Object.entries(groups).map(([g, list]) => (
                  <Fragment key={g}>
                    <tr><td colSpan={5} style={{ background: 'var(--primary-50)', fontWeight: 600 }}>
                      {g} <small>({list.filter((r) => r.status && r.status !== 'draft').length}/{list.length})</small></td></tr>
                    {list.map((r) => (
                      <tr key={r.user_id}>
                        <td>{r.full_name}<br /><small>{r.employee_code}</small></td>
                        <td>{r.position}</td>
                        <td>
                          {!r.status || r.status === 'draft' ? <Badge color="red">Chưa nộp</Badge> : <StatusBadge map={REPORT_STATUS} value={r.status} />}
                          {r.is_late && <> <Badge color="amber">Muộn</Badge></>}
                        </td>
                        <td>{fmtDateTime(r.submitted_at)}</td>
                        <td>{r.report_id && r.status !== 'draft' && <Link to={`/reports/${r.report_id}`}>Xem →</Link>}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
