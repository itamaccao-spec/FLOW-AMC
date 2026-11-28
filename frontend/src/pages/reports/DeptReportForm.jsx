import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { Field, Loading, StatusBadge, Badge, useToast } from '../../components/ui';
import { REPORT_STATUS, todayStr } from '../../constants';
import I from '../../components/Icon';

const FIELDS = [
  ['summary', 'Tóm tắt chung', 3],
  ['achievements', 'Kết quả công việc nổi bật', 10],
  ['issues', 'Khó khăn, vướng mắc', 5],
  ['proposals', 'Đề xuất, kiến nghị lên Ban Giám đốc', 5],
  ['next_plan', 'Kế hoạch kỳ tới', 5],
];

export default function DeptReportForm() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [type, setType] = useState(sp.get('type') || 'weekly');
  const [date, setDate] = useState(todayStr());
  const [comp, setComp] = useState(null);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id) {
      api.get(`/dept-reports/${id}`).then(async (r) => {
        if (!r.permissions.edit) return nav(`/dept-reports/${id}`, { replace: true });
        setType(r.type);
        setDate(r.period_start);
        setForm(Object.fromEntries(FIELDS.map(([k]) => [k, r[k] || ''])));
        setComp(await api.get('/dept-reports/compose' + qs({ type: r.type, date: r.period_start, department_id: r.department_id })));
      }).catch((e) => setErr(e.message));
      return;
    }
    api.get('/dept-reports/compose' + qs({ type, date })).then((c) => {
      setComp(c);
      setForm({ ...c.draft });
    }).catch((e) => setErr(e.message));
  }, [id, type, date, nav]);

  const regenerate = () => setForm({ ...comp.draft });

  const save = async (submit) => {
    setBusy(true);
    setErr('');
    try {
      const r = id ? await api.put(`/dept-reports/${id}`, { ...form, submit }) : await api.post('/dept-reports', { ...form, type, date, submit });
      toast(submit ? 'Đã gửi báo cáo lên Ban Giám đốc' : 'Đã lưu nháp');
      nav(`/dept-reports/${r.id}`);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (err && !comp) return <div className="error">{err}</div>;
  if (!comp || !form) return <Loading />;
  const s = comp.stats;
  const existing = !id && comp.existing;

  return (
    <>
      <div className="page-head">
        <div><h1>{id ? 'Sửa' : 'Lập'} báo cáo phòng ban</h1><div className="sub">{comp.department.name} · {comp.department.company_name}</div></div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="card">
        <div className="period-box">
          {!id && (
            <div className="seg">
              {[['daily', 'Ngày'], ['weekly', 'Tuần'], ['monthly', 'Tháng']].map(([k, v]) =>
                <button key={k} className={type === k ? 'active' : ''} onClick={() => setType(k)}>{v}</button>)}
            </div>
          )}
          {!id && <input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />}
          <div><b>Kỳ:</b> {comp.period.label}</div>
        </div>
        {existing && <div className="warn mt">Phòng đã có báo cáo cho kỳ này. <Link to={`/dept-reports/${existing.id}`}>Mở báo cáo →</Link></div>}
      </div>

      <div className="grid detail-grid">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-head" style={{ margin: 0 }}>
            <h2>Nội dung báo cáo</h2>
            <button className="btn btn-ghost btn-sm" onClick={regenerate}><I n="refresh" />Tổng hợp lại từ báo cáo nhân viên</button>
          </div>
          <div className="info">Nội dung đã được tự động tổng hợp từ báo cáo của nhân viên trong kỳ. Hãy biên tập lại trước khi gửi.</div>
          {FIELDS.map(([k, label, rows]) => (
            <Field key={k} label={label}><textarea rows={rows} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>
          ))}
          <div className="row">
            <button className="btn btn-ghost" onClick={() => nav(-1)}>Hủy</button>
            <div className="right row">
              <button className="btn btn-ghost" disabled={busy || existing} onClick={() => save(false)}>Lưu nháp</button>
              <button className="btn btn-green" disabled={busy || existing} onClick={() => save(true)}>Gửi Ban Giám đốc</button>
            </div>
          </div>
        </div>
        <div>
          <div className="card">
            <h2>Số liệu tự động</h2>
            <dl className="kv" style={{ gridTemplateColumns: '1fr auto' }}>
              <dt>Nhân sự</dt><dd>{s.members}</dd>
              <dt>Đã nộp báo cáo</dt><dd>{s.submitted}</dd>
              <dt>Đã duyệt</dt><dd>{s.approved}</dd>
              <dt>Nộp muộn</dt><dd>{s.late}</dd>
              <dt>Tổng giờ làm</dt><dd>{s.total_hours}</dd>
              <dt>Điểm đánh giá TB</dt><dd>{s.avg_rating ?? '—'}</dd>
              <dt>Đầu việc đang mở</dt><dd>{s.tasks.open}</dd>
              <dt>Hoàn thành trong kỳ</dt><dd>{s.tasks.done_in_period}</dd>
              <dt>Quá hạn</dt><dd className={s.tasks.overdue ? 'overdue' : ''}>{s.tasks.overdue}</dd>
            </dl>
            {s.missing.length > 0 && <div className="warn mt"><b>Chưa nộp:</b> {s.missing.join(', ')}</div>}
          </div>
          <div className="card">
            <h2>Báo cáo nhân viên</h2>
            {comp.members.map((m) => (
              <div key={m.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span>{m.full_name}</span>
                <span className="right">{m.report_id
                  ? <Link to={`/reports/${m.report_id}`} target="_blank"><StatusBadge map={REPORT_STATUS} value={m.status} /></Link>
                  : <Badge color="red">Chưa nộp</Badge>}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
