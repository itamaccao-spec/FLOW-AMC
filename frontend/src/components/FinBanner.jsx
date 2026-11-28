/** Dải tiêu đề đơn vị đang xem + chọn nhanh công ty (dùng cho Dashboard và Phân tích theo mẫu) */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import I from './Icon';

export default function FinBanner({ companies, pickList, blocks = [], value, onChange, withData, canAll, sub }) {
  const [showMissing, setShowMissing] = useState(false);
  const multi = String(value).startsWith('multi:') ? String(value).slice(6).split(',').map(Number) : null;
  const all = value === 'all' || String(value).startsWith('block:') || !!multi;
  const blk = String(value).startsWith('block:') ? String(value).slice(6) : null;
  const cur = (pickList || companies).find((c) => String(c.id) === String(value));
  const has = companies.filter((c) => withData.has(c.id));
  const miss = companies.filter((c) => !withData.has(c.id));
  return (
    <>
      {(canAll || (pickList || companies).length > 1) && <CompanyPicker companies={pickList || companies} blocks={blocks} value={value} onChange={onChange} withData={withData} canAll={canAll} />}
      <div className="fin-banner">
        <div className="fin-banner-ic"><I n={all ? 'building' : 'briefcase'} size={26} /></div>
        <div className="fin-banner-main">
          <small>{blk ? `Hợp nhất khối ${blk}` : multi ? 'Hợp nhất nhóm đơn vị tự chọn' : all ? 'Số liệu hợp nhất' : 'Đơn vị đang xem'}</small>
          <h2>{all ? `${blk ? `Khối ${blk}` : multi ? `Nhóm ${multi.length} đơn vị đã chọn` : 'Hợp nhất'}${has.length ? ` – ${has.length} đơn vị có số liệu` : ''}` : cur?.name || '—'}</h2>
          {sub && <div className="fin-banner-sub">{sub}</div>}
          {!all && cur && !withData.has(cur.id) && <div className="fr-amber" style={{ fontSize: 13, marginTop: 4 }}><I n="warn" size={13} /> Đơn vị này chưa có số liệu trong kỳ đang xem</div>}
        </div>
        {all && (
          <div className="fin-banner-list">
            <div><b>Có số liệu ({has.length}):</b> {has.length ? has.map((c) => <span key={c.id} className="fin-tag ok" title={c.name}>{c.name}</span>) : <span className="muted">chưa có đơn vị nào</span>}</div>
            {miss.length > 0 && (
              <div><b>Chưa nộp ({miss.length}):</b>{' '}
                {showMissing ? miss.map((c) => <span key={c.id} className="fin-tag" title={c.name}>{c.name}</span>) : null}
                <button type="button" className="link fin-noprint" onClick={() => setShowMissing(!showMissing)}>{showMissing ? 'Thu gọn' : 'Xem danh sách'}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** Dãy nút chọn đơn vị nằm ngang; không đủ chỗ thì gom phần còn lại vào nút » (bấm ra danh sách có tìm kiếm) */
function CompanyPicker({ companies, blocks = [], value, onChange, withData, canAll }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState('');
  const multi = String(value).startsWith('multi:') ? String(value).slice(6).split(',').map(Number) : null;
  const [many, setMany] = useState(false); const [sel, setSel] = useState(new Set(multi || []));
  const [fit, setFit] = useState(companies.length);
  const wrap = useRef(null); const pop = useRef(null);
  // đơn vị có số liệu lên trước; đơn vị đang chọn luôn hiện trên dãy
  const ordered = [...companies.filter((c) => withData.has(c.id)), ...companies.filter((c) => !withData.has(c.id))];
  const selIdx = ordered.findIndex((c) => String(c.id) === String(value));
  const visible = ordered.slice(0, fit);
  if (selIdx >= fit && fit > 0) visible[fit - 1] = ordered[selIdx];
  const hidden = ordered.filter((c) => !visible.includes(c));
  const key = ordered.map((c) => c.id).join(',');
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return undefined;
    const measure = () => {
      const max = el.clientWidth - 110; // chừa chỗ cho nút »
      let w = (canAll ? 110 : 0) + [...el.querySelectorAll('[data-b]')].reduce((t, x) => t + x.offsetWidth + 6, 0); let n = 0;
      const widths = [...el.querySelectorAll('[data-m]')].map((x) => x.offsetWidth + 6);
      for (const x of widths) { if (w + x > max) break; w += x; n++; }
      setFit(n >= ordered.length ? ordered.length : Math.max(1, n));
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [key, canAll, blocks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e) => { if (pop.current && !pop.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const n = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const list = (many ? ordered : hidden).filter((c) => !q || n(`${c.name} ${c.code}`).includes(n(q)));
  const choose = (v) => { onChange(v); setOpen(false); setQ(''); };
  const chip = (c, m) => (
    <button key={c.id} type="button" data-m={m ? 1 : undefined} title={c.name} className={`${String(c.id) === String(value) ? 'on' : ''} ${withData.has(c.id) ? '' : 'nodata'}`} onClick={() => choose(String(c.id))}>
      <i className={withData.has(c.id) ? 'ok' : ''} />{c.code || c.name}
    </button>
  );
  return (
    <div className="fin-chipbar fin-noprint" ref={wrap}>
      {/* hàng ẩn để đo độ rộng từng nút */}
      <div className="fin-chips fin-chips-measure" aria-hidden>{ordered.map((c) => chip(c, true))}</div>
      <div className="fin-chips">
        {canAll && <button type="button" className={value === 'all' ? 'on' : ''} onClick={() => choose('all')}><I n="building" size={13} />Hợp nhất</button>}
        {multi && <button type="button" className="on" onClick={() => { setMany(true); setSel(new Set(multi)); setOpen(true); }}><I n="check-all" size={13} />{multi.length} đơn vị</button>}
        {blocks.map((b) => <button key={b.key} type="button" data-b={1} className={`fin-blk ${value === b.key ? 'on' : ''}`} title={`Hợp nhất khối ${b.name} (${b.ids.length} đơn vị)`} onClick={() => choose(b.key)}><I n="org" size={13} />{b.name}</button>)}
        {visible.map((c) => chip(c))}
        {(hidden.length > 0 || companies.length > 1) && (
          <div className="fin-more" ref={pop}>
            <button type="button" className={`fin-more-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)}>{hidden.length ? `» +${hidden.length}` : '☑ Chọn nhiều'}</button>
            {open && <div className="fin-pick-backdrop" onClick={() => setOpen(false)} />}
            {open && (
              <div className="fin-pick-pop">
                <div className="fin-pick-mode"><button type="button" className={!many ? 'on' : ''} onClick={() => setMany(false)}>Chọn 1 đơn vị</button><button type="button" className={many ? 'on' : ''} onClick={() => setMany(true)}>☑ Chọn nhiều để gộp / so sánh</button></div>
                <div className="fin-pick-top"><b>Chọn đơn vị ({many ? ordered.length : hidden.length})</b><button type="button" onClick={() => setOpen(false)} aria-label="Đóng"><I n="x" size={18} /></button></div>
                <div className="fin-pick-search"><I n="search" size={14} /><input autoFocus placeholder="Tìm tên hoặc mã đơn vị…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                <div className="fin-pick-list">
                  {list.map((c) => (many ? (
                    <label key={c.id} className={`fin-pick-ck ${sel.has(c.id) ? 'on' : ''}`}><input type="checkbox" checked={sel.has(c.id)} onChange={() => { const s2 = new Set(sel); if (s2.has(c.id)) s2.delete(c.id); else s2.add(c.id); setSel(s2); }} />
                      <i className={withData.has(c.id) ? 'ok' : ''} /><span>{c.name}</span>{c.code && <small>{c.code}</small>}</label>
                  ) : (
                    <button key={c.id} type="button" className={String(c.id) === String(value) ? 'on' : ''} onClick={() => choose(String(c.id))}>
                      <i className={withData.has(c.id) ? 'ok' : ''} /><span>{c.name}</span>{c.code && <small>{c.code}</small>}
                    </button>
                  )))}
                  {!list.length && <div className="muted" style={{ padding: 10 }}>Không tìm thấy</div>}
                </div>
                {many && <div className="fin-pick-act"><span className="muted">Đã chọn {sel.size}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSel(new Set())}>Bỏ chọn</button>
                  <button type="button" className="btn btn-sm" disabled={sel.size < 1} onClick={() => choose(sel.size === 1 ? String([...sel][0]) : `multi:${[...sel].join(',')}`)}>Áp dụng</button></div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
