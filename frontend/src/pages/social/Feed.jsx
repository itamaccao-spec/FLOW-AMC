import { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getToken } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Modal, Loading, Empty, Badge, useToast } from '../../components/ui';
import I from '../../components/Icon';

/* ---------- tiện ích ---------- */
const KIND_STYLE = {
  news: ['news', 'blue'], announcement: ['megaphone', 'amber'], decision: ['gavel', 'red'], event: ['calendar-days', 'green'], celebrate: ['party', 'green'],
};
const REACT = { like: ['👍', 'Thích', '#1e63b5'], love: ['❤️', 'Yêu thích', '#e0245e'], clap: ['👏', 'Hoan nghênh', '#a15c00'], haha: ['😆', 'Haha', '#a15c00'], wow: ['😮', 'Wow', '#a15c00'], sad: ['😢', 'Buồn', '#a15c00'] };
const ago = (t) => {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'Vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} ngày`;
  return new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const initials = (n = '') => n.trim().split(/\s+/).pop()?.[0]?.toUpperCase() || '?';
const COLORS = ['#302e6d', '#1e63b5', '#0f766e', '#7c3aed', '#be185d', '#c2410c', '#12805c'];
const Avatar = ({ name, id = 0, sz = 40 }) => <div className="feed-av" style={{ width: sz, height: sz, fontSize: sz * 0.42, background: COLORS[id % COLORS.length] }}>{initials(name)}</div>;
// tự nhận đường link trong nội dung
const Linkify = ({ text }) => text.split(/(https?:\/\/[^\s]+)/g).map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a> : p));

/** Nén ảnh lớn trước khi tải lên (giữ GIF) */
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5 * 1048576) return file;
  const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = URL.createObjectURL(file); });
  const k = Math.min(1, 2560 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
}
/** Tải tệp lên có tiến trình */
function uploadFile(file, onProgress) {
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/feed/upload');
    x.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { let b = {}; try { b = JSON.parse(x.responseText); } catch { /* bỏ qua */ } x.status < 300 ? ok(b) : fail(new Error(b.error || `Lỗi tải lên (${x.status})`)); };
    x.onerror = () => fail(new Error('Mất kết nối khi tải lên'));
    x.send(file);
  });
}

/* ---------- Soạn / sửa bài ---------- */
function Editor({ post, meta, onClose, onSaved }) {
  const toast = useToast();
  const companies = useFetch(() => api.get('/companies'), []);
  const depts = useFetch(() => api.get('/departments'), []);
  const [f, setF] = useState(() => post ? {
    kind: post.kind, title: post.title || '', body: post.body, audience: { all: !!post.audience.all, company_ids: post.audience.company_ids || [], department_ids: post.audience.department_ids || [] },
    pinned: post.pinned, require_ack: post.require_ack, allow_comments: post.allow_comments, notify: false,
  } : { kind: 'news', title: '', body: '', audience: { all: true, company_ids: [], department_ids: [] }, pinned: false, require_ack: false, allow_comments: true, notify: true });
  const [media, setMedia] = useState(post ? post.media : []);
  const [ups, setUps] = useState([]); // đang tải: {key, name, p, err}
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(); const [accept, setAccept] = useState('');
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const setKind = (k) => setF((o) => ({ ...o, kind: k, require_ack: k === 'decision' ? true : o.require_ack }));
  const pick = (acc) => { setAccept(acc); setTimeout(() => fileRef.current.click(), 0); };
  const addFiles = async (files) => {
    for (const raw of files) {
      const key = Math.random().toString(36).slice(2);
      setUps((u) => [...u, { key, name: raw.name, p: 0 }]);
      try {
        const file = await shrinkImage(raw);
        const m = await uploadFile(file, (p) => setUps((u) => u.map((x) => (x.key === key ? { ...x, p } : x))));
        setMedia((a) => [...a, m]);
        setUps((u) => u.filter((x) => x.key !== key));
      } catch (e) { setUps((u) => u.map((x) => (x.key === key ? { ...x, err: e.message } : x))); }
    }
  };
  const toggleIn = (k, id) => set('audience', { ...f.audience, [k]: f.audience[k].includes(id) ? f.audience[k].filter((x) => x !== id) : [...f.audience[k], id] });
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, title: f.title.trim() || null, media_ids: media.map((m) => m.id) };
      if (post) await api.put(`/feed/${post.id}`, body); else await api.post('/feed', body);
      toast(post ? 'Đã cập nhật bài viết' : 'Đã đăng bài'); onSaved();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const uploading = ups.some((u) => !u.err);
  return (
    <Modal wide title={post ? 'Sửa bài viết' : 'Tạo bài viết'} onClose={onClose}
      footer={<><span className="muted" style={{ fontSize: 13 }}>{f.audience.all ? 'Gửi tới toàn tập đoàn' : `Gửi tới ${f.audience.company_ids.length} công ty, ${f.audience.department_ids.length} phòng ban`}</span>
        <button className="btn btn-ghost right" onClick={onClose}>Hủy</button>
        <button className="btn" disabled={busy || uploading} onClick={save}>{busy ? 'Đang đăng…' : uploading ? 'Đang tải tệp…' : post ? 'Lưu' : 'Đăng bài'}</button></>}>
      <div className="seg" style={{ marginBottom: 12 }}>
        {Object.entries(meta.kinds).map(([k, l]) => <button key={k} type="button" className={f.kind === k ? 'on' : ''} onClick={() => setKind(k)}><I n={KIND_STYLE[k][0]} />{l}</button>)}
      </div>
      <input className="feed-title-in" placeholder="Tiêu đề (không bắt buộc) – vd: Quyết định số 15/QĐ-AMC về…" value={f.title} onChange={(e) => set('title', e.target.value)} />
      <textarea className="feed-body-in" placeholder="Nội dung thông báo, tin tức…" value={f.body} onChange={(e) => set('body', e.target.value)} rows={7} />
      {(media.length > 0 || ups.length > 0) && (
        <div className="feed-up-grid">
          {media.map((m) => (
            <div key={m.id} className="feed-up-item">
              {m.kind === 'image' ? <img src={m.url} alt="" /> : m.kind === 'video' ? <video src={m.url} preload="metadata" muted /> : <div className="feed-up-file"><I n="file" size={22} /><small>{m.file_name}</small></div>}
              {m.kind === 'video' && <span className="feed-up-tag"><I n="film" size={12} />Video</span>}
              <button type="button" className="feed-up-x" onClick={() => setMedia((a) => a.filter((x) => x.id !== m.id))} aria-label="Bỏ"><I n="x" size={14} /></button>
            </div>
          ))}
          {ups.map((u) => (
            <div key={u.key} className="feed-up-item feed-up-file">
              <small>{u.name}</small>
              {u.err ? <small style={{ color: 'var(--red)' }}>{u.err} <a onClick={() => setUps((x) => x.filter((y) => y.key !== u.key))}>Bỏ</a></small>
                : <div className="feed-prog"><i style={{ width: `${Math.round(u.p * 100)}%` }} /></div>}
            </div>
          ))}
        </div>
      )}
      <div className="feed-add-bar">
        <span>Thêm vào bài viết</span>
        <button type="button" className="icon-btn" title="Ảnh" onClick={() => pick('image/*')}><I n="image" size={20} style={{ color: '#12805c' }} /></button>
        <button type="button" className="icon-btn" title={`Video (tối đa ${meta.limits.video}MB)`} onClick={() => pick('video/mp4,video/webm,video/quicktime')}><I n="video" size={20} style={{ color: '#c0352b' }} /></button>
        <button type="button" className="icon-btn" title="Tài liệu: PDF, Word, Excel, PowerPoint, ZIP" onClick={() => pick('.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.txt')}><I n="clip" size={20} style={{ color: '#1e63b5' }} /></button>
        <input ref={fileRef} type="file" multiple hidden accept={accept} onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
      </div>
      <div className="feed-opts">
        <div>
          <b>Ai được xem</b>
          <label className="row"><input type="radio" checked={f.audience.all} onChange={() => set('audience', { ...f.audience, all: true })} /><I n="globe" />Toàn tập đoàn</label>
          <label className="row"><input type="radio" checked={!f.audience.all} onChange={() => set('audience', { ...f.audience, all: false })} /><I n="users" />Chọn công ty / phòng ban</label>
          {!f.audience.all && (
            <div className="feed-aud">
              {(companies.data || []).map((c) => (
                <div key={c.id}>
                  <label className="row"><input type="checkbox" checked={f.audience.company_ids.includes(c.id)} onChange={() => toggleIn('company_ids', c.id)} /><b>{c.name}</b> <small className="muted">(cả công ty)</small></label>
                  {!f.audience.company_ids.includes(c.id) && (depts.data || []).filter((d) => d.company_id === c.id).map((d) => (
                    <label key={d.id} className="row" style={{ paddingLeft: 22 }}><input type="checkbox" checked={f.audience.department_ids.includes(d.id)} onChange={() => toggleIn('department_ids', d.id)} />{d.name}</label>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <b>Tùy chọn</b>
          <label className="row"><input type="checkbox" checked={f.require_ack} onChange={(e) => set('require_ack', e.target.checked)} />Yêu cầu nhân viên bấm "Đã đọc & nắm rõ"</label>
          <label className="row"><input type="checkbox" checked={f.pinned} onChange={(e) => set('pinned', e.target.checked)} />Ghim lên đầu bảng tin</label>
          <label className="row"><input type="checkbox" checked={f.allow_comments} onChange={(e) => set('allow_comments', e.target.checked)} />Cho phép bình luận</label>
          <label className="row"><input type="checkbox" checked={f.notify} onChange={(e) => set('notify', e.target.checked)} />Gửi thông báo (chuông) tới người nhận</label>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Danh sách đã xem / xác nhận ---------- */
function Readers({ post, onClose }) {
  const { data, loading } = useFetch(() => api.get(`/feed/${post.id}/readers`), [post.id]);
  const [tab, setTab] = useState(post.require_ack ? 'acked' : 'seen');
  const [s, setS] = useState('');
  const all = data || [];
  const groups = { acked: all.filter((u) => u.acked_at), seen: all.filter((u) => u.seen_at && !(post.require_ack && u.acked_at)), none: all.filter((u) => !u.seen_at) };
  const rows = groups[tab].filter((u) => !s || `${u.full_name} ${u.department_name} ${u.company_name}`.toLowerCase().includes(s.toLowerCase()));
  const csv = () => {
    const st = (u) => (u.acked_at ? 'Đã xác nhận' : u.seen_at ? 'Đã xem' : 'Chưa xem');
    const txt = '﻿' + [['Họ tên', 'Công ty', 'Phòng ban', 'Trạng thái', 'Thời điểm xem', 'Thời điểm xác nhận'], ...all.map((u) => [u.full_name, u.company_name, u.department_name, st(u), u.seen_at ? new Date(u.seen_at).toLocaleString('vi-VN') : '', u.acked_at ? new Date(u.acked_at).toLocaleString('vi-VN') : ''])]
      .map((l) => l.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = `tinh-hinh-doc-bai-${post.id}.csv`; a.click();
  };
  return (
    <Modal wide title="Tình hình đọc bài" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={csv} disabled={!all.length}><I n="download" />Xuất danh sách</button><button className="btn right" onClick={onClose}>Đóng</button></>}>
      {loading ? <Loading /> : <>
        <div className="tabs" style={{ marginTop: 0 }}>
          {post.require_ack && <button className={`tab ${tab === 'acked' ? 'active' : ''}`} onClick={() => setTab('acked')}>Đã xác nhận ({groups.acked.length})</button>}
          <button className={`tab ${tab === 'seen' ? 'active' : ''}`} onClick={() => setTab('seen')}>{post.require_ack ? 'Đã xem, chưa xác nhận' : 'Đã xem'} ({groups.seen.length})</button>
          <button className={`tab ${tab === 'none' ? 'active' : ''}`} onClick={() => setTab('none')}>Chưa xem ({groups.none.length})</button>
        </div>
        <input placeholder="Tìm người…" value={s} onChange={(e) => setS(e.target.value)} style={{ marginBottom: 8 }} />
        <div className="table-wrap" style={{ maxHeight: '55vh' }}><table>
          <thead><tr><th>Họ tên</th><th>Công ty · Phòng ban</th><th>Xem lúc</th>{post.require_ack && <th>Xác nhận lúc</th>}</tr></thead>
          <tbody>{rows.map((u) => <tr key={u.id}><td>{u.full_name}</td><td><small>{u.company_name}{u.department_name ? ` · ${u.department_name}` : ''}</small></td>
            <td><small>{u.seen_at ? new Date(u.seen_at).toLocaleString('vi-VN') : '—'}</small></td>{post.require_ack && <td><small>{u.acked_at ? new Date(u.acked_at).toLocaleString('vi-VN') : '—'}</small></td>}</tr>)}</tbody>
        </table></div>
        {!rows.length && <Empty>Không có ai</Empty>}
      </>}
    </Modal>
  );
}

/* ---------- Xem ảnh / video toàn màn hình ---------- */
function Lightbox({ items, start, onClose }) {
  const [i, setI] = useState(start);
  const m = items[i];
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') setI((x) => Math.min(items.length - 1, x + 1)); if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1)); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [items.length, onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <div className="lb-inner" onClick={(e) => e.stopPropagation()}>
        {m.kind === 'video' ? <video src={m.url} controls autoPlay /> : <img src={m.url} alt={m.file_name} />}
      </div>
      <button className="lb-btn lb-x" onClick={onClose} aria-label="Đóng"><I n="x" size={22} /></button>
      {i > 0 && <button className="lb-btn lb-prev" onClick={(e) => { e.stopPropagation(); setI(i - 1); }}><I n="left" size={26} /></button>}
      {i < items.length - 1 && <button className="lb-btn lb-next" onClick={(e) => { e.stopPropagation(); setI(i + 1); }}><I n="right" size={26} /></button>}
      <a className="lb-btn lb-dl" href={`${m.url}&download=1`} onClick={(e) => e.stopPropagation()} title="Tải về"><I n="download" size={20} /></a>
      <div className="lb-count">{i + 1} / {items.length}</div>
    </div>
  );
}

function MediaGrid({ media }) {
  const [lb, setLb] = useState(null);
  const vis = media.filter((m) => m.kind !== 'file');
  const files = media.filter((m) => m.kind === 'file');
  const show = vis.slice(0, 5);
  return (
    <>
      {vis.length > 0 && (
        <div className={`feed-grid n${Math.min(vis.length, 5)}`}>
          {show.map((m, i) => (
            <div key={m.id} className="feed-cell" onClick={() => setLb(i)}>
              {m.kind === 'image' ? <img src={m.url} alt={m.file_name} loading="lazy" />
                : vis.length === 1 ? <video src={m.url} controls preload="metadata" onClick={(e) => e.stopPropagation()} />
                  : <><video src={m.url} preload="metadata" muted /><span className="feed-play"><I n="play" size={44} /></span></>}
              {i === 4 && vis.length > 5 && <span className="feed-more">+{vis.length - 5}</span>}
            </div>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="feed-files">
          {files.map((m) => (
            <a key={m.id} href={m.url} className="feed-file" target="_blank" rel="noreferrer">
              <span className="feed-file-ic"><I n={/sheet|excel/.test(m.mime) ? 'excel' : 'file'} size={22} /></span>
              <span style={{ flex: 1, minWidth: 0 }}><b className="ellipsis">{m.file_name}</b><small className="muted">{size(m.size)}</small></span>
              <I n="download" />
            </a>
          ))}
        </div>
      )}
      {lb !== null && <Lightbox items={vis} start={lb} onClose={() => setLb(null)} />}
    </>
  );
}

/* ---------- Bình luận ---------- */
function Comments({ post, setPost, focusRef }) {
  const { user } = useAuth();
  const toast = useToast();
  const [all, setAll] = useState(null);
  const [txt, setTxt] = useState('');
  const list = all || post.comments;
  const loadAll = async () => setAll(await api.get(`/feed/${post.id}/comments`));
  const send = async (e) => {
    e.preventDefault(); if (!txt.trim()) return;
    try {
      const c = await api.post(`/feed/${post.id}/comments`, { body: txt });
      setTxt(''); setAll((a) => [...(a || post.comments), c]); setPost({ ...post, comment_count: post.comment_count + 1, comments: [...post.comments, c].slice(-2) });
    } catch (er) { toast(er.message, 'err'); }
  };
  const del = async (c) => {
    if (!window.confirm('Xóa bình luận này?')) return;
    await api.del(`/feed/comments/${c.id}`);
    setAll((a) => (a || post.comments).filter((x) => x.id !== c.id)); setPost({ ...post, comment_count: post.comment_count - 1, comments: post.comments.filter((x) => x.id !== c.id) });
  };
  return (
    <div className="feed-comments">
      {!all && post.comment_count > post.comments.length && <a className="feed-link" onClick={loadAll}>Xem tất cả {post.comment_count} bình luận</a>}
      {list.map((c) => (
        <div key={c.id} className="feed-cmt">
          <Avatar name={c.full_name} id={c.user_id} sz={32} />
          <div>
            <div className="feed-cmt-bubble"><b>{c.full_name}</b><div style={{ whiteSpace: 'pre-wrap' }}><Linkify text={c.body} /></div></div>
            <small className="muted">{ago(c.created_at)}{c.can_delete && <> · <a className="feed-link" onClick={() => del(c)}>Xóa</a></>}</small>
          </div>
        </div>
      ))}
      {post.allow_comments ? (
        <form className="feed-cmt" onSubmit={send}>
          <Avatar name={user.full_name} id={user.id} sz={32} />
          <input ref={focusRef} className="feed-cmt-in" placeholder="Viết bình luận…" value={txt} onChange={(e) => setTxt(e.target.value)} maxLength={3000} />
        </form>
      ) : <small className="muted"><I n="lock" size={13} />Bình luận đã bị khóa</small>}
    </div>
  );
}

/* ---------- Một bài viết ---------- */
function Post({ p0, meta, onEdit, onChanged, observe, onAck }) {
  const toast = useToast();
  const { user } = useAuth();
  const [p, setP] = useState(p0);
  useEffect(() => setP(p0), [p0]);
  const [more, setMore] = useState(false);
  const [menu, setMenu] = useState(false);
  const [readers, setReaders] = useState(false);
  const [picker, setPicker] = useState(false);
  const [showCmt, setShowCmt] = useState(p0.comment_count > 0);
  const cmtRef = useRef();
  const ref = useRef();
  const hold = useRef();
  useEffect(() => { if (ref.current) return observe(ref.current, p.id); return undefined; }, [observe, p.id]);
  const react = async (t) => {
    setPicker(false);
    const type = t === undefined ? (p.my_reaction ? null : 'like') : (t === p.my_reaction ? null : t);
    try { const r = await api.post(`/feed/${p.id}/react`, { type }); setP({ ...p, ...r }); } catch (e) { toast(e.message, 'err'); }
  };
  const ack = async () => { try { await api.post(`/feed/${p.id}/ack`, {}); setP({ ...p, my_ack: new Date().toISOString(), ack_count: p.ack_count + 1 }); toast('Đã xác nhận đọc'); onAck?.(); } catch (e) { toast(e.message, 'err'); } };
  const pin = async () => { setMenu(false); await api.post(`/feed/${p.id}/pin`, { pinned: !p.pinned }); onChanged(); };
  const lock = async () => { setMenu(false); try { const r = await api.post(`/feed/${p.id}/lock-comments`, { locked: p.allow_comments }); setP({ ...p, allow_comments: r.allow_comments }); toast(r.allow_comments ? 'Đã mở lại bình luận' : 'Đã khóa bình luận'); } catch (e) { toast(e.message, 'err'); } };
  const del = async () => { setMenu(false); if (!window.confirm('Xóa bài viết này? Ảnh, video và tệp đính kèm cũng bị xóa.')) return; await api.del(`/feed/${p.id}`); toast('Đã xóa bài viết'); onChanged(); };
  const total = Object.values(p.reactions || {}).reduce((a, b) => a + b, 0);
  const top = Object.entries(p.reactions || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const long = p.body.length > 420 || p.body.split('\n').length > 7;
  const [ic, color] = KIND_STYLE[p.kind];
  const myR = p.my_reaction && REACT[p.my_reaction];
  return (
    <article className={`card feed-post ${p.pinned ? 'is-pinned' : ''}`} ref={ref}>
      <header className="feed-head">
        <Avatar name={p.author_name} id={p.author_id} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div><b>{p.author_name}</b>{p.author_position && <small className="muted"> · {p.author_position}</small>}</div>
          <small className="muted feed-meta">
            {ago(p.created_at)}{p.updated_at && ' · đã sửa'} · <I n={p.audience.all ? 'globe' : 'users'} size={13} />{p.audience_label}
          </small>
        </div>
        {p.pinned && <Badge color="gray"><I n="pushpin" size={12} />Đã ghim</Badge>}
        <Badge color={color}><I n={ic} size={12} />{p.kind_label}</Badge>
        {p.can_edit && (
          <div style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="Tùy chọn"><I n="more" size={20} /></button>
            {menu && <>
              <div className="feed-menu-bg" onClick={() => setMenu(false)} />
              <div className="feed-menu">
                <button onClick={() => { setMenu(false); onEdit(p); }}><I n="edit" />Sửa bài viết</button>
                <button onClick={pin}><I n={p.pinned ? 'unpin' : 'pushpin'} />{p.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}</button>
                <button onClick={lock}><I n={p.allow_comments ? 'lock' : 'comment-round'} />{p.allow_comments ? 'Khóa bình luận' : 'Mở lại bình luận'}</button>
                <button onClick={() => { setMenu(false); setReaders(true); }}><I n="eye" />Xem ai đã đọc</button>
                <button onClick={del} style={{ color: 'var(--red)' }}><I n="trash" />Xóa bài viết</button>
              </div>
            </>}
          </div>
        )}
      </header>
      {p.title && <h3 className="feed-title">{p.title}</h3>}
      {p.body && <div className={`feed-body ${long && !more ? 'clamp' : ''}`}><Linkify text={p.body} /></div>}
      {long && <a className="feed-link" onClick={() => setMore(!more)}>{more ? 'Thu gọn' : 'Xem thêm'}</a>}
      {p.media.length > 0 && <MediaGrid media={p.media} />}
      {p.require_ack && p.author_id !== user.id && (
        <div className={`feed-ack ${p.my_ack ? 'done' : ''}`}>
          {p.my_ack ? <><I n="check-all" />Bạn đã xác nhận đọc lúc {new Date(p.my_ack).toLocaleString('vi-VN')}</>
            : <><I n="warn" /><span style={{ flex: 1 }}>Văn bản yêu cầu xác nhận đã đọc</span><button className="btn btn-sm" onClick={ack}><I n="check" />Đã đọc & nắm rõ</button></>}
        </div>
      )}
      <div className="feed-stats">
        {total > 0 && <span className="feed-rsum">{top.map(([k]) => <span key={k}>{REACT[k][0]}</span>)} {total}</span>}
        <span className="right" />
        {p.comment_count > 0 && <a className="feed-link" onClick={() => setShowCmt(true)}>{p.comment_count} bình luận</a>}
        <span className={p.can_edit ? 'feed-link' : ''} onClick={() => p.can_edit && setReaders(true)} title={p.can_edit ? 'Xem ai đã đọc' : ''}>
          <I n="eye" size={14} />{p.view_count} lượt xem{p.require_ack ? ` · ${p.ack_count} xác nhận` : ''}
        </span>
      </div>
      <div className="feed-actions">
        <div className="feed-react-wrap" onMouseEnter={() => { clearTimeout(hold.current); hold.current = setTimeout(() => setPicker(true), 450); }} onMouseLeave={() => { clearTimeout(hold.current); hold.current = setTimeout(() => setPicker(false), 300); }}>
          {picker && <div className="feed-picker">{Object.entries(REACT).map(([k, [e, l]]) => <button key={k} title={l} onClick={() => react(k)}>{e}</button>)}</div>}
          <button className="feed-act" style={myR ? { color: myR[2], fontWeight: 600 } : {}} onClick={() => react()}>
            {myR ? <span style={{ fontSize: 17 }}>{myR[0]}</span> : <I n="like" size={18} />}{myR ? myR[1] : 'Thích'}
          </button>
        </div>
        {p.allow_comments && <button className="feed-act" onClick={() => { setShowCmt(true); setTimeout(() => cmtRef.current?.focus(), 50); }}><I n="comment-round" size={18} />Bình luận</button>}
        {p.require_ack && !p.my_ack && p.author_id !== user.id && <button className="feed-act" onClick={ack}><I n="check-all" size={18} />Xác nhận đã đọc</button>}
      </div>
      {showCmt && <Comments post={p} setPost={setP} focusRef={cmtRef} />}
      {readers && <Readers post={p} onClose={() => setReaders(false)} />}
    </article>
  );
}

/* ---------- Cột phải ---------- */
function Side({ side, onFilter }) {
  if (!side) return null;
  const today = side.birthdays.filter((b) => b.today);
  return (
    <>
      {side.pending_ack.length > 0 && (
        <div className="card feed-side">
          <h3><I n="warn" style={{ color: 'var(--red)' }} />Văn bản cần xác nhận</h3>
          {side.pending_ack.map((x) => <Link key={x.id} to={`/?post=${x.id}`} className="feed-side-item"><I n="gavel" />{x.title || 'Bài viết'}<small className="muted">{ago(x.created_at)}</small></Link>)}
          <a className="feed-link" onClick={() => onFilter('ack')}>Xem tất cả</a>
        </div>
      )}
      <div className="card feed-side">
        <h3><I n="tasks" />Việc của tôi</h3>
        <Link to="/tasks" className="feed-side-item">Đang mở <b className="right">{side.tasks.open}</b></Link>
        <Link to="/tasks?overdue=1" className="feed-side-item" style={{ color: side.tasks.overdue ? 'var(--red)' : undefined }}>Quá hạn <b className="right">{side.tasks.overdue}</b></Link>
        <Link to="/overview" className="feed-link">Tổng quan công việc</Link>
      </div>
      <div className="card feed-side">
        <h3><I n="cake" />Sinh nhật tháng này</h3>
        {today.length > 0 && <div className="feed-bday-today">Hôm nay là sinh nhật của <b>{today.map((b) => b.full_name).join(', ')}</b></div>}
        {!side.birthdays.length ? <small className="muted">Chưa có dữ liệu ngày sinh</small>
          : side.birthdays.slice(0, 12).map((b) => <div key={b.id} className="feed-side-item"><Avatar name={b.full_name} id={b.id} sz={28} /><span style={{ flex: 1, minWidth: 0 }}>{b.full_name}<br /><small className="muted">{b.department_name}</small></span><small>Ngày {b.day}</small></div>)}
      </div>
    </>
  );
}

/* ---------- Trang bảng tin ---------- */
export default function Feed() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const focus = sp.get('post');
  const meta = useFetch(() => api.get('/feed/meta'), []);
  const side = useFetch(() => api.get('/feed/side'), []);
  const [filter, setFilter] = useState({ kind: '', filter: '' });
  const [q, setQ] = useState('');
  const [data, setData] = useState({ pinned: [], items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [edit, setEdit] = useState(null); // null | {} (mới) | post
  const one = useFetch(() => (focus ? api.get(`/feed/${focus}`) : Promise.resolve(null)), [focus]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.get('/feed?' + new URLSearchParams({ ...filter, q }).toString())); } finally { setLoading(false); }
  }, [filter, q]);
  useEffect(() => { load(); }, [load]);
  const loadMore = async () => {
    setLoadingMore(true);
    try { const r = await api.get('/feed?' + new URLSearchParams({ ...filter, q, before: data.next }).toString()); setData((d) => ({ ...d, items: [...d.items, ...r.items], next: r.next })); } finally { setLoadingMore(false); }
  };
  const refresh = () => { load(); side.reload(); if (focus) one.reload(); };

  // đánh dấu đã xem khi bài hiện trên màn hình ≥ 1 giây
  const queue = useRef(new Set()); const sent = useRef(new Set()); const io = useRef();
  const flush = useCallback(() => {
    const ids = [...queue.current].filter((x) => !sent.current.has(x)); queue.current.clear();
    if (!ids.length) return;
    ids.forEach((x) => sent.current.add(x));
    api.post('/feed/seen', { ids }).catch(() => {});
  }, []);
  useEffect(() => {
    const timers = new Map();
    io.current = new IntersectionObserver((es) => es.forEach((e) => {
      const id = Number(e.target.dataset.pid);
      if (e.isIntersecting) timers.set(id, setTimeout(() => { queue.current.add(id); }, 1000));
      else clearTimeout(timers.get(id));
    }), { threshold: 0.5 });
    const t = setInterval(flush, 3000);
    return () => { io.current.disconnect(); clearInterval(t); flush(); };
  }, [flush]);
  const observe = useCallback((el, id) => { el.dataset.pid = id; io.current?.observe(el); return () => io.current?.unobserve(el); }, []);

  const tabs = [['', '', 'Tất cả'], ['announcement', '', 'Thông báo'], ['decision', '', 'Quyết định'], ['news', '', 'Tin tức'], ['event', '', 'Sự kiện'], ['', 'unread', 'Chưa đọc'], ['', 'ack', 'Cần xác nhận']];
  const canPost = meta.data?.can_post;
  return (
    <div className="feed-wrap">
      <aside className="feed-left">
        <div className="card feed-me">
          <Avatar name={user.full_name} id={user.id} sz={48} />
          <div><b>{user.full_name}</b><br /><small className="muted">{user.position || user.role_label}</small><br /><small className="muted">{user.department_name || user.company_name || 'Tập đoàn AMACCAO'}</small></div>
        </div>
        <nav className="card feed-short">
          <Link to="/tasks"><I n="tasks" />Công việc</Link>
          <Link to="/my-reports"><I n="report-pen" />Báo cáo của tôi</Link>
          <Link to="/overview"><I n="dashboard" />Tổng quan công việc</Link>
          <Link to={`/hrm/employees/${user.id}`}><I n="user" />Hồ sơ của tôi</Link>
          <Link to="/office"><I n="mail" />Văn bản Office</Link>
          <Link to="/settings/appearance"><I n="palette" />Cài đặt giao diện</Link>
        </nav>
      </aside>

      <main className="feed-main">
        {focus && (
          <div className="feed-focus">
            <div className="row" style={{ marginBottom: 8 }}><b>Bài viết được nhắc tới</b><a className="feed-link right" onClick={() => { sp.delete('post'); setSp(sp); }}>Đóng ✕</a></div>
            {one.loading ? <Loading /> : one.error ? <div className="error">{one.error}</div> : one.data && meta.data && <Post p0={one.data} meta={meta.data} onEdit={setEdit} onChanged={refresh} observe={observe} onAck={side.reload} />}
          </div>
        )}
        {canPost && (
          <div className="card feed-compose">
            <div className="row" style={{ gap: 10 }}>
              <Avatar name={user.full_name} id={user.id} />
              <button className="feed-compose-in" onClick={() => setEdit({})}>Đăng thông báo, quyết định hoặc tin tức…</button>
            </div>
            <div className="feed-compose-acts">
              <button onClick={() => setEdit({})}><I n="image" size={18} style={{ color: '#12805c' }} />Ảnh</button>
              <button onClick={() => setEdit({})}><I n="video" size={18} style={{ color: '#c0352b' }} />Video</button>
              <button onClick={() => setEdit({})}><I n="gavel" size={18} style={{ color: 'var(--primary)' }} />Quyết định</button>
              <button onClick={() => setEdit({})}><I n="megaphone" size={18} style={{ color: '#a15c00' }} />Thông báo</button>
            </div>
          </div>
        )}
        <div className="feed-filter">
          <div className="seg">{tabs.map(([k, fl, l]) => <button key={l} type="button" className={filter.kind === k && filter.filter === fl ? 'on' : ''} onClick={() => setFilter({ kind: k, filter: fl })}>{l}{fl === 'unread' && side.data?.unread ? ` (${side.data.unread})` : ''}</button>)}</div>
          <input placeholder="Tìm bài viết…" defaultValue={q} onKeyDown={(e) => e.key === 'Enter' && setQ(e.target.value)} onBlur={(e) => setQ(e.target.value)} />
        </div>
        {loading ? <Loading /> : (
          <>
            {[...data.pinned, ...data.items].map((p) => <Post key={p.id} p0={p} meta={meta.data} onEdit={setEdit} onChanged={refresh} observe={observe} onAck={side.reload} />)}
            {!data.pinned.length && !data.items.length && <div className="card"><Empty>{canPost ? 'Chưa có bài viết — hãy đăng thông báo đầu tiên' : 'Chưa có bài viết nào'}</Empty></div>}
            {data.next && <button className="btn btn-ghost" style={{ width: '100%' }} disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Đang tải…' : 'Xem thêm bài cũ hơn'}</button>}
          </>
        )}
      </main>

      <aside className="feed-right"><Side side={side.data} onFilter={(fl) => setFilter({ kind: '', filter: fl })} /></aside>

      {edit && meta.data && <Editor post={edit.id ? edit : null} meta={meta.data} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
    </div>
  );
}
