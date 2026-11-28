/** Chat nội bộ kiểu Messenger: nút trên thanh trên, cửa sổ chat góc phải, trang /chat */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { api, getToken } from '../api';
import { useAuth } from '../auth';
import { isOn } from '../features';
import { Modal, Loading, useToast } from './ui';
import I from './Icon';

const COLORS = ['#302e6d', '#1e63b5', '#0f766e', '#7c3aed', '#be185d', '#c2410c', '#12805c'];
const initials = (n = '') => n.trim().split(/\s+/).pop()?.[0]?.toUpperCase() || '?';
export const ChatAvatar = ({ name, id = 0, sz = 36, group, online }) => (
  <div className="chat-av" style={{ width: sz, height: sz, fontSize: sz * 0.42, background: group ? 'var(--primary)' : COLORS[id % COLORS.length] }}>
    {group ? <I n="users" size={sz * 0.5} /> : initials(name)}
    {online && <span className="chat-online" title="Đang online" />}
  </div>
);
const hm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (t) => {
  const d = new Date(t); const n = new Date(); const y = new Date(); y.setDate(n.getDate() - 1);
  if (d.toDateString() === n.toDateString()) return 'Hôm nay';
  if (d.toDateString() === y.toDateString()) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
};
const shortAgo = (t) => {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'vừa xong'; if (s < 3600) return `${Math.floor(s / 60)} phút`; if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} ngày`; return new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
};
const fsize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/* ================= Ngữ cảnh chat: kết nối thời gian thực, danh sách, cửa sổ ================= */
const ChatCtx = createContext(null);
export const useChat = () => useContext(ChatCtx);

export function ChatProvider({ children }) {
  const { user } = useAuth();
  const loc = useLocation();
  const [convs, setConvs] = useState(null);
  const [windows, setWindows] = useState([]); // [{id, min}]
  const listeners = useRef(new Set());
  const onChatPage = loc.pathname.startsWith('/chat');
  const pageRef = useRef(onChatPage); pageRef.current = onChatPage;
  const winRef = useRef(windows); winRef.current = windows;
  const timer = useRef();

  const reload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api.get('/chat/conversations').then(setConvs).catch(() => {}), 150);
  }, []);
  const openChat = useCallback((id, { focus = true } = {}) => {
    setWindows((w) => {
      const ex = w.find((x) => x.id === id);
      if (ex) return w.map((x) => (x.id === id ? { ...x, min: focus ? false : x.min } : x));
      return [{ id, min: false }, ...w].slice(0, 3);
    });
  }, []);
  const closeChat = useCallback((id) => setWindows((w) => w.filter((x) => x.id !== id)), []);
  const toggleMin = useCallback((id) => setWindows((w) => w.map((x) => (x.id === id ? { ...x, min: !x.min } : x))), []);
  const subscribe = useCallback((fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); }, []);

  const chatOn = isOn(user, 'chat');
  // cập nhật chấm "đang online" mỗi phút
  useEffect(() => { if (!user || !chatOn) return undefined; const t = setInterval(() => reload(), 60000); return () => clearInterval(t); }, [user, chatOn, reload]);
  useEffect(() => {
    if (!user || !chatOn) return undefined;
    reload();
    let es; let stop = false; let retry;
    const connect = async () => {
      try {
        const { token } = await api.get('/chat/stream-token');
        if (stop) return;
        es = new EventSource(`/api/chat/stream?t=${encodeURIComponent(token)}`);
        const fire = (type) => (e) => {
          const d = JSON.parse(e.data);
          listeners.current.forEach((fn) => fn(type, d));
          if (type !== 'typing') reload();
          // tin mới của người khác: tự bật cửa sổ chat (khi không ở trang Tin nhắn)
          if (type === 'message' && d.sender_id !== user.id && d.kind !== 'system' && !pageRef.current && window.innerWidth > 760) {
            if (!winRef.current.some((x) => x.id === d.conversation_id)) openChat(d.conversation_id, { focus: false });
          }
        };
        ['message', 'read', 'typing', 'recall', 'conversation'].forEach((t) => es.addEventListener(t, fire(t)));
        es.onerror = () => { if (es.readyState === 2 && !stop) { retry = setTimeout(connect, 5000); } };
      } catch { if (!stop) retry = setTimeout(connect, 10000); }
    };
    connect();
    return () => { stop = true; clearTimeout(retry); es?.close(); };
  }, [user, chatOn, reload, openChat]);

  const unread = (convs || []).filter((c) => c.unread > 0).length;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = unread ? `(${unread}) ${base}` : base;
  }, [unread]);

  const value = useMemo(() => ({ convs, reload, unread, windows, openChat, closeChat, toggleMin, subscribe, onChatPage }), [convs, reload, unread, windows, openChat, closeChat, toggleMin, subscribe, onChatPage]);
  return <ChatCtx.Provider value={value}>{children}</ChatCtx.Provider>;
}

/* ================= Danh sách cuộc trò chuyện ================= */
export function ConvList({ onPick, activeId, filter = '', limit }) {
  const { convs } = useChat();
  const { user } = useAuth();
  if (!convs) return <Loading />;
  const f = filter.trim().toLowerCase();
  const list = convs.filter((c) => !f || c.name.toLowerCase().includes(f)).slice(0, limit || 999);
  if (!list.length) return <div className="chat-empty">{f ? 'Không tìm thấy' : 'Chưa có cuộc trò chuyện nào'}</div>;
  return list.map((c) => (
    <button key={c.id} type="button" className={`chat-item ${c.unread ? 'unread' : ''} ${activeId === c.id ? 'on' : ''}`} onClick={() => onPick(c.id)}>
      <ChatAvatar name={c.name} id={c.peer?.id || c.id} group={c.is_group} sz={46} online={c.peer?.online} />
      <span className="chat-item-txt">
        <b className="ellipsis">{c.name}</b>
        <small className="ellipsis">{c.last ? `${c.last.sender_id === user.id && c.last.kind !== 'system' ? 'Bạn: ' : c.is_group && c.last.kind !== 'system' && c.last.sender_name ? `${c.last.sender_name.split(' ').pop()}: ` : ''}${c.last.text}` : 'Bắt đầu trò chuyện'}{c.last && ` · ${shortAgo(c.last.created_at)}`}</small>
      </span>
      {c.unread > 0 && <span className="chat-dot">{c.unread > 9 ? '9+' : c.unread}</span>}
    </button>
  ));
}

/* ================= Tạo cuộc trò chuyện mới / thêm người ================= */
export function NewChat({ onClose, onCreated, addTo }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [sel, setSel] = useState([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => api.get('/chat/users?q=' + encodeURIComponent(q)).then(setRes).catch(() => {}), 200); return () => clearTimeout(t); }, [q]);
  const toggle = (u) => setSel((s) => (s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]));
  const go = async () => {
    setBusy(true);
    try {
      if (addTo) { await api.post(`/chat/conversations/${addTo}/members`, { user_ids: sel.map((x) => x.id) }); onCreated(addTo); return; }
      const r = await api.post('/chat/conversations', { user_ids: sel.map((x) => x.id), group: sel.length > 1, title: title.trim() || undefined });
      onCreated(r.id);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal title={addTo ? 'Thêm người vào nhóm' : 'Tin nhắn mới'} onClose={onClose}
      footer={<><button className="btn btn-ghost right" onClick={onClose}>Huỷ</button><button className="btn" disabled={!sel.length || busy} onClick={go}>{addTo ? 'Thêm' : sel.length > 1 ? `Tạo nhóm (${sel.length + 1} người)` : 'Nhắn tin'}</button></>}>
      {sel.length > 0 && <div className="chat-chips">{sel.map((u) => <span key={u.id} className="chip">{u.full_name}<button type="button" onClick={() => toggle(u)}><I n="x" size={12} /></button></span>)}</div>}
      {!addTo && sel.length > 1 && <input placeholder="Tên nhóm (không bắt buộc) – vd: Dự án nhà máy Nam Định" value={title} onChange={(e) => setTitle(e.target.value)} style={{ marginBottom: 8 }} />}
      <input autoFocus placeholder="Tìm theo tên, tài khoản, phòng ban…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chat-pick">
        {res.map((u) => (
          <label key={u.id} className="chat-pick-row">
            <input type="checkbox" checked={sel.some((x) => x.id === u.id)} onChange={() => toggle(u)} />
            <ChatAvatar name={u.full_name} id={u.id} sz={34} />
            <span style={{ flex: 1, minWidth: 0 }}><b>{u.full_name}</b><br /><small className="muted">{[u.position, u.department_name, u.company_name].filter(Boolean).join(' · ')}</small></span>
          </label>
        ))}
        {!res.length && <div className="chat-empty">Không tìm thấy tài khoản</div>}
      </div>
    </Modal>
  );
}

/* ================= Khung trò chuyện ================= */
function upload(cid, file, onProgress) {
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/chat/conversations/${cid}/upload`);
    x.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'anh-dan.png'));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { let b = {}; try { b = JSON.parse(x.responseText); } catch { /* bỏ qua */ } x.status < 300 ? ok(b) : fail(new Error(b.error || 'Lỗi tải tệp')); };
    x.onerror = () => fail(new Error('Mất kết nối'));
    x.send(file);
  });
}

export function Conversation({ cid, compact, minimized, onClose, onMin, onExpand }) {
  const { user } = useAuth();
  const { subscribe, reload, closeChat } = useChat();
  const toast = useToast();
  const nav = useNavigate();
  const [conv, setConv] = useState(null);
  const [msgs, setMsgs] = useState(null);
  const [more, setMore] = useState(false);
  const [txt, setTxt] = useState('');
  const [typing, setTyping] = useState(null);
  const [prog, setProg] = useState(null);
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef(); const input = useRef(); const fileRef = useRef();
  const stick = useRef(true); const lastTyping = useRef(0); const typingTimer = useRef();
  const visible = !minimized;

  const loadConv = useCallback(() => api.get(`/chat/conversations/${cid}`).then(setConv).catch((e) => toast(e.message, 'err')), [cid, toast]);
  useEffect(() => {
    setMsgs(null); setConv(null); stick.current = true;
    loadConv();
    api.get(`/chat/conversations/${cid}/messages`).then((r) => { setMsgs(r.items); setMore(r.more); }).catch(() => setMsgs([]));
  }, [cid, loadConv]);
  const markRead = useCallback(() => { if (document.visibilityState === 'visible') api.post(`/chat/conversations/${cid}/read`, {}).catch(() => {}); }, [cid]);
  useEffect(() => { if (visible && msgs) markRead(); }, [visible, msgs?.length, markRead]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => subscribe((type, d) => {
    if (d.conversation_id !== cid && !(type === 'conversation' && d.id === cid)) return;
    if (type === 'message') { setMsgs((m) => (m && !m.some((x) => x.id === d.id) ? [...m, d] : m)); if (d.kind === 'system') loadConv(); if (d.sender_id !== user.id) setTyping(null); }
    if (type === 'recall') setMsgs((m) => m && m.map((x) => (x.id === d.id ? { ...x, deleted: true, body: null, url: null } : x)));
    if (type === 'read') setConv((c) => c && { ...c, members: c.members.map((x) => (x.id === d.user_id ? { ...x, last_read_id: d.last_read_id } : x)) });
    if (type === 'typing') { setTyping(d.name); clearTimeout(typingTimer.current); typingTimer.current = setTimeout(() => setTyping(null), 3500); }
    if (type === 'conversation') loadConv();
  }), [cid, subscribe, user.id, loadConv]);

  // cuộn xuống cuối khi có tin mới (nếu đang ở cuối)
  useEffect(() => { if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs, typing, prog, conv]);
  const onScroll = async () => {
    const el = box.current; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (el.scrollTop < 40 && more && msgs?.length) {
      const h = el.scrollHeight; setMore(false);
      const r = await api.get(`/chat/conversations/${cid}/messages?before=${msgs[0].id}`);
      setMsgs((m) => [...r.items, ...m]); setMore(r.more);
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - h; });
    }
  };
  const push = (m) => setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]));
  const send = async (body) => {
    const b = (body ?? txt).trim(); if (!b) return;
    if (body === undefined) setTxt('');
    stick.current = true;
    try { push(await api.post(`/chat/conversations/${cid}/messages`, { body: b })); } catch (e) { toast(e.message, 'err'); if (body === undefined) setTxt(b); }
  };
  const onType = (v) => {
    setTxt(v);
    if (Date.now() - lastTyping.current > 2500 && v) { lastTyping.current = Date.now(); api.post(`/chat/conversations/${cid}/typing`, {}).catch(() => {}); }
  };
  const sendFiles = async (files) => {
    for (const f of files) {
      stick.current = true; setProg({ name: f.name || 'Ảnh', p: 0 });
      try { push(await upload(cid, f, (p) => setProg({ name: f.name || 'Ảnh', p }))); } catch (e) { toast(e.message, 'err'); }
    }
    setProg(null);
  };
  const recall = async (m) => { if (!window.confirm('Thu hồi tin nhắn này với mọi người?')) return; try { await api.del(`/chat/messages/${m.id}`); } catch (e) { toast(e.message, 'err'); } };
  const rename = async () => { setMenu(false); const t = window.prompt('Tên nhóm mới', conv.title || conv.name); if (t?.trim()) { await api.put(`/chat/conversations/${cid}`, { title: t.trim() }); loadConv(); reload(); } };
  const leave = async () => { setMenu(false); if (!window.confirm('Rời khỏi nhóm này?')) return; await api.del(`/chat/conversations/${cid}/members/me`); reload(); closeChat(cid); if (!compact) nav('/chat'); };

  const others = conv ? conv.members.filter((x) => x.id !== user.id) : [];
  // người đã xem tới tin cuối cùng của mình
  const lastMine = msgs ? [...msgs].reverse().find((m) => m.sender_id === user.id && m.kind !== 'system') : null;
  const seenBy = lastMine ? others.filter((x) => x.last_read_id >= lastMine.id) : [];

  const head = (
    <div className="chat-head" onClick={compact ? onMin : undefined}>
      <ChatAvatar name={conv?.name} id={conv?.peer?.id || cid} group={conv?.is_group} sz={compact ? 32 : 40} online={conv?.peer?.online} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b className="ellipsis">{conv?.name || '…'}</b>
        <small className="ellipsis">{conv ? (conv.is_group ? `${conv.members.length} thành viên${conv.members.filter((x) => x.online).length > 1 ? ` · ${conv.members.filter((x) => x.online).length} đang online` : ''}` : (conv.peer?.online ? 'Đang online' : (conv.peer?.position || 'Tài khoản nội bộ'))) : ''}</small>
      </div>
      <div className="chat-head-acts" onClick={(e) => e.stopPropagation()}>
        {conv?.is_group && (
          <span style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={() => setMenu(!menu)} title="Tuỳ chọn nhóm"><I n="more" size={18} /></button>
            {menu && <><div className="feed-menu-bg" onClick={() => setMenu(false)} /><div className="feed-menu">
              <button onClick={() => { setMenu(false); setAdding(true); }}><I n="plus" />Thêm người</button>
              <button onClick={rename}><I n="edit" />Đổi tên nhóm</button>
              <div className="chat-members">{conv.members.map((x) => <div key={x.id}><ChatAvatar name={x.full_name} id={x.id} sz={22} online={x.online} />{x.full_name}</div>)}</div>
              <button onClick={leave} style={{ color: 'var(--red)' }}><I n="x" />Rời nhóm</button>
            </div></>}
          </span>
        )}
        {compact && <button className="icon-btn" onClick={onExpand} title="Mở trong trang Tin nhắn"><I n="external" size={16} /></button>}
        {compact && <button className="icon-btn" onClick={onMin} title="Thu nhỏ"><I n="arrow-down" size={16} /></button>}
        {compact && <button className="icon-btn" onClick={onClose} title="Đóng"><I n="x" size={18} /></button>}
      </div>
    </div>
  );
  if (minimized) return head;

  let lastDay = '';
  return (
    <>
      {head}
      <div className="chat-body" ref={box} onScroll={onScroll}>
        {!msgs ? <Loading /> : (
          <>
            {more && <div className="chat-empty">Kéo lên để xem tin cũ hơn…</div>}
            {!msgs.length && conv && (
              <div className="chat-intro"><ChatAvatar name={conv.name} id={conv.peer?.id || cid} group={conv.is_group} sz={64} /><b>{conv.name}</b><small className="muted">Hãy gửi lời chào để bắt đầu trò chuyện</small></div>
            )}
            {msgs.map((m, i) => {
              const day = dayLabel(m.created_at);
              const sep = day !== lastDay ? (lastDay = day) : null;
              if (m.kind === 'system') return <div key={m.id}>{sep && <div className="chat-day">{sep}</div>}<div className="chat-sys">{m.body}</div></div>;
              const mine = m.sender_id === user.id;
              const prev = msgs[i - 1]; const next = msgs[i + 1];
              const first = !prev || prev.sender_id !== m.sender_id || prev.kind === 'system' || sep || new Date(m.created_at) - new Date(prev.created_at) > 5 * 60000;
              const last = !next || next.sender_id !== m.sender_id || next.kind === 'system' || dayLabel(next.created_at) !== day || new Date(next.created_at) - new Date(m.created_at) > 5 * 60000;
              const emojiOnly = m.kind === 'text' && !m.deleted && /^\p{Extended_Pictographic}{1,3}$/u.test(m.body.replace(/\s|️/g, ''));
              return (
                <div key={m.id}>
                  {sep && <div className="chat-day">{sep}</div>}
                  {first && !mine && conv?.is_group && <div className="chat-name">{m.sender_name}</div>}
                  <div className={`chat-row ${mine ? 'mine' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''}`}>
                    {!mine && <span className="chat-row-av">{last && <ChatAvatar name={m.sender_name} id={m.sender_id} sz={28} />}</span>}
                    {mine && !m.deleted && <button className="chat-recall" onClick={() => recall(m)} title="Thu hồi"><I n="undo" size={14} /></button>}
                    <div className={`chat-bubble ${m.deleted ? 'deleted' : ''} ${m.kind !== 'text' && !m.deleted ? 'media' : ''} ${emojiOnly ? 'emoji' : ''}`} title={hm(m.created_at)}>
                      {m.deleted ? 'Tin nhắn đã bị thu hồi'
                        : m.kind === 'image' ? <a href={m.url} target="_blank" rel="noreferrer"><img src={m.url} alt={m.file_name} onLoad={() => stick.current && box.current && (box.current.scrollTop = box.current.scrollHeight)} /></a>
                          : m.kind === 'video' ? <video src={m.url} controls preload="metadata" />
                            : m.kind === 'file' ? <a className="chat-file" href={m.url} target="_blank" rel="noreferrer"><I n="file" size={22} /><span><b className="ellipsis">{m.file_name}</b><small>{fsize(m.size)}</small></span></a>
                              : <Linkified text={m.body} />}
                    </div>
                  </div>
                  {last && <div className={`chat-time ${mine ? 'mine' : ''}`}>{hm(m.created_at)}</div>}
                  {lastMine && m.id === lastMine.id && seenBy.length > 0 && (
                    <div className="chat-seen" title={`Đã xem: ${seenBy.map((x) => x.full_name).join(', ')}`}>
                      {conv.is_group ? seenBy.slice(0, 6).map((x) => <ChatAvatar key={x.id} name={x.full_name} id={x.id} sz={16} />) : <><I n="check-all" size={13} />Đã xem</>}
                    </div>
                  )}
                </div>
              );
            })}
            {prog && <div className="chat-row mine"><div className="chat-bubble"><small>{prog.name}</small><div className="feed-prog" style={{ width: 160 }}><i style={{ width: `${Math.round(prog.p * 100)}%` }} /></div></div></div>}
            {typing && <div className="chat-typing"><span /><span /><span /><small>{typing.split(' ').pop()} đang soạn tin…</small></div>}
          </>
        )}
      </div>
      <div className="chat-compose">
        <button className="icon-btn" title="Gửi ảnh, video, tệp" onClick={() => fileRef.current.click()}><I n="image" size={20} /></button>
        <input ref={fileRef} type="file" multiple hidden accept="image/*,video/mp4,video/webm,video/quicktime,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.txt" onChange={(e) => { sendFiles([...e.target.files]); e.target.value = ''; }} />
        <textarea ref={input} rows={1} placeholder="Aa" value={txt} onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); sendFiles(f); } }}
          onFocus={markRead} />
        {txt.trim() ? <button className="icon-btn chat-send" onClick={() => send()} title="Gửi (Enter)"><I n="send" size={20} /></button>
          : <button className="icon-btn chat-like" onClick={() => send('👍')} title="Gửi 👍"><I n="like" size={20} /></button>}
      </div>
      {adding && <NewChat addTo={cid} onClose={() => setAdding(false)} onCreated={() => { setAdding(false); loadConv(); reload(); }} />}
    </>
  );
}
const Linkified = ({ text }) => text.split(/(https?:\/\/[^\s]+)/g).map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a> : p));

/* ================= Nút Tin nhắn trên thanh trên ================= */
export function MessengerButton() {
  const { unread, openChat, onChatPage, reload } = useChat();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const pick = (id) => { setOpen(false); if (onChatPage || window.innerWidth <= 760) nav(`/chat?c=${id}`); else openChat(id); };
  return (
    <div className="bell">
      <button className="icon-btn" onClick={() => { setOpen(!open); if (!open) reload(); }} aria-label="Tin nhắn" title="Tin nhắn">
        <I n="comment-round" size={18} />{unread > 0 && <span className="bell-dot">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && <>
        <div className="feed-menu-bg" onClick={() => setOpen(false)} />
        <div className="chat-drop">
          <div className="row" style={{ marginBottom: 8 }}>
            <h3 style={{ flex: 1 }}>Tin nhắn</h3>
            <button className="icon-btn" title="Tin nhắn mới" onClick={() => { setOpen(false); setCreating(true); }}><I n="edit" size={18} /></button>
          </div>
          <input placeholder="Tìm cuộc trò chuyện…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />
          <div className="chat-drop-list"><ConvList onPick={pick} filter={q} limit={15} /></div>
          <Link to="/chat" className="chat-drop-all" onClick={() => setOpen(false)}>Xem tất cả trong Tin nhắn</Link>
        </div>
      </>}
      {creating && <NewChat onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); reload(); pick(id); }} />}
    </div>
  );
}

/* ================= Cửa sổ chat góc phải ================= */
export function ChatDock() {
  const { windows, closeChat, toggleMin, onChatPage } = useChat();
  const nav = useNavigate();
  if (onChatPage || !windows.length) return null;
  return (
    <div className="chat-dock">
      {windows.map((w) => (
        <div key={w.id} className={`chat-win card ${w.min ? 'min' : ''}`}>
          <Conversation cid={w.id} compact minimized={w.min} onClose={() => closeChat(w.id)} onMin={() => toggleMin(w.id)} onExpand={() => { closeChat(w.id); nav(`/chat?c=${w.id}`); }} />
        </div>
      ))}
    </div>
  );
}
