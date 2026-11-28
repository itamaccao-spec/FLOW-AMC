/**
 * Quản lý bán hàng: bảng kê hóa đơn bán hàng (nhập từ phần mềm kế toán).
 * Lọc theo mã / tên khách -> toàn bộ đơn hàng đã bán, tổng tiền; tổng hợp theo khách; từng dòng hàng; xuất Excel.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs, download } from '../../api';
import { useFetch, Loading, Empty, Modal, Field, useToast, fileToBase64 } from '../../components/ui';
import { money, fmtDate } from '../../constants';
import I from '../../components/Icon';
import AskAI from '../../components/AskAI';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 }));
const pct = (a, b) => (b ? `${(Math.round((a / b) * 1000) / 10).toLocaleString('vi-VN')}%` : '');
const noAcc = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
function rangeOf(k) {
  const t = new Date(); const y = t.getFullYear(); const m = t.getMonth();
  if (k === 'tm') return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  if (k === 'lm') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (k === 'tq') { const q = Math.floor(m / 3) * 3; return [ymd(new Date(y, q, 1)), ymd(new Date(y, q + 3, 0))]; }
  if (k === 'ty') return [`${y}-01-01`, `${y}-12-31`];
  return ['', ''];
}
const QUICK = [['tm', 'Tháng này'], ['lm', 'Tháng trước'], ['tq', 'Quý này'], ['ty', 'Năm nay'], ['all', 'Tất cả']];
const VIEWS = [['customers', 'Tổng hợp theo khách', 'users'], ['orders', 'Theo đơn hàng', 'cart'], ['lines', 'Từng dòng hàng', 'list']];

/** 2 ô tìm khách: Tên khách (gợi ý theo tên) + Mã khách (gợi ý theo mã). Chọn ô này thì ô kia tự điền. */
function CustomerBox({ list, f, setF }) {
  const byCode = (c) => list.find((x) => x.code === c);
  const sel = f.customer_code ? byCode(f.customer_code) : null;
  const [name, setName] = useState(sel?.name || f.customer || '');
  const [code, setCode] = useState(f.customer_code || '');
  useEffect(() => { // đồng bộ khi bộ lọc đổi từ nơi khác (bấm tên khách trong bảng, Xóa lọc)
    if (f.customer_code) { setCode(f.customer_code); const c = byCode(f.customer_code); if (c) setName(c.name || ''); }
    else if (!f.customer) { setCode(''); setName(''); }
  }, [f.customer_code, f.customer, list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const tm = useRef(null);
  const apply = (patch, delay = 0) => { clearTimeout(tm.current); const go = () => setF((x) => ({ ...x, ...patch })); if (delay) tm.current = setTimeout(go, delay); else go(); };
  const onName = (v) => {
    setName(v);
    const hits = list.filter((c) => (c.name || '') === v);
    if (hits.length === 1) { setCode(hits[0].code); apply({ customer_code: hits[0].code, customer: '' }); return; }
    setCode(''); apply({ customer_code: '', customer: v.trim() }, 350);
  };
  const onCode = (v) => {
    setCode(v);
    const hit = list.find((c) => c.code.toLowerCase() === v.trim().toLowerCase());
    if (hit) { setName(hit.name || ''); apply({ customer_code: hit.code, customer: '' }); return; }
    setName(''); apply({ customer_code: '', customer: v.trim() }, 350);
  };
  const clear = () => { setName(''); setCode(''); apply({ customer_code: '', customer: '' }); };
  const names = [...new Set(list.map((c) => c.name).filter(Boolean))];
  return (
    <div className="sl-cust2">
      <div className="sl-cust">
        <I n="search" size={15} />
        <input list="sl-names" value={name} onChange={(e) => onName(e.target.value)} placeholder="Tên khách…" />
        <datalist id="sl-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      </div>
      <div className="sl-cust sl-code">
        <I n="key" size={14} />
        <input list="sl-codes" value={code} onChange={(e) => onCode(e.target.value)} placeholder="Mã khách" />
        <datalist id="sl-codes">{list.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</datalist>
        {(name || code) && <button className="icon-btn" title="Bỏ lọc khách" onClick={clear}><I n="x" size={14} /></button>}
      </div>
    </div>
  );
}

function Kpis({ t, cost }) {
  if (!t) return null;
  const items = [
    ['Khách hàng', num(t.customers)], ['Đơn hàng', num(t.orders), `${num(t.lines)} dòng hàng`],
    ['Doanh thu', money(t.revenue)], ['Chiết khấu', money(t.discount), pct(t.discount, t.revenue)],
    ['Thuế', money(t.tax)], ['Phải thu', money(t.receivable), 'Doanh thu − chiết khấu + thuế', 'hl'],
    ...(cost ? [['Tiền vốn', money(t.cost)], ['Lãi gộp', money(t.gross), `${pct(t.gross, t.net)} trên doanh thu thuần`]] : []),
  ];
  return <div className="sl-kpis">{items.map(([l, v, s, c]) => <div key={l} className={`sl-kpi ${c || ''}`}><span>{l}</span><b>{v || '0'}</b>{s && <small>{s}</small>}</div>)}</div>;
}

/** Các cột tiền dùng chung */
const moneyCols = (cost) => [['revenue', 'Doanh thu'], ['discount', 'Chiết khấu'], ['tax', 'Thuế'], ['receivable', 'Phải thu'], ...(cost ? [['cost', 'Tiền vốn'], ['gross', 'Lãi gộp']] : [])];
const Foot = ({ t, span, cost, extra }) => (t ? (
  <tfoot><tr className="sl-total"><td colSpan={span}><b>TỔNG CỘNG</b>{extra}</td>{moneyCols(cost).map(([k]) => <td key={k} className="num"><b>{money(t[k])}</b></td>)}</tr></tfoot>
) : null);

function LinesTable({ items, cost, showCust = true, compact }) {
  const [n, setN] = useState(300);
  return (
    <>
      <table className={compact ? 'sl-sub' : ''}>
        <thead><tr>{!compact && <th>Ngày ct</th>}{!compact && <th>Số ct · đơn hàng</th>}{showCust && <th>Khách hàng</th>}<th>Mã hàng</th><th>Tên mặt hàng</th><th>Đvt</th>
          <th className="num">Số lượng</th><th className="num">Giá bán</th><th className="num">% CK</th>{moneyCols(cost).map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
        <tbody>{items.slice(0, n).map((x) => (
          <tr key={x.id}>
            {!compact && <td className="nowrap">{fmtDate(x.doc_date)}</td>}
            {!compact && <td className="nowrap"><small>{x.doc_no}<br /><span className="muted">{x.order_no}</span></small></td>}
            {showCust && <td><small><b>{x.customer_code}</b><br />{x.customer_name}</small></td>}
            <td className="nowrap"><small>{x.item_code}</small></td><td><small>{x.item_name}</small></td><td><small>{x.unit}</small></td>
            <td className="num">{num(x.qty)}</td><td className="num">{money(x.price)}</td><td className="num"><small>{x.discount_rate ? `${num(x.discount_rate)}%` : ''}</small></td>
            {moneyCols(cost).map(([k]) => <td key={k} className="num">{money(k === 'gross' ? (x.net || 0) - (x.cost || 0) : x[k])}</td>)}
          </tr>
        ))}</tbody>
      </table>
      {items.length > n && <div className="sl-more"><button className="btn btn-ghost btn-sm" onClick={() => setN(n + 1000)}>Hiện thêm ({money(items.length - n)} dòng nữa)</button></div>}
    </>
  );
}

function ImportModal({ meta, onClose, onDone }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [co, setCo] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const ref = useRef(null);
  const comps = meta.import_companies || [];
  const pick = (f) => {
    setFile(f); setRes(null);
    const n = noAcc(f.name).replace(/[^a-z0-9]/g, '');
    const hit = comps.filter((c) => n.includes(noAcc(c.code).replace(/[^a-z0-9]/g, '')) && c.code.length >= 2).sort((a, b) => b.code.length - a.code.length)[0]
      || comps.find((c) => noAcc(c.name).split(/\s+/).some((w) => w.length > 3 && n.includes(w) && !/cong|phan|trach|nhiem|huu|han/.test(w)));
    if (hit && !co) setCo(String(hit.id));
  };
  const run = async () => {
    setBusy(true);
    try { const r = await api.post('/sales/import', { company_id: Number(co), name: file.name, content: await fileToBase64(file) }); setRes(r); onDone(r); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const del = async (x) => { if (!confirm(`Xóa đợt nhập ${x.file_name} (${fmtDate(x.date_from)} – ${fmtDate(x.date_to)}, ${x.line_count} dòng)?`)) return; try { await api.del(`/sales/imports/${x.id}`); onDone(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal wide title="Tải bảng kê hóa đơn bán hàng" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Đóng</button>{!res && <button className="btn" disabled={!file || !co || busy} onClick={run}><I n="upload" />{busy ? 'Đang nhập…' : 'Nhập bảng kê'}</button>}</>}>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.55 }}>Xuất từ phần mềm kế toán báo cáo <b>"Bảng kê hóa đơn bán hàng"</b> (file .xml / .xlsx / .xls) rồi tải lên. App tự nhận cột theo tiêu đề.
        File "Từ ngày … đến ngày …" sẽ <b>thay toàn bộ dữ liệu cũ của công ty trong khoảng ngày đó</b> – kế toán sửa rồi xuất lại cũng không bị cộng trùng.</div>
      {!res && <>
        <div className="sl-drop" onClick={() => ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]); }}>
          <I n="excel" size={26} /><div>{file ? <><b>{file.name}</b><br /><small className="muted">{(file.size / 1048576).toFixed(1)} MB</small></> : <><b>Kéo thả file bảng kê vào đây</b> hoặc bấm để chọn</>}</div>
          <input ref={ref} type="file" hidden accept=".xml,.xlsx,.xls" onChange={(e) => { if (e.target.files[0]) pick(e.target.files[0]); e.target.value = ''; }} />
        </div>
        <Field label="Công ty bán hàng" required><select value={co} onChange={(e) => setCo(e.target.value)}><option value="">— Chọn công ty —</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      </>}
      {res && <div className="info" style={{ margin: 0 }}>Đã nhập <b>{num(res.lines)}</b> dòng hàng từ {fmtDate(res.from)} đến {fmtDate(res.to)}: {res.customers} khách, {res.orders} đơn hàng, phải thu <b>{money(res.receivable)} đ</b>.
        {res.replaced > 0 && <> Đã thay {num(res.replaced)} dòng cũ trong khoảng ngày này.</>}</div>}
      {meta.imports.length > 0 && <details open={!file}>
        <summary className="muted" style={{ cursor: 'pointer' }}>Lịch sử nhập ({meta.imports.length})</summary>
        <div className="table-wrap"><table>
          <thead><tr><th>Công ty</th><th>File</th><th>Khoảng ngày</th><th className="num">Dòng</th><th className="num">Phải thu</th><th>Người nhập</th><th /></tr></thead>
          <tbody>{meta.imports.map((x) => <tr key={x.id}><td><small>{x.company_name}</small></td><td><small>{x.file_name}</small></td><td className="nowrap"><small>{fmtDate(x.date_from)} – {fmtDate(x.date_to)}</small></td>
            <td className="num">{num(x.line_count)}</td><td className="num">{money(x.receivable)}</td><td><small>{x.by}<br /><span className="muted">{new Date(x.created_at).toLocaleString('vi-VN')}</span></small></td>
            <td>{meta.perms.delete && <button className="icon-btn" title="Xóa đợt nhập này" onClick={() => del(x)}><I n="trash" size={15} /></button>}</td></tr>)}</tbody>
        </table></div>
      </details>}
    </Modal>
  );
}

export default function Sales() {
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const meta = useFetch(() => api.get('/sales/meta'), []);
  const view = VIEWS.some((v) => v[0] === sp.get('view')) ? sp.get('view') : null;
  const [f, setF] = useState(() => { const [from, to] = rangeOf('all'); return { company_id: '', from, to, customer_code: sp.get('customer_code') || '', customer: '', item: '', staff: '', warehouse: '', group: '', doc: '' }; });
  const [imp, setImp] = useState(false);
  const [open, setOpen] = useState({});
  const comps = meta.data?.companies || [];
  const withData = comps.filter((c) => c.data);
  // mặc định: công ty có dữ liệu, khoảng ngày = tháng có dữ liệu gần nhất trở về đầu
  useEffect(() => {
    if (!meta.data || f.company_id) return;
    const c = withData[0];
    if (c) setF((x) => ({ ...x, company_id: String(c.id), from: c.data.first, to: c.data.last }));
  }, [meta.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = view || (f.customer_code || f.customer ? 'orders' : 'customers');
  const setView = (v) => { const n = new URLSearchParams(sp); n.set('view', v); setSp(n, { replace: true }); };
  const q = useMemo(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v != null)), [f]);
  const opts = useFetch(() => (f.company_id ? api.get('/sales/options' + qs({ company_id: f.company_id, from: f.from, to: f.to })) : Promise.resolve(null)), [f.company_id, f.from, f.to]);
  const ready = !!meta.data && (!!f.company_id || !withData.length);
  const data = useFetch(() => (ready && withData.length ? api.get(`/sales/${cur}` + qs(q)) : Promise.resolve(null)), [cur, JSON.stringify(q), ready]);
  const [lines, setLines] = useState({});
  const aiOn = useFetch(() => api.get('/ai/status').catch(() => ({ enabled: false })), []);
  const toggle = async (o) => {
    const on = !open[o.key]; setOpen({ ...open, [o.key]: on });
    if (on && !lines[o.key]) { try { const r = await api.get('/sales/lines' + qs({ ...q, order_key: o.key })); setLines((l) => ({ ...l, [o.key]: r.items })); } catch (e) { toast(e.message, 'err'); } }
  };
  useEffect(() => { setOpen({}); setLines({}); }, [JSON.stringify(q)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (meta.loading) return <Loading />;
  if (meta.error) return <div className="card"><Empty>{meta.error}</Empty></div>;
  const P = meta.data.perms;
  const d = data.data; const t = d?.totals; const cost = P.cost;
  const custList = opts.data?.customers || [];
  const one = f.customer_code ? custList.find((c) => c.code === f.customer_code) : null;
  const setQ = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const quick = (k) => { const [from, to] = k === 'all' ? ['', ''] : rangeOf(k); setF((x) => ({ ...x, from, to })); };
  const clear = () => setF((x) => ({ ...x, customer_code: '', customer: '', item: '', staff: '', warehouse: '', group: '', doc: '' }));
  const exp = () => download('/sales/export' + qs({ ...q, mode: cur }), `Ban_hang_${cur}_${f.from || ''}_${f.to || ''}.xlsx`).catch((e) => toast(e.message, 'err'));
  const pick = (c) => { setF((x) => ({ ...x, customer_code: c.code, customer: '' })); setView('orders'); };
  const aiExtra = () => ({ filters: q });
  const filtered = f.customer_code || f.customer || f.item || f.staff || f.warehouse || f.group || f.doc;

  return (
    <>
      <div className="page-head">
        <div><h1>Bán hàng</h1><div className="sub">Bảng kê hóa đơn bán hàng – tra cứu đơn đã bán theo khách hàng, mặt hàng</div></div>
        <div className="row">
          {aiOn.data?.enabled && withData.length > 0 && <>
            <AskAI title="Bán hàng" endpoint="/sales/ai-ask" extra={aiExtra} placeholder="Gõ câu hỏi, VD: khách nào mua ống luồn dây nhiều nhất?"
              suggestions={['Top 5 khách mua nhiều nhất và tỷ trọng', 'Mặt hàng nào bán chạy nhất?', 'Khách nào đang giảm mua?', 'Chiết khấu bình quân theo khách', 'So sánh doanh thu theo tuần', ...(P.cost ? ['Khách / mặt hàng nào lãi gộp thấp nhất?'] : [])]} />
            <AskAI key={`w-${JSON.stringify(q)}`} title="Rà soát bất thường" label="Cảnh báo bất thường" icon="warn" endpoint="/sales/ai-ask" extra={aiExtra} hint="AI rà dữ liệu đang lọc tìm điểm bất thường"
              autoAsk={`Rà soát dữ liệu bán hàng đang lọc và liệt kê các điểm BẤT THƯỜNG cần lãnh đạo / kế toán xem lại: chiết khấu cao bất thường so với mặt bằng, ${P.cost ? 'bán dưới giá vốn, lãi gộp âm hoặc quá thấp, ' : ''}hàng tặng / chiết khấu 100% giá trị lớn, đơn hàng 0 đồng, khách lâu không mua lại, khách giảm mua mạnh giữa nửa đầu và nửa sau kỳ. Mỗi điểm nêu rõ khách / đơn / mặt hàng, con số cụ thể và mức độ (cao / trung bình). Nếu không có gì bất thường ở mục nào thì bỏ qua mục đó.`} />
            <AskAI key={`r-${JSON.stringify(q)}`} title="Báo cáo tóm tắt cho lãnh đạo" label="Tóm tắt cho lãnh đạo" icon="file" endpoint="/sales/ai-ask" extra={aiExtra} hint="AI viết đoạn tóm tắt kỳ để gửi Zalo / email"
              autoAsk={`Viết BÁO CÁO TÓM TẮT tình hình bán hàng kỳ đang lọc để gửi lãnh đạo qua Zalo / email (khoảng 12–18 dòng, văn phong báo cáo, không chào hỏi): 1) Tổng quan: doanh thu, chiết khấu (% trên doanh thu), doanh thu thuần, phải thu${P.cost ? ', lãi gộp và tỷ suất lãi gộp' : ''}, số khách, số đơn. 2) Top 5 khách hàng (phải thu, tỷ trọng). 3) Top 5 mặt hàng / nhóm sản phẩm. 4) Diễn biến theo tuần. 5) Điểm cần lưu ý và đề xuất ngắn.`} />
          </>}
          {P.export && withData.length > 0 && <button className="btn btn-ghost" onClick={exp}><I n="download" />Xuất Excel</button>}
          {P.import && <button className="btn" onClick={() => setImp(true)}><I n="upload" />Tải bảng kê lên</button>}
        </div>
      </div>
      {!withData.length ? (
        <div className="card"><Empty>Chưa có dữ liệu bán hàng.{P.import ? ' Bấm "Tải bảng kê lên" để nhập file Bảng kê hóa đơn bán hàng từ phần mềm kế toán.' : ' Liên hệ kế toán / quản trị để nhập bảng kê.'}</Empty></div>
      ) : (
        <>
          <div className="card sl-filter">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {comps.length > 1 && <select style={{ maxWidth: 280 }} value={f.company_id} onChange={(e) => setQ('company_id', e.target.value)}>
                {comps.map((c) => <option key={c.id} value={c.id}>{c.name}{c.data ? '' : ' (chưa có dữ liệu)'}</option>)}</select>}
              <div className="sl-chips">{QUICK.map(([k, l]) => <button key={k} onClick={() => quick(k)} className={JSON.stringify(k === 'all' ? ['', ''] : rangeOf(k)) === JSON.stringify([f.from, f.to]) ? 'on' : ''}>{l}</button>)}</div>
              <input type="date" value={f.from} onChange={(e) => setQ('from', e.target.value)} /><span className="muted">→</span><input type="date" value={f.to} onChange={(e) => setQ('to', e.target.value)} />
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <CustomerBox list={custList} f={f} setF={setF} />
              <input style={{ maxWidth: 220 }} value={f.item} onChange={(e) => setQ('item', e.target.value)} placeholder="Mã / tên mặt hàng…" />
              <input style={{ maxWidth: 170 }} value={f.doc} onChange={(e) => setQ('doc', e.target.value)} placeholder="Số ct / đơn hàng…" />
              {(opts.data?.staff || []).length > 1 && <select style={{ maxWidth: 200 }} value={f.staff} onChange={(e) => setQ('staff', e.target.value)}><option value="">Mọi NVBH</option>{opts.data.staff.map((s) => <option key={s.code} value={s.code}>{s.name || s.code}</option>)}</select>}
              {(opts.data?.warehouses || []).length > 1 && <select style={{ maxWidth: 150 }} value={f.warehouse} onChange={(e) => setQ('warehouse', e.target.value)}><option value="">Mọi kho</option>{opts.data.warehouses.map((s) => <option key={s}>{s}</option>)}</select>}
              {(opts.data?.groups || []).length > 1 && <select style={{ maxWidth: 190 }} value={f.group} onChange={(e) => setQ('group', e.target.value)}><option value="">Mọi nhóm sản phẩm</option>{opts.data.groups.map((s) => <option key={s}>{s}</option>)}</select>}
              {filtered && <button className="link" onClick={clear}>Xóa lọc</button>}
            </div>
          </div>

          {(one || f.customer) && t && (
            <div className="card sl-cust-card">
              <div><small className="muted">{one ? `Mã khách ${one.code}` : `Khách có mã / tên chứa "${f.customer}"`}</small><h2>{one ? one.name : `${t.customers} khách hàng`}</h2>
                <small className="muted">{t.orders} đơn hàng · {num(t.lines)} dòng hàng · từ {fmtDate(t.first)} đến {fmtDate(t.last)}</small></div>
              <div className="sl-big"><small>Tổng phải thu</small><b>{money(t.receivable)} đ</b><small>Doanh thu {money(t.revenue)} · CK {money(t.discount)}</small>
                {aiOn.data?.enabled && <AskAI key={`c-${JSON.stringify(q)}`} className="btn btn-sm" title={`Nhận xét khách ${one ? one.name : f.customer}`} label="AI nhận xét khách" endpoint="/sales/ai-ask" extra={aiExtra}
                  autoAsk={`Nhận xét nhanh về khách hàng ${one ? `${one.code} – ${one.name}` : `"${f.customer}"`} trong kỳ đang lọc: khách mua những nhóm / mặt hàng chính nào, tần suất đặt hàng (số đơn, khoảng cách giữa các đơn), giá trị đơn bình quân, mức chiết khấu bình quân${P.cost ? ', lãi gộp và tỷ suất lãi gộp' : ''}, xu hướng tăng / giảm giữa nửa đầu và nửa sau kỳ, so với mặt bằng các khách khác. Kết thúc bằng 2–3 gợi ý chăm sóc / bán thêm cụ thể.`} />}</div>
            </div>
          )}
          <Kpis t={t} cost={cost} />

          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <div className="sl-tabs">{VIEWS.map(([k, l, ic]) => <button key={k} className={cur === k ? 'on' : ''} onClick={() => setView(k)}><I n={ic} size={15} />{l}</button>)}</div>
              {d?.truncated && <small className="overdue">Chỉ hiện 10.000 dòng đầu – lọc hẹp lại hoặc Xuất Excel để xem đủ</small>}
            </div>
            {data.loading && !d ? <Loading /> : !d?.items?.length ? <Empty>Không có dữ liệu phù hợp bộ lọc</Empty> : (
              <div className="table-wrap sl-table">
                {cur === 'customers' && <table>
                  <thead><tr><th>#</th><th>Mã khách</th><th>Tên khách</th><th className="num">Số đơn</th><th>Mua gần nhất</th>{moneyCols(cost).map(([k, l]) => <th key={k} className="num">{l}</th>)}<th className="num">Tỷ trọng</th></tr></thead>
                  <tbody>{d.items.map((x, i) => (
                    <tr key={x.code} className="sl-click" onClick={() => pick(x)} title="Xem toàn bộ đơn hàng của khách">
                      <td className="muted">{i + 1}</td><td className="nowrap"><b>{x.code}</b></td><td style={{ minWidth: 260 }}>{x.name}</td><td className="num">{x.orders}</td><td className="nowrap"><small>{fmtDate(x.last)}</small></td>
                      {moneyCols(cost).map(([k]) => <td key={k} className={`num ${k === 'receivable' ? 'sl-strong' : ''}`}>{money(x[k])}</td>)}
                      <td className="num"><div className="sl-bar"><span style={{ width: `${t.receivable ? Math.max(1, (x.receivable / t.receivable) * 100) : 0}%` }} /></div><small>{pct(x.receivable, t.receivable)}</small></td>
                    </tr>
                  ))}</tbody>
                  <Foot t={t} span={5} cost={cost} extra={<small className="muted"> · {t.customers} khách</small>} />
                </table>}
                {cur === 'orders' && <table>
                  <thead><tr><th /><th>Ngày ct</th><th>Số ct</th><th>Đơn hàng</th>{!one && <th>Khách hàng</th>}<th>Diễn giải</th><th className="num">Dòng</th>{moneyCols(cost).map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
                  <tbody>{d.items.map((o) => (
                    <Fragment key={o.key}>
                      <tr className={`sl-click ${open[o.key] ? 'sl-open' : ''}`} onClick={() => toggle(o)}>
                        <td><I n={open[o.key] ? 'down' : 'right'} size={14} /></td>
                        <td className="nowrap">{fmtDate(o.doc_date)}</td><td className="nowrap"><small>{o.doc_no}</small></td>
                        <td className="nowrap"><b>{o.order_no}</b>{o.order_date && <><br /><small className="muted">{fmtDate(o.order_date)}</small></>}</td>
                        {!one && <td><small><b>{o.customer_code}</b><br />{o.customer_name}</small></td>}
                        <td><small>{o.description}</small>{(o.staff_name || o.plate) && <><br /><small className="muted">{[o.staff_name, o.plate && `xe ${o.plate}`, o.driver].filter(Boolean).join(' · ')}</small></>}</td>
                        <td className="num">{o.lines}</td>
                        {moneyCols(cost).map(([k]) => <td key={k} className={`num ${k === 'receivable' ? 'sl-strong' : ''}`}>{money(o[k])}</td>)}
                      </tr>
                      {open[o.key] && <tr className="sl-detail"><td /><td colSpan={(one ? 5 : 6) + moneyCols(cost).length}>
                        {!lines[o.key] ? <small className="muted">Đang tải…</small> : <LinesTable items={lines[o.key]} cost={cost} showCust={false} compact />}
                      </td></tr>}
                    </Fragment>
                  ))}</tbody>
                  <Foot t={t} span={one ? 6 : 7} cost={cost} extra={<small className="muted"> · {t.orders} đơn hàng</small>} />
                </table>}
                {cur === 'lines' && <>
                  <LinesTable items={d.items} cost={cost} showCust={!one} />
                  <table className="sl-sumline"><tbody><tr className="sl-total"><td><b>TỔNG CỘNG</b> <small className="muted">· {num(t.lines)} dòng · SL {num(t.qty)}</small></td>
                    {moneyCols(cost).map(([k, l]) => <td key={k} className="num"><small className="muted">{l}</small><br /><b>{money(t[k])}</b></td>)}</tr></tbody></table>
                </>}
              </div>
            )}
          </div>
        </>
      )}
      {imp && <ImportModal meta={meta.data} onClose={() => setImp(false)} onDone={() => { meta.reload(); opts.reload(); data.reload(); }} />}
    </>
  );
}
