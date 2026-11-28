import { useAuth } from '../auth';
import { isOn } from '../features';
/**
 * Hỏi AI về số liệu đang xem (Công nợ, Báo cáo tài chính…). Dùng các khóa ở Quản trị → Kết nối AI.
 * endpoint: POST nhận { question, history, ...extra() } trả { answer, ai }.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Modal } from './ui';
import I from './Icon';

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
/** Hiển thị câu trả lời: **đậm**, dòng "- " thành gạch đầu dòng */
export function AiText({ text }) {
  const html = esc(text).split('\n').map((l) => {
    const b = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#{1,4}\s*/, '');
    return /^\s*[-*•]\s+/.test(l) ? `<li>${b.replace(/^\s*[-*•]\s+/, '')}</li>` : b ? `<p>${b}</p>` : '';
  }).join('').replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
  return <div className="ai-text" dangerouslySetInnerHTML={{ __html: html }} />;
}

function AskAIInner({ title, endpoint, extra, suggestions = [], label = 'Hỏi AI', className = 'btn btn-ghost', autoAsk, icon = 'zap', hint, placeholder = 'Gõ câu hỏi về số liệu đang xem…' }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
  const send = async (text) => {
    const question = (text ?? q).trim();
    if (!question || busy) return;
    setQ(''); const hist = msgs.filter((m) => !m.err).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: 'user', text: question }]); setBusy(true);
    try {
      const r = await api.post(endpoint, { question, history: hist, ...(extra ? extra() : {}) });
      setMsgs((m) => [...m, { role: 'ai', text: r.answer, ai: r.ai }]);
    } catch (e) { setMsgs((m) => [...m, { role: 'ai', err: true, text: e.message }]); } finally { setBusy(false); }
  };
  return (<>
    <button className={className} onClick={() => { setOpen(true); if (autoAsk && !msgs.length) send(autoAsk); }} title={hint || 'Hỏi đáp, tóm tắt số liệu bằng AI'}><I n={icon} />{label}</button>
    {open && (
      <Modal wide title={`Hỏi AI – ${title}`} onClose={() => setOpen(false)}
        footer={<form className="ai-ask-in" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
          <button className="btn" disabled={busy || !q.trim()}><I n="send" />Hỏi</button>
          {msgs.length > 0 && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setMsgs([])}>Xóa</button>}
        </form>}>
        <div className="ai-chat">
          {!msgs.length && <div className="muted" style={{ fontSize: 13 }}>AI trả lời dựa trên số liệu anh/chị đang được xem trong mục này. Kiểm tra lại số liệu quan trọng trước khi dùng.</div>}
          {!msgs.length && <div className="ai-sugg">{suggestions.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>}
          {msgs.map((m, i) => (
            <div key={i} className={`ai-msg ${m.role}${m.err ? ' err' : ''}`}>
              {m.role === 'user' ? m.text : m.err ? m.text : <AiText text={m.text} />}
              {m.ai && <small className="muted ai-meta">{m.ai} · <button className="link" onClick={() => { navigator.clipboard?.writeText(m.text.replace(/\*\*/g, '')); }}>Sao chép</button></small>}
            </div>
          ))}
          {busy && <div className="ai-msg ai muted">Đang phân tích số liệu…</div>}
          <div ref={end} />
        </div>
      </Modal>
    )}
  </>);
}

/** Ẩn khi quản trị tắt tính năng "Hỏi AI" */
export default function AskAI(props) {
  const { user } = useAuth();
  return isOn(user, 'ai_ask') ? <AskAIInner {...props} /> : null;
}
