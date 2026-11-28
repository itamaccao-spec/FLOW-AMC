import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useChat, ConvList, Conversation, NewChat } from '../../components/Chat';
import I from '../../components/Icon';

/** Trang Tin nhắn (toàn màn hình, kiểu Messenger) */
export default function Messenger() {
  const [sp, setSp] = useSearchParams();
  const { reload, convs } = useChat();
  const cid = Number(sp.get('c')) || null;
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const pick = (id) => setSp({ c: id });
  return (
    <div className={`messenger card ${cid ? 'has-conv' : ''}`}>
      <aside className="messenger-list">
        <div className="row" style={{ padding: '14px 14px 8px' }}>
          <h1 style={{ flex: 1, fontSize: 22 }}>Tin nhắn</h1>
          <button className="btn btn-sm" onClick={() => setCreating(true)}><I n="edit" />Tin nhắn mới</button>
        </div>
        <div style={{ padding: '0 14px 8px' }}><input placeholder="Tìm cuộc trò chuyện…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="messenger-scroll"><ConvList onPick={pick} activeId={cid} filter={q} /></div>
      </aside>
      <section className="messenger-main">
        {cid ? (
          <>
            <button className="btn btn-ghost btn-sm messenger-back" onClick={() => setSp({})}><I n="left" />Danh sách</button>
            <Conversation key={cid} cid={cid} />
          </>
        ) : (
          <div className="chat-intro" style={{ margin: 'auto' }}>
            <I n="comment-round" size={56} style={{ color: 'var(--primary)' }} />
            <b>Chat nội bộ AMACCAO FLOW</b>
            <small className="muted">{convs?.length ? 'Chọn một cuộc trò chuyện bên trái' : 'Bấm "Tin nhắn mới" để nhắn cho đồng nghiệp hoặc tạo nhóm'}</small>
          </div>
        )}
      </section>
      {creating && <NewChat onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); reload(); pick(id); }} />}
    </div>
  );
}
