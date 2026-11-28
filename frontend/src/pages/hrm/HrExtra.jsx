// Bổ sung so với Base HRM: Mã chấm công, Lương trong hồ sơ, Dữ liệu hoạt động
import { useState, useMemo } from 'react';
import { api, qs } from '../../api';
import { useFetch, Loading, Empty, Badge, useToast } from '../../components/ui';
import { fmtDateTime, money } from '../../constants';
import I from '../../components/Icon';

/* ---------- Mã chấm công: mã trên máy chấm công của từng người, theo văn phòng ---------- */
export function TimesheetCodes() {
  const toast = useToast();
  const { data, loading, reload, setData } = useFetch(() => api.get('/hrm/timesheet-codes'), []);
  const [office, setOffice] = useState('');
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('');
  const [edit, setEdit] = useState({});
  const rows = data?.rows || [];
  const offices = useMemo(() => [...new Set(rows.map((r) => r.office || ''))].sort(), [rows]);
  const list = rows.filter((r) => (!office || (r.office || '') === office) && (!only || (only === 'none' ? !r.timesheet_code : !!r.timesheet_code))
    && (!q || `${r.full_name} ${r.employee_code} ${r.timesheet_code || ''}`.toLowerCase().includes(q.toLowerCase())));
  const save = async (r) => {
    const v = (edit[r.id] ?? '').trim();
    if (v === (r.timesheet_code || '')) return;
    try {
      await api.put(`/hrm/timesheet-codes/${r.id}`, { code: v || null });
      setData({ ...data, rows: rows.map((x) => (x.id === r.id ? { ...x, timesheet_code: v || null } : x)) });
      toast(`Đã lưu mã ${v || '(trống)'} cho ${r.full_name}`);
    } catch (e) { toast(e.message, 'err'); setEdit({ ...edit, [r.id]: r.timesheet_code || '' }); }
  };
  const none = rows.filter((r) => !r.timesheet_code).length;
  return (
    <>
      <div className="page-head">
        <div><h1>Mã chấm công</h1><div className="sub">Mã của từng nhân sự trên máy / ứng dụng chấm công – dùng để ghép dữ liệu khi nhập file công</div></div>
        <button className="btn btn-ghost" onClick={reload}><I n="refresh" />Tải lại</button>
      </div>
      <div className="m-stack" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 240px', gap: 16, alignItems: 'start' }}>
        <div className="card">
          <div className="row" style={{ marginBottom: 10 }}>
            <input placeholder="Tìm tên, mã nhân sự, mã chấm công…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
            <select value={only} onChange={(e) => setOnly(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Tất cả</option><option value="none">Chưa có mã ({none})</option><option value="has">Đã có mã</option></select>
            <small className="muted right">{list.length} nhân sự</small>
          </div>
          {loading && !data ? <Loading /> : !list.length ? <Empty>Không có nhân sự</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>#</th><th>Nhân sự</th><th>Văn phòng</th><th>Phòng ban</th><th style={{ width: 150 }}>Mã chấm công</th></tr></thead>
              <tbody>{list.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td><b>{r.full_name}</b><br /><small className="muted">{[r.employee_code, r.position].filter(Boolean).join(' · ')}</small></td>
                  <td>{r.office || <span className="muted">—</span>}</td>
                  <td><small>{r.department_name}<br /><span className="muted">{r.company_name}</span></small></td>
                  <td>{data.can_edit
                    ? <input value={edit[r.id] ?? r.timesheet_code ?? ''} placeholder="Nhập mã" style={{ maxWidth: 130 }}
                        onChange={(e) => setEdit({ ...edit, [r.id]: e.target.value })} onBlur={() => save(r)}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    : <b>{r.timesheet_code || '—'}</b>}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Văn phòng</h3>
          {['', ...offices.filter(Boolean)].map((o) => (
            <button key={o || 'all'} className={`nav-sub ${office === o ? 'on' : ''}`} onClick={() => setOffice(o)}>
              {o || 'Tất cả'} <small className="muted">({o ? rows.filter((r) => r.office === o).length : rows.length})</small></button>))}
          {offices.includes('') && <button className={`nav-sub ${office === '' && false ? 'on' : ''}`} onClick={() => setOffice('')}><small className="muted">Chưa gán văn phòng: {rows.filter((r) => !r.office).length}</small></button>}
          <hr /><small className="muted">Mã không được trùng trong cùng một văn phòng. Khi nhập file chấm công, hệ thống tự ghép theo mã này (và mã nhân viên, CCCD, họ tên).</small>
        </div>
      </div>
    </>
  );
}

/* ---------- Tab Lương trong hồ sơ nhân sự ---------- */
export function EmployeePayslips({ uid }) {
  const { data, loading, error } = useFetch(() => api.get(`/hrm/employees/${uid}/payslips`), [uid]);
  if (loading) return <Loading />;
  if (error) return <div className="card"><Empty>{error}</Empty></div>;
  if (!data.length) return <div className="card"><Empty>Chưa có bảng lương nào</Empty></div>;
  const V = (v) => money(Math.round(Number(v) || 0));
  return (
    <div className="card">
      <div className="table-wrap"><table>
        <thead><tr><th>Kỳ lương</th><th>Trạng thái</th><th className="num">Ngày công</th><th className="num">Lương cơ bản</th><th className="num">Tổng thu nhập</th>
          <th className="num">Bảo hiểm</th><th className="num">Thuế TNCN</th><th className="num">Tạm ứng / khấu trừ</th><th className="num">Thực lĩnh</th></tr></thead>
        <tbody>{data.map((x) => (
          <tr key={x.id}>
            <td><b>{x.title || x.month}</b></td>
            <td>{x.status === 'locked' ? <Badge color="green">Đã chốt</Badge> : <Badge color="amber">Nháp</Badge>}</td>
            <td className="num">{x.calc.work_days ?? '—'}{x.calc.paid_leave ? ` + ${x.calc.paid_leave}` : ''}</td>
            <td className="num">{V(x.calc.base)}</td>
            <td className="num">{V(x.calc.gross)}</td>
            <td className="num">{V(x.calc.insurance)}</td>
            <td className="num">{V(x.calc.pit)}</td>
            <td className="num">{V((x.calc.advance || 0) + (x.calc.deduction || 0))}</td>
            <td className="num"><b>{V(x.calc.net)}</b></td>
          </tr>))}</tbody>
      </table></div>
    </div>
  );
}

/* ---------- Dữ liệu hoạt động (nhật ký thao tác phân hệ nhân sự) ---------- */
export function HrActivity() {
  const [f, setF] = useState({ q: '', area: '', from: '', to: '' });
  const { data, loading, error } = useFetch(() => api.get('/hrm/activity' + qs(f)), [JSON.stringify(f)]);
  const M = { POST: ['green', 'Thêm'], PUT: ['blue', 'Sửa'], PATCH: ['blue', 'Sửa'], DELETE: ['red', 'Xóa'] };
  return (
    <>
      <div className="page-head"><div><h1>Dữ liệu hoạt động</h1><div className="sub">Ai đã thêm / sửa / xóa gì trong phân hệ Nhân sự (hồ sơ, hợp đồng, chấm công, lương, danh mục…)</div></div></div>
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <input placeholder="Tìm người thao tác, nhân sự, nội dung…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ maxWidth: 300 }} />
          <select value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} style={{ width: 'auto' }}>
            <option value="">Mọi phân hệ</option>{(data?.areas || []).map((a) => <option key={a}>{a}</option>)}</select>
          <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={{ width: 'auto' }} title="Từ ngày" />
          <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={{ width: 'auto' }} title="Đến ngày" />
        </div>
        {error ? <div className="error">{error}</div> : loading && !data ? <Loading /> : !data.rows.length ? <Empty>Chưa có hoạt động nào được ghi</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Thời điểm</th><th>Người thao tác</th><th>Hành động</th><th>Phân hệ</th><th>Nhân sự liên quan</th><th>Nội dung</th><th>IP</th></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.id}>
                <td className="nowrap"><small>{fmtDateTime(r.created_at)}</small></td>
                <td>{r.user_name || '—'}</td>
                <td><Badge color={(M[r.method] || [])[0]}>{(M[r.method] || [])[1] || r.method}</Badge></td>
                <td>{r.area}</td>
                <td>{r.target_name || '—'}</td>
                <td><small>{r.summary}</small><br /><small className="muted">{r.path}</small></td>
                <td><small className="muted">{r.ip}</small></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
