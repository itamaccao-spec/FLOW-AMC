import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';
import { api, qs, download, payAll } from '../../api';
import PayAllSelect from '../../components/PayAllSelect';
import { useAuth } from '../../auth';
import { isOn } from '../../features';
import { useFetch, Loading, Empty, Stat, StatusBadge, Badge, useToast } from '../../components/ui';
import { PAYABLE_STATUS, money, moneyShort, fmtDate, fmtDateTime, todayStr } from '../../constants';
import AskAI from '../../components/AskAI';
import { PayableFormModal, ImportXmlModal, GmailSyncModal, SellerRequestModal, DnttModal, BatchDntt } from './PayableModals';
import I from '../../components/Icon';
import InvoiceViewer, { InvoiceCell } from '../../components/InvoiceViewer';

const AGING = [
  ['age_current', 'Chưa đến hạn', '#4a47a6'],
  ['age_1_30', 'Quá hạn 1–30 ngày', '#f5a524'],
  ['age_31_60', '31–60 ngày', '#e8772e'],
  ['age_61_90', '61–90 ngày', '#d9534f'],
  ['age_90', 'Trên 90 ngày', '#9d2820'],
];

const DueCell = ({ p }) => {
  if (!p.due_date) return <span className="muted">—</span>;
  const open = ['unpaid', 'partial'].includes(p.status);
  const d = p.days_overdue;
  return (
    <span className={open && d > 0 ? 'overdue' : ''}>
      {fmtDate(p.due_date)}
      {open && d > 0 && <><br /><small>quá {d} ngày</small></>}
      {open && d <= 0 && d > -8 && <><br /><small style={{ color: 'var(--amber)' }}>còn {-d} ngày</small></>}
    </span>
  );
};

function Overview({ companyId }) {
  const { data, loading } = useFetch(() => api.get('/payables/dashboard' + qs({ company_id: companyId })), [companyId]);
  if (loading) return <Loading />;
  const t = data.totals;
  const aging = AGING.map(([k, label, color]) => ({ label, value: t[k], color }));
  const monthly = data.monthly.map((m) => ({ ...m, label: `T${m.month.slice(5)}/${m.month.slice(2, 4)}` }));
  return (
    <>
      <div className="grid grid-4">
        <Stat label="Tổng còn phải trả" value={moneyShort(t.remaining)} sub={`${t.open_count} khoản · ${money(t.remaining)} đ`} />
        <Stat label="Đã quá hạn" value={moneyShort(t.overdue)} sub={`${t.overdue_count} khoản`} tone={t.overdue > 0 ? 'red' : 'green'} />
        <Stat label="Đến hạn trong 7 ngày" value={moneyShort(t.due_7)} sub={`${t.due_7_count} khoản`} tone={t.due_7 > 0 ? 'amber' : undefined} />
        <Stat label="Đến hạn trong 30 ngày" value={moneyShort(t.due_30)} />
      </div>

      <div className="grid grid-2 mt">
        <div className="card">
          <div className="card-head"><h2>Tuổi nợ</h2></div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={aging} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tickFormatter={moneyShort} fontSize={11} />
                <YAxis type="category" dataKey="label" width={130} fontSize={12} />
                <Tooltip formatter={(v) => `${money(v)} đ`} />
                <Bar dataKey="value" name="Còn nợ" radius={[0, 4, 4, 0]}>
                  {aging.map((a) => <Cell key={a.label} fill={a.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h2>Đã thanh toán 6 tháng gần nhất</h2></div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={monthly}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis tickFormatter={moneyShort} fontSize={11} width={60} />
                <Tooltip formatter={(v) => `${money(v)} đ`} />
                <Bar dataKey="paid" name="Đã trả" fill="#12805c" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-2 mt">
        <div className="card">
          <div className="card-head"><h2>Nợ nhiều nhất theo nhà cung cấp</h2><Link to="/suppliers">Tất cả NCC →</Link></div>
          {data.bySupplier.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Nhà cung cấp</th><th className="num">Khoản</th><th className="num">Còn nợ</th><th className="num">Quá hạn</th></tr></thead>
              <tbody>{data.bySupplier.map((s) => (
                <tr key={s.id}>
                  <td><Link to={`/payables?tab=list&supplier_id=${s.id}`}>{s.name}</Link></td>
                  <td className="num">{s.count}</td>
                  <td className="num">{money(s.remaining)}</td>
                  <td className={`num ${s.overdue > 0 ? 'overdue' : ''}`}>{s.overdue > 0 ? money(s.overdue) : '—'}</td>
                </tr>))}
              </tbody>
            </table></div>
          ) : <Empty>Không còn công nợ</Empty>}
        </div>
        <div className="card">
          <div className="card-head"><h2>Theo công ty</h2></div>
          {data.byCompany.length ? (
            <div className="table-wrap"><table>
              <thead><tr><th>Công ty</th><th className="num">Khoản</th><th className="num">Còn nợ</th><th className="num">Quá hạn</th></tr></thead>
              <tbody>{data.byCompany.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td><td className="num">{c.count}</td><td className="num">{money(c.remaining)}</td>
                  <td className={`num ${c.overdue > 0 ? 'overdue' : ''}`}>{c.overdue > 0 ? money(c.overdue) : '—'}</td>
                </tr>))}
              </tbody>
            </table></div>
          ) : <Empty />}
        </div>
      </div>

      <div className="card mt">
        <div className="card-head"><h2>Quá hạn & sắp đến hạn (30 ngày)</h2></div>
        {data.upcoming.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Hạn</th><th>Nhà cung cấp</th><th>Nội dung</th><th>Công ty</th><th className="num">Còn nợ</th></tr></thead>
            <tbody>{data.upcoming.map((p) => (
              <tr key={p.id}>
                <td className={p.days_overdue > 0 ? 'overdue' : ''}>{fmtDate(p.due_date)}{p.days_overdue > 0 && <><br /><small>quá {p.days_overdue} ngày</small></>}</td>
                <td>{p.supplier_name}</td>
                <td><Link to={`/payables/${p.id}`}>{p.doc_no ? `${p.doc_no} · ` : ''}{p.description}</Link></td>
                <td><small>{p.company_name}</small></td>
                <td className="num"><b>{money(p.remaining)}</b></td>
              </tr>))}
            </tbody>
          </table></div>
        ) : <Empty>Không có khoản nào quá hạn hay sắp đến hạn</Empty>}
      </div>
    </>
  );
}

function List({ filters, setFilters, companies, suppliers, reloadKey, canEdit, onChanged }) {
  const gmailOn = isOn(useAuth().user, 'payables_gmail');
  const nav = useNavigate();
  const toast = useToast();
  const { data, loading, reload } = useFetch(() => api.get('/payables' + qs(filters)), [JSON.stringify(filters), reloadKey]);
  const [dntt, setDntt] = useState(null);
  const [sel, setSel] = useState([]);
  const [batch, setBatch] = useState(null);
  const [inv, setInv] = useState(null);
  const [fetching, setFetching] = useState(false);
  const missing = (data?.items || []).filter((x) => ['gmail', 'gmail_pdf'].includes(x.source) && !(x.files || []).length);
  const refetch = async () => {
    setFetching(true);
    try {
      const r = await api.post('/payables/gmail/refetch-files', { ids: missing.map((x) => x.id) });
      toast(`Đã lấy ${r.files} file cho ${r.fetched}/${r.checked} hóa đơn${r.not_found ? ` · ${r.not_found} email không còn trong hộp thư ${r.mailbox}` : ''}`);
      reload();
    } catch (e) { toast(e.message, 'err'); } finally { setFetching(false); }
  };
  const togglePaid = async (p) => {
    try {
      if (p.status === 'paid') {
        await api.post(`/payables/${p.id}/mark-unpaid`);
        toast('Đã chuyển về Chưa trả');
      } else {
        if (!confirm(`Đánh dấu ĐÃ TRẢ ĐỦ ${money(p.remaining)} đ cho ${p.supplier_name}?\nKhoản này sẽ không còn tính vào công nợ.`)) return;
        await api.post(`/payables/${p.id}/mark-paid`);
        toast('Đã đánh dấu đã trả – không còn tính vào công nợ');
      }
      reload(); onChanged?.();
    } catch (e) { toast(e.message, 'err'); }
  };
  const f = filters;
  return (
    <div className="card">
      <div className="filters">
        <select value={f.status} onChange={(e) => setFilters({ ...f, status: e.target.value })}>
          <option value="open">Còn nợ</option><option value="">Tất cả</option>
          {Object.entries(PAYABLE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {companies?.length > 1 && (
          <select value={f.company_id} onChange={(e) => setFilters({ ...f, company_id: e.target.value })}>
            <option value="">Tất cả công ty</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <select value={f.supplier_id} onChange={(e) => setFilters({ ...f, supplier_id: e.target.value })}>
          <option value="">Tất cả nhà cung cấp</option>
          {(suppliers || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <label className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={f.overdue === '1'} onChange={(e) => setFilters({ ...f, overdue: e.target.checked ? '1' : '' })} /> Chỉ quá hạn</label>
        <input placeholder="Tìm số HĐ, nội dung, NCC…" value={f.q} onChange={(e) => setFilters({ ...f, q: e.target.value })} />
      </div>
      {loading ? <Loading /> : !data.items.length ? <Empty>Không có khoản công nợ</Empty> : (
        <>
          <div className="row" style={{ marginBottom: 10, gap: 18 }}>
            <span>Phải trả: <b>{money(data.sum.amount)}</b></span>
            <span>Đã trả: <b style={{ color: 'var(--green)' }}>{money(data.sum.paid)}</b></span>
            <span>Còn nợ: <b style={{ color: 'var(--red)' }}>{money(data.sum.remaining)}</b> đ</span>
            <span className="muted right">{data.items.length} khoản</span>
          </div>
          {canEdit && gmailOn && missing.length > 0 && (
            <div className="warn row" style={{ margin: '0 0 10px' }}>
              <span><b>{missing.length}</b> hóa đơn đồng bộ từ email chưa có file PDF/XML đính kèm</span>
              <button className="btn btn-sm right" disabled={fetching} onClick={refetch}><I n="download" />{fetching ? 'Đang lấy file từ email…' : 'Lấy lại file hóa đơn'}</button>
            </div>
          )}
          {canEdit && sel.length > 0 && (() => {
            const chosen = data.items.filter((x) => sel.includes(x.id));
            const sups = new Set(chosen.map((x) => x.supplier_id));
            return (
              <div className="info row" style={{ margin: '0 0 10px' }}>
                <span>Đã chọn <b>{chosen.length}</b> hóa đơn · tổng còn nợ <b>{money(chosen.reduce((a, x) => a + x.remaining, 0))}</b> đ{sups.size > 1 && <> · <b>{sups.size}</b> nhà cung cấp (mỗi NCC 1 ĐNTT)</>}</span>
                <button className="btn btn-green btn-sm right" onClick={() => setBatch(sel)}><I n="print" />Lập ĐNTT từ {chosen.length} hóa đơn</button>
                <button className="link" onClick={() => setSel([])}>Bỏ chọn</button>
              </div>
            );
          })()}
          <div className="table-wrap">
            <table className="pay-table">
              <thead><tr>{canEdit && <th title="Chọn hóa đơn để lập ĐNTT gộp"><input type="checkbox" checked={sel.length > 0 && data.items.filter((x) => ['unpaid', 'partial'].includes(x.status)).every((x) => sel.includes(x.id))}
                onChange={(e) => setSel(e.target.checked ? data.items.filter((x) => ['unpaid', 'partial'].includes(x.status)).map((x) => x.id) : [])} /></th>}{canEdit && <th title="Tick khi đã trả đủ">Đã trả</th>}<th>Nhà cung cấp</th><th>Số HĐ</th><th>Nội dung</th><th>Ngày HĐ</th><th>Hạn TT</th><th className="num">Phải trả</th><th className="num">Đã trả</th><th className="num">Còn nợ</th><th>Trạng thái</th><th>Hóa đơn</th>{canEdit && <th></th>}</tr></thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => nav(`/payables/${p.id}`)}>
                    {canEdit && (
                      <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                        {['unpaid', 'partial'].includes(p.status) && <input type="checkbox" checked={sel.includes(p.id)} onChange={(e) => setSel(e.target.checked ? [...sel, p.id] : sel.filter((x) => x !== p.id))} title="Chọn để lập ĐNTT" />}
                      </td>
                    )}
                    {canEdit && (
                      <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                        {p.status !== 'cancelled' && <input type="checkbox" className="paid-check" checked={p.status === 'paid'} onChange={() => togglePaid(p)} title="Đã trả" />}
                      </td>
                    )}
                    <td>{p.supplier_name}<br /><small>{p.company_name}</small>{payAll() && p.owner_name && <><br /><small className="muted"><I n="user" size={11} /> {p.owner_name}</small></>}</td>
                    <td>{p.doc_no}{p.source !== 'manual' && <><br /><Badge color="blue">{p.source === 'gmail' ? 'Gmail' : 'XML'}</Badge></>}</td>
                    <td style={{ maxWidth: 300 }}><Link to={`/payables/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.description}</Link></td>
                    <td>{fmtDate(p.invoice_date)}</td>
                    <td><DueCell p={p} /></td>
                    <td className="num">{money(p.amount)}</td>
                    <td className="num">{p.paid_amount ? money(p.paid_amount) : '—'}</td>
                    <td className="num"><b>{['unpaid', 'partial'].includes(p.status) ? money(p.remaining) : '—'}</b></td>
                    <td><StatusBadge map={PAYABLE_STATUS} value={p.status} /></td>
                    <td onClick={(e) => e.stopPropagation()}><InvoiceCell p={p} onOpen={() => setInv(p)} /></td>
                    {canEdit && (
                      <td onClick={(e) => e.stopPropagation()}>
                        {['unpaid', 'partial'].includes(p.status) && <button className="btn btn-sm" onClick={() => setDntt(p)}><I n="print" />ĐNTT</button>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {inv && <InvoiceViewer payable={inv} canEdit={canEdit} onClose={() => setInv(null)} onChanged={reload} />}
      {batch && <BatchDntt ids={batch} onClose={() => setBatch(null)} onDone={() => { toast('Đã tạo Giấy đề nghị chuyển khoản'); setSel([]); }} />}
      {dntt && <DnttModal payable={dntt} onClose={() => setDntt(null)} onDone={() => toast('Đã tạo Giấy đề nghị chuyển khoản')} />}
    </div>
  );
}

/** Công nợ trước khi dùng phần mềm: đặt ngày bắt đầu + xóa */
function StartDateBar({ isAdmin, onChanged }) {
  const toast = useToast();
  const { data, reload } = useFetch(() => api.get('/payables/start-date'), []);
  const [edit, setEdit] = useState(null);
  if (!data) return null;
  const purge = async () => {
    if (!confirm(`Xóa ${data.old_count} khoản công nợ có ngày hóa đơn trước ${fmtDate(data.start)}?\n(kèm thanh toán, chứng từ, ĐNTT đã lập – không hoàn tác được)`)) return;
    const typed = prompt('Gõ XOA để xác nhận');
    if (typed !== 'XOA') return;
    try { const r = await api.post('/payables/purge-before', { before: data.start, confirm: 'XOA' }); toast(`Đã xóa ${r.deleted} khoản công nợ cũ`); reload(); onChanged(); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div className={data.old_count ? 'warn row' : 'info row'} style={{ margin: '0 0 12px', flexWrap: 'wrap' }}>
      <span>Chỉ tính công nợ từ hóa đơn ngày <b>{fmtDate(data.start)}</b>{data.old_count > 0 && <> · đang còn <b>{data.old_count}</b> khoản cũ trước ngày này (còn nợ {money(data.old_remaining)} đ)</>}</span>
      {isAdmin && (edit !== null ? (
        <span className="row right" style={{ minWidth: 0 }}>
          <input type="date" value={edit} onChange={(e) => setEdit(e.target.value)} style={{ width: 160 }} />
          <button className="btn btn-sm" onClick={async () => { await api.put('/payables/start-date', { start: edit }); setEdit(null); reload(); }}>Lưu</button>
          <button className="link" onClick={() => setEdit(null)}>Hủy</button>
        </span>
      ) : (
        <span className="row right" style={{ minWidth: 0 }}>
          <button className="link" onClick={() => setEdit(data.start)}>Đổi ngày</button>
          {data.old_count > 0 && <button className="btn btn-red btn-sm" onClick={purge}><I n="trash" />Xóa {data.old_count} khoản công nợ cũ</button>}
        </span>
      ))}
    </div>
  );
}

/* ---------- Cảnh báo hóa đơn mới / NCC mới ---------- */
function AlertsBar({ onSeen }) {
  const { data, reload } = useFetch(() => api.get('/payables/alerts'), []);
  const [open, setOpen] = useState(false);
  if (!data || (!data.invoices.length && !data.suppliers.length)) return null;
  const seen = async () => { await api.post('/payables/alerts/seen'); reload(); onSeen?.(); };
  return (
    <div className="warn" style={{ margin: '0 0 12px' }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span><I n="bell" />Từ lần xem trước: <b>{data.invoices.length}</b> hóa đơn mới (<b>{money(data.invoice_total)}</b> đ){data.suppliers.length > 0 && <> · <b>{data.suppliers.length}</b> nhà cung cấp mới được tự thêm</>}</span>
        <span className="row right" style={{ minWidth: 0 }}>
          <button className="link" onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : 'Xem chi tiết'}</button>
          <button className="btn btn-sm" onClick={seen}><I n="check" />Đã xem</button>
        </span>
      </div>
      {open && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 12, marginTop: 8 }}>
          <div>
            <b>Hóa đơn mới</b>
            {data.invoices.slice(0, 50).map((x) => <div key={x.id} className="check-row"><span style={{ flex: 1 }}>{x.payable_id ? <Link to={`/payables/${x.payable_id}`}>{x.title.replace(/^Hóa đơn mới /, '')}</Link> : x.title}</span>
              <Badge color="blue">{x.source === 'gmail' ? 'Gmail' : x.source === 'manual' ? 'Nhập tay' : 'File'}</Badge><b>{money(x.amount)}</b></div>)}
          </div>
          {data.suppliers.length > 0 && (
            <div>
              <b>Nhà cung cấp mới</b> <small className="muted">– kiểm tra số tài khoản trước khi lập ĐNTT</small>
              {data.suppliers.map((x) => <div key={x.id} className="check-row"><span style={{ flex: 1 }}>{x.supplier_name || x.title}</span>
                {x.bank_account ? <small>STK {x.bank_account}</small> : <small className="overdue">chưa có STK</small>}</div>)}
              <Link to="/suppliers">→ Mở danh sách nhà cung cấp</Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Báo cáo theo công ty × tuần / tháng / năm ---------- */
const METRIC = { amount: 'Phải trả', paid: 'Đã trả', remaining: 'Còn nợ', overdue: 'Quá hạn', count: 'Số hóa đơn' };
function Report() {
  const [f, setF] = useState({ group: 'month', basis: 'invoice', from: '', to: '' });
  const [metric, setMetric] = useState('amount');
  const { data, loading } = useFetch(() => api.get('/payables/report' + qs(f)), [JSON.stringify(f)]);
  const fmt = (v) => (metric === 'count' ? v : money(v));
  const cell = (cid, per) => data.cells.find((x) => x.company_id === cid && x.period === per);
  const exportCsv = () => {
    const head = ['Công ty', ...data.periods.map((p) => p.label), 'Tổng'];
    const lines = [head, ...data.companies.map((c) => [c.name, ...data.periods.map((p) => cell(c.id, p.key)?.[metric] || 0), c.total[metric]]),
      ['TỔNG', ...data.period_totals.map((p) => p.total[metric]), data.grand[metric]]];
    const csv = '\ufeff' + lines.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `cong-no-${f.group}-${metric}.csv`; a.click();
  };
  return (
    <div className="card">
      <div className="filters">
        <div className="seg">{[['week', 'Tuần'], ['month', 'Tháng'], ['quarter', 'Quý'], ['year', 'Năm']].map(([k, l]) => <button key={k} type="button" className={f.group === k ? 'on' : ''} onClick={() => setF({ ...f, group: k })}>{l}</button>)}</div>
        <div className="seg">{Object.entries(METRIC).map(([k, l]) => <button key={k} type="button" className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
        <select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })} style={{ width: 'auto' }}><option value="invoice">Theo ngày hóa đơn</option><option value="due">Theo hạn thanh toán</option></select>
        <label className="row" style={{ minWidth: 0 }}>Từ <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="row" style={{ minWidth: 0 }}>Đến <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        {data && <button className="btn btn-ghost btn-sm" onClick={exportCsv}><I n="download" />Excel (CSV)</button>}
      </div>
      {loading && !data ? <Loading /> : !data.cells.length ? <Empty>Chưa có công nợ trong khoảng thời gian</Empty> : (
        <>
          <div className="stats">
            <Stat label="Phải trả" value={moneyShort(data.grand.amount)} sub={`${data.grand.count} hóa đơn`} />
            <Stat label="Đã trả" value={moneyShort(data.grand.paid)} />
            <Stat label="Còn nợ" value={moneyShort(data.grand.remaining)} tone="red" />
            <Stat label="Quá hạn" value={moneyShort(data.grand.overdue)} tone={data.grand.overdue ? 'amber' : ''} />
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th style={{ position: 'sticky', left: 0, background: 'var(--card)' }}>Công ty</th>{data.periods.map((p) => <th key={p.key} className="num" style={{ whiteSpace: 'nowrap' }}>{p.label}</th>)}<th className="num">Tổng {METRIC[metric].toLowerCase()}</th></tr></thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.id}>
                    <td style={{ position: 'sticky', left: 0, background: 'var(--card)' }}><small><b>{c.name}</b></small></td>
                    {data.periods.map((p) => { const x = cell(c.id, p.key); return <td key={p.key} className="num" title={x ? `${x.count} HĐ · phải trả ${money(x.amount)} · đã trả ${money(x.paid)} · còn nợ ${money(x.remaining)}` : ''}>{x && x[metric] ? fmt(x[metric]) : <span className="muted">–</span>}</td>; })}
                    <td className="num"><b>{fmt(c.total[metric])}</b></td>
                  </tr>
                ))}
                <tr style={{ background: 'var(--surface-2)' }}>
                  <td style={{ position: 'sticky', left: 0, background: 'var(--surface-2)' }}><b>TỔNG CỘNG</b></td>
                  {data.period_totals.map((p) => <td key={p.key} className="num"><b>{fmt(p.total[metric])}</b></td>)}
                  <td className="num"><b style={{ color: 'var(--red)' }}>{fmt(data.grand[metric])}</b></td>
                </tr>
              </tbody>
            </table>
          </div>
          <small className="muted">Rê chuột vào ô để xem đủ phải trả / đã trả / còn nợ. Chỉ tính hóa đơn từ ngày bắt đầu tính công nợ{data.from ? ` (${fmtDate(data.from)})` : ''}.</small>
        </>
      )}
    </div>
  );
}

/* ---------- Nhật ký ---------- */
function LogTab() {
  const [f, setF] = useState({ kind: '', q: '', from: '', to: '' });
  const { data, loading } = useFetch(() => api.get('/payables/log' + qs(f)), [JSON.stringify(f)]);
  const COLOR = { invoice_new: 'blue', supplier_new: 'green', sync: 'blue', import: 'blue', paid: 'green', unpaid: 'amber', payment: 'green', dntt: 'gray', delete: 'red', purge: 'red', supplier_delete: 'red', supplier_update: 'gray' };
  return (
    <div className="card">
      <div className="filters">
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <option value="">Tất cả hoạt động</option>
          <option value="invoice_new,supplier_new">Hóa đơn & NCC mới</option>
          {data && Object.entries(data.kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input placeholder="Tìm NCC, số HĐ, người làm…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <label className="row" style={{ minWidth: 0 }}>Từ <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="row" style={{ minWidth: 0 }}>Đến <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      {loading && !data ? <Loading /> : !data.items.length ? <Empty>Chưa có hoạt động</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thời gian</th><th>Loại</th><th>Nội dung</th><th className="num">Số tiền</th><th>Người thực hiện</th></tr></thead>
          <tbody>{data.items.map((x) => (
            <tr key={x.id} style={x.unseen ? { background: 'var(--amber-bg)' } : null}>
              <td style={{ whiteSpace: 'nowrap' }}><small>{fmtDateTime(x.created_at)}</small></td>
              <td><Badge color={COLOR[x.kind]}>{x.kind_label}</Badge>{x.source && <><br /><small className="muted">{x.source}</small></>}</td>
              <td>{x.payable_id ? <Link to={`/payables/${x.payable_id}`}>{x.title}</Link> : x.title}
                {x.detail?.new_suppliers?.length > 0 && <div><small className="muted">NCC mới: {x.detail.new_suppliers.join(', ')}</small></div>}
                {x.detail?.errors?.length > 0 && <div><small className="overdue">{x.detail.errors.slice(0, 3).join(' · ')}</small></div>}
                {x.kind === 'supplier_new' && x.detail?.bank_account && <div><small className="muted">STK {x.detail.bank_account} {x.detail.bank_name || ''}</small></div>}</td>
              <td className="num">{x.amount ? money(x.amount) : ''}</td>
              <td><small>{x.user_name || (x.source === 'gmail' ? 'Tự động' : '')}</small></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export default function Payables() {
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'overview';
  const isAdmin = user.role === 'admin' || !!user.perms?.payables?.edit;
  const companies = useFetch(() => (user.role === 'company_director' ? Promise.resolve([]) : api.get('/companies')), []);
  const suppliers = useFetch(() => api.get('/payables/suppliers'), []);
  const [companyId, setCompanyId] = useState('');
  const [filters, setFilters] = useState({ status: 'open', company_id: '', supplier_id: sp.get('supplier_id') || '', overdue: '', q: '' });
  const [modal, setModal] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = () => { setReloadKey((k) => k + 1); suppliers.reload(); };

  return (
    <>
      <div className="page-head">
        <div><h1>Công nợ phải trả</h1><div className="sub">Theo dõi các khoản nợ nhà cung cấp chưa thanh toán</div></div>
        <div className="row">
          <PayAllSelect />
          <AskAI title="Công nợ phải trả" endpoint="/payables/ai-ask" placeholder="Gõ câu hỏi, VD: tuần này phải trả những ai, bao nhiêu?" suggestions={['Tóm tắt tình hình công nợ hiện tại', 'Tuần này và tuần sau phải trả những ai, bao nhiêu?', 'NCC nào quá hạn lâu nhất?', 'Top 5 NCC còn nợ nhiều nhất', 'Công ty nào đang nợ nhiều nhất?', 'Tháng này đã thanh toán bao nhiêu?']} />
          {tab === 'list' && <button className="btn btn-ghost" onClick={() => download('/payables/export' + qs(filters), `cong-no-${todayStr()}.xlsx`).catch((e) => toast(e.message, 'err'))}><I n="download" />Excel</button>}
          {isAdmin && isOn(user, 'payables_gmail') && <button className="btn btn-ghost" onClick={() => setModal('gmail')}><I n="mail" />Đồng bộ hóa đơn từ email</button>}
          {isAdmin && <button className="btn btn-ghost" onClick={() => setModal('xml')}><I n="upload" />Nhập file XML</button>}
          {isAdmin && <button className="btn btn-green" onClick={() => setModal('dntt-inv')} title="Nhập hóa đơn XML/PDF – số tiền = tổng các hóa đơn, STK theo nhà cung cấp đã lưu"><I n="print" />Lập ĐNTT từ hóa đơn</button>}
          {isAdmin && <button className="btn btn-green" onClick={() => setModal('seller')} title="Đọc phiếu đề nghị thanh toán của bên bán – lấy STK, số tiền trên phiếu"><I n="print" />Lập ĐNTT từ phiếu ĐNTT bên bán</button>}
          {isAdmin && <button className="btn" onClick={() => setModal('new')}><I n="plus" />Thêm khoản nợ</button>}
        </div>
      </div>
      <div className="tabs">
        <button className={`tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setSp({ tab: 'overview' })}>Tổng quan</button>
        <button className={`tab ${tab === 'list' ? 'active' : ''}`} onClick={() => setSp({ tab: 'list' })}>Danh sách công nợ</button>
        <button className={`tab ${tab === 'report' ? 'active' : ''}`} onClick={() => setSp({ tab: 'report' })}>Theo công ty & thời gian</button>
        <button className={`tab ${tab === 'log' ? 'active' : ''}`} onClick={() => setSp({ tab: 'log' })}>Nhật ký</button>
        {tab === 'overview' && companies.data?.length > 1 && (
          <select className="right" style={{ width: 'auto', alignSelf: 'center' }} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Toàn tập đoàn</option>
            {companies.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
      <AlertsBar key={`al${reloadKey}`} />
      <StartDateBar key={`sd${reloadKey}`} isAdmin={isAdmin} onChanged={refresh} />
      {tab === 'overview' ? <Overview key={reloadKey} companyId={companyId} />
        : tab === 'report' ? <Report key={reloadKey} />
        : tab === 'log' ? <LogTab key={reloadKey} />
        : <List filters={filters} setFilters={setFilters} companies={companies.data} suppliers={suppliers.data} reloadKey={reloadKey} canEdit={isAdmin} onChanged={() => suppliers.reload()} />}

      {modal === 'new' && <PayableFormModal onClose={() => setModal(null)} onSaved={(id) => { setModal(null); toast('Đã thêm khoản công nợ'); nav(`/payables/${id}`); }} />}
      {modal === 'xml' && <ImportXmlModal onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'dntt-inv' && <ImportXmlModal forDntt onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'gmail' && <GmailSyncModal onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'seller' && <SellerRequestModal onClose={() => setModal(null)} onDone={(r) => { setModal(null); toast(r.created ? 'Đã tạo khoản nợ từ phiếu đề nghị' : 'Đã khớp khoản nợ có sẵn'); nav(`/payables/${r.payable_id}?dntt=${r.request_amount}`); }} />}
    </>
  );
}
