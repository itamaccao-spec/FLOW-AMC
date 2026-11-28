import { useState } from 'react';
import { api, download } from '../../api';
import { useFetch, Loading, Empty, Badge, useToast } from '../../components/ui';
import { fmtDateTime } from '../../constants';
import I from '../../components/Icon';

const SEV = { critical: ['Nghiêm trọng', 'red'], high: ['Cao', 'red'], medium: ['Trung bình', 'amber'], low: ['Thấp', 'blue'], info: ['Đạt / thông tin', 'gray'] };
const GRADE_COLOR = { A: '#16a34a', B: '#65a30d', C: '#d97706', D: '#dc2626', E: '#991b1b' };

function Result({ r }) {
  const [open, setOpen] = useState({});
  const [filter, setFilter] = useState('problems');
  const list = r.findings.filter((f) => filter === 'all' || (filter === 'problems' ? f.sev !== 'info' : f.group === filter));
  const groups = [...new Set(r.findings.map((f) => f.group))];
  return (
    <>
      <div className="row" style={{ gap: 24, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0 14px' }}>
        <div style={{ width: 110, height: 110, borderRadius: '50%', border: `10px solid ${GRADE_COLOR[r.grade]}`, display: 'grid', placeItems: 'center' }}>
          <div style={{ textAlign: 'center' }}><div style={{ fontSize: 30, fontWeight: 700, color: GRADE_COLOR[r.grade] }}>{r.score}</div><small>Loại {r.grade}</small></div>
        </div>
        <div>
          <div className="row" style={{ flexWrap: 'wrap' }}>{Object.entries(SEV).map(([k, [l, c]]) => <Badge key={k} color={c}>{l}: {r.counts[k] || 0}</Badge>)}</div>
          <small className="muted">{r.standard} · quét {r.stats?.files} file mã nguồn ({r.stats?.lines?.toLocaleString('vi-VN')} dòng) · {Math.round((r.stats?.duration_ms || 0) / 1000)} giây{r.created_at ? ` · ${fmtDateTime(r.created_at)}` : ''}</small>
          <div style={{ marginTop: 6 }}><button className="btn btn-ghost btn-sm" onClick={() => download(`/admin/security/scans/${r.id}/report`, `bao-cao-bao-mat-${r.id}.html`)}><I n="download" />Tải báo cáo (in / gửi)</button></div>
        </div>
      </div>
      <div className="tabs" style={{ marginTop: 0 }}>
        {[['problems', `Cần xử lý (${r.findings.filter((f) => f.sev !== 'info').length})`], ...groups.map((g) => [g, g]), ['all', 'Tất cả']].map(([k, l]) => <button key={k} className={`tab ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      {!list.length ? <Empty>Không có vấn đề nào</Empty> : list.map((f, i) => (
        <div key={i} className="check-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
          <div className="row" style={{ width: '100%' }}>
            <Badge color={SEV[f.sev][1]}>{SEV[f.sev][0]}</Badge>
            <b style={{ flex: 1 }}>{f.title}</b>
            <small className="muted">{f.group} · {f.owasp}</small>
          </div>
          {f.detail && <div className="muted">{f.detail}</div>}
          {f.fix && <div><I n="arrow" /><b>Khắc phục:</b> {f.fix}</div>}
          {f.items?.length > 0 && <>
            <button className="link" onClick={() => setOpen({ ...open, [i]: !open[i] })}>{open[i] ? 'Ẩn chi tiết' : `Xem ${f.items.length} vị trí / mục`}</button>
            {open[i] && <pre className="pre" style={{ fontSize: 12, background: 'var(--bg)', padding: 8, borderRadius: 6, maxHeight: 260, overflow: 'auto', width: '100%', margin: 0 }}>{f.items.join('\n')}</pre>}
          </>}
        </div>
      ))}
    </>
  );
}

export default function AdminSecurity() {
  const toast = useToast();
  const [tab, setTab] = useState('scan');
  const [busy, setBusy] = useState(false);
  const [skipDeps, setSkipDeps] = useState(false);
  const [result, setResult] = useState(null);
  const scans = useFetch(() => api.get('/admin/security/scans'), []);
  const errors = useFetch(() => (tab === 'errors' ? api.get('/admin/security/errors') : Promise.resolve(null)), [tab]);
  const [openErr, setOpenErr] = useState(null);
  const run = async () => {
    setBusy(true);
    try { const r = await api.post('/admin/security/scan', { skip_deps: skipDeps }); setResult(r); scans.reload(); toast(`Kiểm tra xong: ${r.score}/100`); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const openScan = async (id) => { setResult(await api.get(`/admin/security/scans/${id}`)); setTab('scan'); };
  const last = scans.data?.[0];
  return (
    <>
      <div className="page-head">
        <div><h1>Kiểm tra bảo mật & lỗi hệ thống</h1>
          <div className="sub">Tự kiểm tra mã nguồn, cấu hình, tài khoản, thư viện theo OWASP Top 10 và tình trạng hoạt động của phần mềm (CSDL, lỗi máy chủ, chạy thử chức năng)</div></div>
        <div className="row">
          <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={skipDeps} onChange={(e) => setSkipDeps(e.target.checked)} /> Bỏ qua kiểm tra thư viện (máy không có Internet)</label>
          <button className="btn" disabled={busy} onClick={run}>{busy ? 'Đang kiểm tra… (≈ 30–90 giây)' : <><I n="shield" />Chạy kiểm tra ngay</>}</button>
        </div>
      </div>
      <div className="tabs">{[['scan', 'Kết quả'], ['history', `Lịch sử (${scans.data?.length || 0})`], ['errors', 'Nhật ký lỗi máy chủ']].map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="card">
        {tab === 'scan' && (result ? <Result r={result} /> : last ? (
          <div className="row" style={{ justifyContent: 'space-between' }}><span>Lần kiểm tra gần nhất: {fmtDateTime(last.created_at)} — <b>{last.score}/100 (loại {last.grade})</b></span><button className="btn btn-ghost" onClick={() => openScan(last.id)}>Xem kết quả</button></div>
        ) : <Empty>Chưa kiểm tra lần nào — bấm "Chạy kiểm tra ngay"</Empty>)}
        {tab === 'history' && (scans.loading ? <Loading /> : !scans.data.length ? <Empty>Chưa có</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Thời điểm</th><th>Điểm</th><th>Nghiêm trọng</th><th>Cao</th><th>Trung bình</th><th>Thấp</th><th>Người chạy</th><th /></tr></thead>
            <tbody>{scans.data.map((s) => <tr key={s.id} className="clickable" onClick={() => openScan(s.id)}><td>{fmtDateTime(s.created_at)}</td>
              <td><b style={{ color: GRADE_COLOR[s.grade] }}>{s.score} ({s.grade})</b></td><td>{s.counts.critical || ''}</td><td>{s.counts.high || ''}</td><td>{s.counts.medium || ''}</td><td>{s.counts.low || ''}</td><td>{s.full_name}</td>
              <td onClick={(e) => e.stopPropagation()}><button className="link" onClick={() => download(`/admin/security/scans/${s.id}/report`, `bao-cao-bao-mat-${s.id}.html`)}><I n="download" />Báo cáo</button></td></tr>)}</tbody></table></div>
        ))}
        {tab === 'errors' && (!errors.data ? <Loading /> : (
          <>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <small className="muted">Mọi lỗi máy chủ (lỗi 500) được ghi tự động: thời điểm, chức năng, người đang dùng và nội dung lỗi kỹ thuật — gửi cho bộ phận phát triển khi cần sửa.</small>
              {errors.data.length > 0 && <button className="btn btn-ghost btn-sm" onClick={async () => { if (confirm('Xóa toàn bộ nhật ký lỗi?')) { await api.del('/admin/security/errors'); errors.reload(); } }}>Xóa nhật ký</button>}
            </div>
            {!errors.data.length ? <Empty>Không có lỗi nào được ghi nhận</Empty> : (
              <div className="table-wrap"><table><thead><tr><th>Thời điểm</th><th>Chức năng</th><th>Người dùng</th><th>Lỗi</th></tr></thead>
                <tbody>{errors.data.map((e) => [
                  <tr key={e.id} className="clickable" onClick={() => setOpenErr(openErr === e.id ? null : e.id)}><td className="nowrap">{fmtDateTime(e.created_at)}</td><td><code>{e.method} {e.path}</code></td><td>{e.full_name || ''}</td><td>{e.message}</td></tr>,
                  openErr === e.id ? <tr key={e.id + 's'}><td colSpan={4}><pre className="pre" style={{ fontSize: 11, maxHeight: 260, overflow: 'auto' }}>{e.stack}</pre></td></tr> : null,
                ])}</tbody></table></div>
            )}
          </>
        ))}
      </div>
    </>
  );
}
