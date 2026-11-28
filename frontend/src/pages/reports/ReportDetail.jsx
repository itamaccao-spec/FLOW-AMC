import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useFetch, Loading, StatusBadge, Stars, Badge, Field, Progress, useToast } from '../../components/ui';
import { CustomFieldsView } from '../../components/CustomFields';
import { REPORT_STATUS, REPORT_TYPES, fmtDateTime, timeAgo } from '../../constants';
import I from '../../components/Icon';

const Section = ({ title, text }) => text ? (<div><div className="section-title">{title}</div><div className="pre">{text}</div></div>) : null;

export default function ReportDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: r, loading, error, reload } = useFetch(() => api.get(`/reports/${id}`), [id]);
  const [review, setReview] = useState({ comment: '', rating: null });
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (fn, msg) => {
    setBusy(true);
    try { await fn(); toast(msg); reload(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  if (loading) return <Loading />;
  if (error) return <div className="error">{error}</div>;
  const p = r.permissions;
  const totalHours = r.items.reduce((a, i) => a + (i.hours || 0), 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{REPORT_TYPES[r.type]} – {r.period_label}</h1>
          <div className="sub">{r.full_name} · {r.position || ''} · {r.department_name} · {r.company_name}</div>
        </div>
        <div className="row">
          <StatusBadge map={REPORT_STATUS} value={r.status} />
          {r.is_late && <Badge color="red">Nộp muộn</Badge>}
          {p.edit && <button className="btn" onClick={() => nav(`/reports/${r.id}/edit`)}>Sửa{r.status === 'rejected' ? ' & nộp lại' : ''}</button>}
          {p.withdraw && <button className="btn btn-ghost" disabled={busy} onClick={() => act(() => api.post(`/reports/${r.id}/withdraw`), 'Đã rút lại báo cáo')}>Rút lại</button>}
          {p.delete && <button className="btn btn-red" disabled={busy} onClick={async () => {
            if (!confirm('Xóa bản nháp này?')) return;
            await api.del(`/reports/${r.id}`); toast('Đã xóa'); nav('/my-reports');
          }}>Xóa</button>}
        </div>
      </div>

      {r.status === 'rejected' && <div className="warn"><b>Trả lại bởi {r.reviewer_name}:</b> {r.review_comment}</div>}

      <div className="grid detail-grid">
        <div>
          {r.form && (
            <div className="card"><h2>{r.form.name}</h2><CustomFieldsView form={r.form} values={r.custom} /></div>
          )}
          <div className="card">
            <div className="card-head"><h2>Chi tiết công việc ({r.items.length})</h2><span className="muted">Tổng: {totalHours} giờ</span></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>Nội dung</th><th>Kết quả</th><th style={{ width: 130 }}>Tiến độ</th><th className="num">Giờ</th></tr></thead>
                <tbody>
                  {r.items.map((it, i) => (
                    <tr key={it.id}>
                      <td className="muted">{i + 1}</td>
                      <td className="pre">{it.content}{it.task_id && <div><Link to={`/tasks/${it.task_id}`}><small><I n="sub" />{it.task_title}</small></Link></div>}</td>
                      <td className="pre">{it.result}</td>
                      <td>{it.progress != null && <Progress value={it.progress} />}</td>
                      <td className="num">{it.hours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card" style={{ display: 'grid', gap: 16 }}>
            <Section title="Tóm tắt kết quả" text={r.summary} />
            <Section title="Khó khăn, vướng mắc" text={r.issues} />
            <Section title="Đề xuất, kiến nghị" text={r.proposals} />
            <Section title="Kế hoạch kỳ tới" text={r.next_plan} />
            {!r.summary && !r.issues && !r.proposals && !r.next_plan && <span className="muted">Không có nội dung bổ sung</span>}
          </div>
          <div className="card">
            <h2>Trao đổi ({r.comments.length})</h2>
            {r.comments.map((c) => (
              <div key={c.id} className="comment">
                <b>{c.full_name}</b> <small>· {timeAgo(c.created_at)}</small>
                <div className="pre">{c.content}</div>
              </div>
            ))}
            {r.status !== 'draft' && (
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Viết bình luận…" style={{ flex: 1 }} />
                <button className="btn" disabled={!comment.trim() || busy}
                  onClick={() => act(async () => { await api.post(`/reports/${r.id}/comments`, { content: comment }); setComment(''); }, 'Đã gửi bình luận')}>Gửi</button>
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="card">
            <h2>Thông tin</h2>
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
              <dt>Mã NV</dt><dd>{r.employee_code}</dd>
              <dt>Nộp lúc</dt><dd>{fmtDateTime(r.submitted_at) || '—'}</dd>
              <dt>Tự đánh giá</dt><dd>{r.self_score ? <Stars value={r.self_score} /> : '—'}</dd>
              <dt>Người duyệt</dt><dd>{r.reviewer_name || '—'}</dd>
              <dt>Duyệt lúc</dt><dd>{fmtDateTime(r.reviewed_at) || '—'}</dd>
              <dt>Đánh giá</dt><dd>{r.rating ? <Stars value={r.rating} /> : '—'}</dd>
              {r.review_comment && r.status === 'approved' && <><dt>Nhận xét</dt><dd className="pre">{r.review_comment}</dd></>}
            </dl>
          </div>

          {p.review && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 style={{ margin: 0 }}>Duyệt báo cáo</h2>
              <Field label="Đánh giá chất lượng"><Stars value={review.rating} onChange={(v) => setReview({ ...review, rating: v })} /></Field>
              <Field label="Nhận xét" hint="Bắt buộc khi trả lại">
                <textarea rows={3} value={review.comment} onChange={(e) => setReview({ ...review, comment: e.target.value })} />
              </Field>
              <div className="row">
                <button className="btn btn-green" disabled={busy}
                  onClick={() => act(() => api.post(`/reports/${r.id}/review`, { action: 'approve', ...review }), 'Đã duyệt báo cáo')}><I n="check" />Duyệt</button>
                <button className="btn btn-red" disabled={busy || !review.comment.trim()}
                  onClick={() => act(() => api.post(`/reports/${r.id}/review`, { action: 'reject', ...review }), 'Đã trả lại báo cáo')}><I n="undo" />Trả lại</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
