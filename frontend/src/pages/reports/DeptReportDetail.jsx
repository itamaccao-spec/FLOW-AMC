import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useFetch, Loading, StatusBadge, Badge, Field, useToast } from '../../components/ui';
import { DEPT_REPORT_STATUS, REPORT_STATUS, fmtDateTime } from '../../constants';
import I from '../../components/Icon';

const SECTIONS = [
  ['summary', 'Tóm tắt chung'], ['achievements', 'Kết quả công việc'], ['issues', 'Khó khăn, vướng mắc'],
  ['proposals', 'Đề xuất, kiến nghị'], ['next_plan', 'Kế hoạch kỳ tới'],
];

export default function DeptReportDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: r, loading, error, reload } = useFetch(() => api.get(`/dept-reports/${id}`), [id]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  if (loading) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const s = r.stats || {};
  const p = r.permissions;

  const ack = async () => {
    setBusy(true);
    try { await api.post(`/dept-reports/${r.id}/acknowledge`, { comment }); toast('Đã gửi ý kiến chỉ đạo'); reload(); }
    catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Báo cáo {r.department_name} – {r.period_label}</h1>
          <div className="sub">{r.company_name} · Lập bởi {r.created_by_name} · Gửi {fmtDateTime(r.submitted_at) || '(chưa gửi)'}</div>
        </div>
        <div className="row">
          <StatusBadge map={DEPT_REPORT_STATUS} value={r.status} />
          {p.edit && <button className="btn" onClick={() => nav(`/dept-reports/${r.id}/edit`)}>Sửa / Gửi</button>}
          {p.delete && <button className="btn btn-red" onClick={async () => {
            if (!confirm('Xóa bản nháp?')) return;
            await api.del(`/dept-reports/${r.id}`); nav('/dept-reports');
          }}>Xóa</button>}
          <button className="btn btn-ghost" onClick={() => window.print()}><I n="print" />In</button>
        </div>
      </div>

      {r.status === 'acknowledged' && (
        <div className="info"><b>Ý kiến chỉ đạo của {r.acknowledged_by_name}</b> ({fmtDateTime(r.acknowledged_at)}):
          <div className="pre">{r.director_comment || 'Đã xem.'}</div></div>
      )}

      <div className="grid detail-grid">
        <div className="card" style={{ display: 'grid', gap: 18 }}>
          {SECTIONS.map(([k, label]) => r[k] ? (
            <div key={k}><div className="section-title">{label}</div><div className="pre">{r[k]}</div></div>
          ) : null)}
        </div>
        <div>
          <div className="card">
            <h2>Số liệu tại thời điểm gửi</h2>
            <dl className="kv" style={{ gridTemplateColumns: '1fr auto' }}>
              <dt>Nhân sự</dt><dd>{s.members}</dd>
              <dt>Đã nộp</dt><dd>{s.submitted}</dd>
              <dt>Nộp muộn</dt><dd>{s.late}</dd>
              {s.total_hours != null && <><dt>Tổng giờ làm</dt><dd>{s.total_hours}</dd></>}
              {s.avg_rating != null && <><dt>Điểm đánh giá TB</dt><dd>{s.avg_rating}</dd></>}
              {s.tasks && <><dt>Đầu việc mở</dt><dd>{s.tasks.open}</dd><dt>Quá hạn</dt><dd>{s.tasks.overdue}</dd></>}
            </dl>
          </div>
          <div className="card">
            <h2>Báo cáo cá nhân trong kỳ</h2>
            {r.members.map((m) => (
              <div key={m.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span>{m.full_name}</span>
                <span className="right">{m.report_id
                  ? <Link to={`/reports/${m.report_id}`}><StatusBadge map={REPORT_STATUS} value={m.status} /></Link>
                  : <Badge color="red">Chưa nộp</Badge>}</span>
              </div>
            ))}
          </div>
          {p.acknowledge && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0 }}>Ý kiến chỉ đạo</h2>
              <Field label="Nội dung"><textarea rows={4} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Chỉ đạo, phản hồi đề xuất…" /></Field>
              <button className="btn btn-green" disabled={busy} onClick={ack}><I n="check" />Xác nhận đã xem & gửi ý kiến</button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
