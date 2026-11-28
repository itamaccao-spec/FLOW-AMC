import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs, download } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, StatusBadge, Loading, Empty, Stars, Badge, OrgFilter, useToast } from '../../components/ui';
import { REPORT_STATUS, REPORT_TYPE_SHORT, fmtDateTime, todayStr } from '../../constants';
import I from '../../components/Icon';

export default function ReportsList() {
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'pending';
  const firstOfMonth = todayStr().slice(0, 8) + '01';
  const [f, setF] = useState({ type: '', status: '', company_id: '', department_id: '', from: firstOfMonth, to: todayStr(), q: '' });
  const [sel, setSel] = useState([]);
  const [page, setPage] = useState(0);
  const PAGE = 50;

  const params = tab === 'pending'
    ? { pending_review: 1, limit: 200 }
    : { ...f, limit: PAGE, offset: page * PAGE };
  const { data, loading, reload } = useFetch(() => api.get('/reports' + qs(params)), [JSON.stringify(params)]);
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);

  const bulk = async () => {
    const r = await api.post('/reports/bulk-approve', { ids: sel });
    toast(`Đã duyệt ${r.approved} báo cáo`);
    setSel([]);
    reload();
  };
  const exportXlsx = () => download('/reports/export' + qs(f), `bao-cao-${todayStr()}.xlsx`).catch((e) => toast(e.message, 'err'));
  const items = data?.items || [];
  const allSel = items.length > 0 && sel.length === items.length;

  return (
    <>
      <div className="page-head">
        <div><h1>Báo cáo nhân viên</h1><div className="sub">Xem, duyệt và xuất báo cáo trong phạm vi quản lý</div></div>
        {tab === 'all' && <button className="btn btn-ghost" onClick={exportXlsx}><I n="download" />Xuất Excel</button>}
      </div>
      <div className="tabs">
        <button className={`tab ${tab === 'pending' ? 'active' : ''}`} onClick={() => { setSp({ tab: 'pending' }); setSel([]); }}>Chờ tôi duyệt</button>
        <button className={`tab ${tab === 'all' ? 'active' : ''}`} onClick={() => { setSp({ tab: 'all' }); setSel([]); }}>Tất cả báo cáo</button>
      </div>
      <div className="card">
        {tab === 'all' && (
          <div className="filters">
            <OrgFilter user={user} companies={orgs.data?.[0]} departments={orgs.data?.[1]} value={f} onChange={(v) => { setF(v); setPage(0); }} />
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="">Tất cả loại</option><option value="daily">Ngày</option><option value="weekly">Tuần</option><option value="monthly">Tháng</option>
            </select>
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="">Tất cả trạng thái</option>
              {Object.entries(REPORT_STATUS).filter(([k]) => k !== 'draft').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} title="Từ ngày" />
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} title="Đến ngày" />
            <input placeholder="Tìm tên, nội dung…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </div>
        )}
        {tab === 'pending' && sel.length > 0 && (
          <div className="info row">Đã chọn {sel.length} báo cáo <button className="btn btn-green btn-sm right" onClick={bulk}><I n="check" />Duyệt nhanh tất cả</button></div>
        )}
        {loading ? <Loading /> : !items.length ? <Empty>{tab === 'pending' ? 'Không có báo cáo nào chờ duyệt' : 'Không có báo cáo'}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {tab === 'pending' && <th style={{ width: 30 }}><input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? [] : items.map((r) => r.id))} /></th>}
                  <th>Nhân viên</th><th>Phòng ban</th><th>Loại</th><th>Kỳ</th><th>Tóm tắt</th><th className="num">Việc</th><th>Nộp lúc</th><th>Trạng thái</th><th>Đánh giá</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/reports/${r.id}`)}>
                    {tab === 'pending' && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={sel.includes(r.id)} onChange={() => setSel(sel.includes(r.id) ? sel.filter((x) => x !== r.id) : [...sel, r.id])} />
                      </td>
                    )}
                    <td><Link to={`/reports/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.full_name}</Link><br /><small>{r.employee_code}</small></td>
                    <td>{r.department_name}<br /><small>{r.company_name}</small></td>
                    <td><Badge color="blue">{REPORT_TYPE_SHORT[r.type]}</Badge></td>
                    <td>{r.period_label}</td>
                    <td className="muted" style={{ maxWidth: 280 }}>{r.summary_short}</td>
                    <td className="num">{r.item_count}</td>
                    <td>{fmtDateTime(r.submitted_at)}{r.is_late && <> <Badge color="red">Muộn</Badge></>}</td>
                    <td><StatusBadge map={REPORT_STATUS} value={r.status} /></td>
                    <td>{r.rating ? <Stars value={r.rating} /> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === 'all' && data && data.total > PAGE && (
          <div className="row mt">
            <span className="muted">Tổng {data.total} báo cáo</span>
            <div className="right row">
              <button className="btn btn-ghost btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>← Trước</button>
              <span>Trang {page + 1}/{Math.ceil(data.total / PAGE)}</span>
              <button className="btn btn-ghost btn-sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Sau →</button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
