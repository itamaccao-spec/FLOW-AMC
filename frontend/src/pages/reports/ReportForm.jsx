import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { Field, Stars, Loading, useToast } from '../../components/ui';
import { CustomFieldsInput } from '../../components/CustomFields';
import { REPORT_TYPES, todayStr } from '../../constants';
import I from '../../components/Icon';

const emptyItem = () => ({ content: '', result: '', progress: '', hours: '', task_id: '' });

const SECTIONS = {
  daily: { summary: 'Tóm tắt kết quả trong ngày', next_plan: 'Kế hoạch ngày mai' },
  weekly: { summary: 'Tổng kết tuần', next_plan: 'Kế hoạch tuần tới' },
  monthly: { summary: 'Tổng kết tháng / mức độ hoàn thành chỉ tiêu', next_plan: 'Kế hoạch tháng tới' },
};

export default function ReportForm() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [type, setType] = useState(sp.get('type') || 'daily');
  const [date, setDate] = useState(sp.get('date') || todayStr());
  const [period, setPeriod] = useState(null);
  const [suggest, setSuggest] = useState({ tasks: [], previous_plan: null });
  const [form, setForm] = useState({ summary: '', issues: '', proposals: '', next_plan: '', self_score: null, items: [emptyItem()] });
  const [loading, setLoading] = useState(!!id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reviewNote, setReviewNote] = useState(null);
  const [rform, setRform] = useState(null); // mẫu báo cáo tùy chỉnh
  const [custom, setCustom] = useState({});

  // Sửa báo cáo có sẵn
  useEffect(() => {
    if (!id) return;
    api.get(`/reports/${id}`).then((r) => {
      if (!r.permissions.edit) { nav(`/reports/${id}`, { replace: true }); return; }
      setType(r.type);
      setDate(r.period_start);
      setPeriod({ label: r.period_label });
      if (r.form) setRform(r.form);
      setCustom(r.custom || {});
      if (r.status === 'rejected') setReviewNote({ by: r.reviewer_name, comment: r.review_comment });
      setForm({
        summary: r.summary || '', issues: r.issues || '', proposals: r.proposals || '', next_plan: r.next_plan || '',
        self_score: r.self_score,
        items: r.items.length ? r.items.map((i) => ({ content: i.content, result: i.result || '', progress: i.progress ?? '', hours: i.hours ?? '', task_id: i.task_id || '' })) : [emptyItem()],
      });
      setLoading(false);
    }).catch((e) => { setErr(e.message); setLoading(false); });
  }, [id, nav]);

  // Kỳ báo cáo + gợi ý
  useEffect(() => {
    if (id) { api.get('/reports/suggest' + qs({ type, date })).then(setSuggest); return; }
    api.get('/report-forms/for-me' + qs({ type })).then(setRform).catch(() => setRform(null));
    api.get('/reports/period' + qs({ type, date })).then(setPeriod).catch((e) => setErr(e.message));
    api.get('/reports/suggest' + qs({ type, date })).then(setSuggest);
  }, [type, date, id]);

  const setItem = (i, k, v) => setForm((f) => ({ ...f, items: f.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const addItem = () => setForm((f) => ({ ...f, items: [...f.items, emptyItem()] }));
  const removeItem = (i) => setForm((f) => ({ ...f, items: f.items.length > 1 ? f.items.filter((_, j) => j !== i) : [emptyItem()] }));
  const addTasks = () => {
    const used = new Set(form.items.map((i) => String(i.task_id)));
    const add = suggest.tasks.filter((t) => !used.has(String(t.id)))
      .map((t) => ({ content: t.title, result: '', progress: t.progress, hours: '', task_id: t.id }));
    setForm((f) => ({ ...f, items: [...f.items.filter((i) => i.content.trim()), ...add] }));
  };

  const save = async (submit) => {
    setErr('');
    const items = form.items.filter((i) => i.content.trim()).map((i) => ({
      content: i.content.trim(), result: i.result || null,
      progress: i.progress === '' ? null : Number(i.progress), hours: i.hours === '' ? null : Number(i.hours),
      task_id: i.task_id ? Number(i.task_id) : null,
    }));
    const missing = submit && rform ? rform.fields.find((f) => f.required && (custom[f.key] === undefined || custom[f.key] === '' || (Array.isArray(custom[f.key]) && !custom[f.key].length))) : null;
    if (missing) return setErr(`Vui lòng điền "${missing.label}"`);
    const hasCustom = rform && Object.values(custom).some((x) => x !== '' && x != null && !(Array.isArray(x) && !x.length));
    if (submit && !items.length && !form.summary.trim() && !hasCustom) return setErr('Vui lòng nhập ít nhất 1 công việc hoặc phần tóm tắt');
    setBusy(true);
    try {
      const body = { ...form, items, submit, form_id: rform?.id || null, custom: rform ? custom : null };
      const r = id ? await api.put(`/reports/${id}`, body) : await api.post('/reports', { ...body, type, date });
      toast(submit ? 'Đã nộp báo cáo' : 'Đã lưu nháp');
      nav(`/reports/${r.id}`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  const labels = SECTIONS[type];
  const existing = !id && period?.existing;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{id ? 'Sửa báo cáo' : 'Lập báo cáo mới'}</h1>
          <div className="sub">{REPORT_TYPES[type]}</div>
        </div>
      </div>

      {reviewNote && <div className="warn"><b>Báo cáo bị trả lại</b> bởi {reviewNote.by}: {reviewNote.comment}</div>}
      {err && <div className="error">{err}</div>}

      <div className="card">
        <div className="period-box">
          {!id && (
            <div className="seg">
              {Object.entries(REPORT_TYPES).map(([k, v]) => (
                <button key={k} type="button" className={type === k ? 'active' : ''} onClick={() => setType(k)}>{v.replace('Báo cáo ', '').replace(/^./, (c) => c.toUpperCase())}</button>
              ))}
            </div>
          )}
          {!id && <input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />}
          <div><b>Kỳ báo cáo:</b> {period?.label}</div>
          {period?.deadline && <div className="muted">Hạn nộp: {period.deadline}</div>}
        </div>
        {existing && (
          <div className="warn mt">
            Bạn đã có báo cáo cho kỳ này. <Link to={`/reports/${existing.id}`}>Mở báo cáo đã có →</Link>
          </div>
        )}
        {suggest.previous_plan && (
          <div className="info mt"><b>Kế hoạch đã đặt ra ({suggest.previous_plan.label}):</b><div className="pre">{suggest.previous_plan.next_plan}</div></div>
        )}
      </div>

      {rform && (
        <div className="card">
          <div className="card-head"><h2>{rform.name}</h2><small className="muted">Mẫu báo cáo của đơn vị · trường có * là bắt buộc</small></div>
          {rform.description && <p className="muted">{rform.description}</p>}
          <CustomFieldsInput fields={rform.fields} value={custom} onChange={setCustom} />
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Chi tiết công việc</h2>
          <div className="row">
            {suggest.tasks.length > 0 && <button className="btn btn-ghost btn-sm" type="button" onClick={addTasks}><I n="download" />Thêm từ đầu việc đang làm ({suggest.tasks.length})</button>}
            <button className="btn btn-sm" type="button" onClick={addItem}><I n="plus" />Thêm dòng</button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="items-table">
            <thead><tr><th style={{ width: 30 }}>#</th><th>Nội dung công việc *</th><th>Kết quả đạt được</th><th style={{ width: 170 }}>Đầu việc liên kết</th><th style={{ width: 90 }}>Tiến độ %</th><th style={{ width: 80 }}>Số giờ</th><th style={{ width: 36 }}></th></tr></thead>
            <tbody>
              {form.items.map((it, i) => (
                <tr key={i}>
                  <td className="muted">{i + 1}</td>
                  <td><textarea rows={2} value={it.content} onChange={(e) => setItem(i, 'content', e.target.value)} placeholder="Đã làm gì…" /></td>
                  <td><textarea rows={2} value={it.result} onChange={(e) => setItem(i, 'result', e.target.value)} placeholder="Kết quả / sản phẩm…" /></td>
                  <td>
                    <select value={it.task_id} onChange={(e) => setItem(i, 'task_id', e.target.value)}>
                      <option value="">— Không —</option>
                      {suggest.tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                      {it.task_id && !suggest.tasks.some((t) => String(t.id) === String(it.task_id)) && <option value={it.task_id}>Đầu việc #{it.task_id}</option>}
                    </select>
                  </td>
                  <td><input type="number" min={0} max={100} value={it.progress} onChange={(e) => setItem(i, 'progress', e.target.value)} /></td>
                  <td><input type="number" min={0} step={0.5} value={it.hours} onChange={(e) => setItem(i, 'hours', e.target.value)} /></td>
                  <td><button type="button" className="icon-btn" onClick={() => removeItem(i)} aria-label="Xóa dòng"><I n="trash" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>Tiến độ của dòng có liên kết đầu việc sẽ tự cập nhật vào đầu việc khi nộp báo cáo.</small>
      </div>

      <div className="card">
        <div className="form-grid">
          <Field label={labels.summary}><textarea rows={4} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Field>
          <Field label="Khó khăn, vướng mắc"><textarea rows={4} value={form.issues} onChange={(e) => setForm({ ...form, issues: e.target.value })} /></Field>
          <Field label="Đề xuất, kiến nghị"><textarea rows={4} value={form.proposals} onChange={(e) => setForm({ ...form, proposals: e.target.value })} /></Field>
          <Field label={labels.next_plan}><textarea rows={4} value={form.next_plan} onChange={(e) => setForm({ ...form, next_plan: e.target.value })} /></Field>
          <Field label="Tự đánh giá"><Stars value={form.self_score} onChange={(v) => setForm({ ...form, self_score: v })} /></Field>
        </div>
      </div>

      <div className="row mt">
        <button className="btn btn-ghost" onClick={() => nav(-1)} disabled={busy}>Hủy</button>
        <div className="right row">
          <button className="btn btn-ghost" onClick={() => save(false)} disabled={busy || existing}>Lưu nháp</button>
          <button className="btn btn-green" onClick={() => save(true)} disabled={busy || existing}>Nộp báo cáo</button>
        </div>
      </div>
    </>
  );
}
