import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../../api';
import { useFetch, StatusBadge, Loading, Empty, Stars, Badge } from '../../components/ui';
import { REPORT_STATUS, REPORT_TYPE_SHORT, fmtDateTime } from '../../constants';
import I from '../../components/Icon';

export default function MyReports() {
  const nav = useNavigate();
  const [f, setF] = useState({ type: '', status: '' });
  const { data, loading } = useFetch(() => api.get('/reports' + qs({ mine: 1, ...f, limit: 200 })), [f.type, f.status]);

  return (
    <>
      <div className="page-head">
        <div><h1>Báo cáo của tôi</h1><div className="sub">Lập và theo dõi báo cáo ngày, tuần, tháng</div></div>
        <div className="row">
          <button className="btn" onClick={() => nav('/reports/new?type=daily')}><I n="plus" />Báo cáo ngày</button>
          <button className="btn btn-ghost" onClick={() => nav('/reports/new?type=weekly')}><I n="plus" />Báo cáo tuần</button>
          <button className="btn btn-ghost" onClick={() => nav('/reports/new?type=monthly')}><I n="plus" />Báo cáo tháng</button>
        </div>
      </div>
      <div className="card">
        <div className="filters">
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            <option value="">Tất cả loại</option>
            <option value="daily">Ngày</option><option value="weekly">Tuần</option><option value="monthly">Tháng</option>
          </select>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(REPORT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        {loading ? <Loading /> : !data.items.length ? <Empty>Chưa có báo cáo nào</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Loại</th><th>Kỳ báo cáo</th><th>Tóm tắt</th><th className="num">Việc</th><th className="num">Giờ</th><th>Nộp lúc</th><th>Trạng thái</th><th>Đánh giá</th></tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/reports/${r.id}`)}>
                    <td><Badge color="blue">{REPORT_TYPE_SHORT[r.type]}</Badge></td>
                    <td><Link to={`/reports/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.period_label}</Link></td>
                    <td className="muted" style={{ maxWidth: 320 }}>{r.summary_short}</td>
                    <td className="num">{r.item_count}</td>
                    <td className="num">{r.total_hours}</td>
                    <td>{fmtDateTime(r.submitted_at)}{r.is_late && <> <Badge color="red">Muộn</Badge></>}</td>
                    <td><StatusBadge map={REPORT_STATUS} value={r.status} /></td>
                    <td>{r.rating ? <Stars value={r.rating} /> : ''}</td>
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
