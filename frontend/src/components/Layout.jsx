import { useEffect, useState, useRef, Suspense } from 'react';
import { NavLink, Outlet, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { isOn, blockedBy } from '../features';
import I from './Icon';
import { effMode, setMode } from '../theme';
import { useAuth } from '../auth';
import { api } from '../api';
import { timeAgo } from '../constants';
import { ChatProvider, ChatDock, MessengerButton } from './Chat';

function NotificationBell() {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const ref = useRef();
  const nav = useNavigate();
  const load = () => api.get('/notifications').then(setData).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const go = async (n) => {
    setOpen(false);
    if (!n.is_read) await api.post(`/notifications/${n.id}/read`);
    load();
    if (n.link) nav(n.link);
  };
  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn" onClick={() => { setOpen(!open); load(); }} aria-label="Thông báo">
        <I n="bell" size={18} />{data.unread > 0 && <span className="bell-dot">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="dropdown notif">
          <div className="notif-head">
            <b>Thông báo</b>
            {data.unread > 0 && <button className="link" onClick={() => api.post('/notifications/read-all').then(load)}>Đánh dấu đã đọc</button>}
          </div>
          {data.items.length === 0 && <div className="empty">Chưa có thông báo</div>}
          {data.items.map((n) => (
            <button key={n.id} className={`notif-item ${n.is_read ? '' : 'unread'}`} onClick={() => go(n)}>
              <div>{n.title}</div>
              <small>{timeAgo(n.created_at)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const GROUP_ICON = {
  'Work+': 'briefcase', 'Cá nhân': 'user', 'Quản lý': 'briefcase', 'Nhân sự': 'users', 'Chính sách': 'benefit', 'Quy định': 'scale',
  'Thành tựu, ghi nhận': 'trophy', 'Công nợ': 'money', 'Quản trị': 'settings', 'Office': 'mail',
};

/** Nút đổi sáng / tối */
function ModeToggle() {
  const [m, setM] = useState(effMode());
  useEffect(() => { const h = () => setM(effMode()); window.addEventListener('ui-mode', h); return () => window.removeEventListener('ui-mode', h); }, []);
  return (
    <button className={`icon-btn tb-mode ${m}`} title={m === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'} aria-label="Đổi sáng / tối"
      onClick={() => setMode(m === 'dark' ? 'light' : 'dark')}><I key={m} n={m === 'dark' ? 'sun' : 'moon'} size={18} /></button>
  );
}

function FeatureOff({ f, admin }) {
  return (
    <div className="card" style={{ maxWidth: 560, margin: '40px auto', textAlign: 'center', padding: 28 }}>
      <I n="lock" size={28} />
      <h2 style={{ margin: '10px 0 6px' }}>{f.name} đang tắt</h2>
      <div className="muted">Tính năng này đã được quản trị viên tạm tắt trên toàn hệ thống. Dữ liệu vẫn được giữ nguyên.</div>
      {admin && <div style={{ marginTop: 14 }}><NavLink className="btn" to="/admin/settings#features">Bật lại trong Cấu hình</NavLink></div>}
    </div>
  );
}

export default function Layout() {
  const { user, logout, atLeast } = useAuth();
  const has = (app) => isOn(user, app) && (user.role === 'admin' || (user.apps || []).includes(app));
  const appAdmin = (user.app_admin || []).length > 0;
  const HRM_MGR = !!(user.perms?.hrm_profile?.view && user.perms.hrm_profile.view !== 'own');
  const nav = useNavigate();
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [loc.pathname]);
  const [wp, setWp] = useState({});
  useEffect(() => {
    if (!has('work')) return;
    Promise.all([api.get('/workplus/overview').catch(() => ({})), api.get('/biz-contracts/counts').catch(() => ({})), api.get('/workflows/overview').catch(() => ({}))])
      .then(([o, c, w]) => setWp({ ...o, c_approve: c.approve, c_review: c.review, wf_mine: w.mine, wf_overdue: w.mine_overdue }));
  }, [loc.pathname, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pins, setPins] = useState([]);
  useEffect(() => { api.get('/auth/pins').then((r) => setPins(r.pins)).catch(() => {}); }, []);
  const togglePin = (to) => {
    const n = pins.includes(to) ? pins.filter((x) => x !== to) : [...pins, to];
    setPins(n); api.put('/auth/pins', { pins: n }).catch(() => {});
  };
  const blocked = blockedBy(user, loc.pathname, loc.search);
  const [open, setOpen] = useState(() => { try { return JSON.parse(localStorage.getItem('amc_nav_open') || '{}'); } catch { return {}; } });

  const links = [
    { to: '/', label: 'Bảng tin', icon: 'news', end: true },
    { to: '/chat', label: 'Tin nhắn', icon: 'comment-round' },
    ...(has('work') ? [
      { section: 'Work+' },
      { to: '/workplus?view=mine', label: 'Việc của tôi', icon: 'tasks', badge: wp.mine_open, warn: wp.mine_overdue },
      { to: '/workplus?view=assigned', label: 'Việc tôi giao', icon: 'send', badge: wp.assigned_review },
      { to: '/workplus?view=following', label: 'Việc tôi theo dõi', icon: 'eye' },
      ...(atLeast('manager') ? [{ to: '/workplus?view=team', label: 'Nhân viên của tôi', icon: 'users' }] : []),
      { to: '/workplus?view=projects', label: 'Dự án & phòng ban', icon: 'projects' },
      { to: '/workplus?view=flow', label: 'Quy trình', icon: 'branch', badge: wp.wf_mine, warn: wp.wf_overdue },
      { to: '/workplus?view=contracts', label: 'Hợp đồng mua / bán', icon: 'contract', badge: (wp.c_approve || 0) + (wp.c_review || 0) },
      ...(user.perms?.fin_report?.view || user.perms?.fin_report?.create ? [{ to: '/workplus?view=finance', label: 'Báo cáo tài chính', icon: 'pie' }] : []),
      { to: '/workplus?view=whatsapp', label: 'WhatsApp nhắc tôi', icon: 'comment-round', badge: wp.wa_new_me },
      { to: '/workplus?view=wa-group', label: 'WhatsApp nhóm', icon: 'megaphone', badge: wp.wa_new_group },
      { to: '/work/reports', label: 'Báo cáo công việc', icon: 'chart' },
    ] : []),
    { section: 'Cá nhân' },
    { to: '/overview', label: 'Tổng quan công việc', icon: 'dashboard' },
    { to: '/settings/appearance', label: 'Cài đặt giao diện', icon: 'palette' },
    ...(has('report') ? [{ to: '/my-reports', label: 'Báo cáo của tôi', icon: 'report-pen' }] : []),
    ...(has('work') ? [
      { to: '/tasks', label: 'Công việc', icon: 'tasks' },
      { to: '/projects', label: 'Dự án & phòng ban', icon: 'projects' },
      { to: '/work/recurring', label: 'Việc lặp lại', icon: 'repeat' },
      { to: '/work/reports', label: 'Báo cáo công việc', icon: 'chart' },
      { to: '/workload', label: atLeast('manager') ? 'Khối lượng công việc' : 'Khối lượng của tôi', icon: 'gauge' },
    ] : []),
    ...(atLeast('manager') && has('report') ? [
      { section: 'Quản lý' },
      { to: '/reports', label: 'Báo cáo nhân viên', icon: 'file' },
      { to: '/submission', label: 'Tình hình nộp', icon: 'clipboard-check' },
      { to: '/dept-reports', label: 'Báo cáo phòng ban', icon: 'building' },
      { to: '/report-forms', label: 'Mẫu báo cáo & tổng hợp', icon: 'file-cog' },
    ] : []),
    ...(has('hrm') ? [
    { section: 'Nhân sự' },
    ...(HRM_MGR ? [{ to: '/hrm', label: 'Tổng quan nhân sự', icon: 'dashboard', end: true }, { to: '/hrm/reports', label: 'Báo cáo nhân sự', icon: 'pie' }] : []),
    user.perms?.hrm_profile?.view === 'own' ? { to: `/hrm/employees/${user.id}`, label: 'Hồ sơ của tôi', icon: 'user' } : { to: '/hrm/employees', label: 'Danh sách nhân sự', icon: 'users' },
    ...(user.perms?.hrm_contract?.view && user.perms.hrm_contract.view !== 'own' ? [{ to: '/hrm/contracts', label: 'Hợp đồng', icon: 'contract', end: true }, ...(user.perms?.hrm_contract?.create ? [{ to: '/hrm/contracts/batch', label: 'Tạo HĐ hàng loạt', icon: 'files' }] : [])] : []),
    ...(HRM_MGR ? [{ to: '/hrm/m/careers', label: 'Phát triển sự nghiệp', icon: 'trending' }, { to: '/hrm/m/jobfunctions', label: 'Bàn giao nghiệp vụ', icon: 'swap' },
      { to: '/hrm/m/documents', label: 'Hồ sơ nhân viên', icon: 'folder' }] : []),
    { to: '/hrm/m/requests', label: 'Đề xuất', icon: 'proposal' },
    { section: 'Chính sách' },
    { to: '/hrm/leave', label: 'Nghỉ phép', icon: 'plane' },
    { to: '/hrm/attendance', label: 'Chấm công', icon: 'clock' },
    ...(HRM_MGR || user.perms?.attendance?.edit ? [{ to: '/hrm/timesheet-codes', label: 'Mã chấm công', icon: 'scan-search' }] : []),
    { to: '/hrm/payroll', label: HRM_MGR || atLeast('company_director') ? 'Bảng lương' : 'Phiếu lương của tôi', icon: 'wallet' },
    ...(HRM_MGR ? [{ to: '/hrm/m/insurance', label: 'Bảo hiểm', icon: 'insurance' }, { to: '/hrm/m/tax', label: 'Thuế', icon: 'percent' }] : []),
    { to: '/hrm/m/benefits', label: 'Phúc lợi', icon: 'benefit' },
    { section: 'Quy định' },
    { to: '/hrm/m/board', label: 'Thông báo & văn bản', icon: 'megaphone' },
    ...(HRM_MGR ? [{ to: '/hrm/m/workrules', label: 'Quy định làm việc', icon: 'scale' }, { to: '/hrm/m/assets', label: 'Tài sản bàn giao', icon: 'laptop' }] : []),
    { section: 'Thành tựu, ghi nhận' },
    { to: '/hrm/m/merit', label: 'Giải thưởng & ghi nhận', icon: 'trophy' },
    ...(HRM_MGR ? [{ to: '/hrm/settings', label: 'Cài đặt nhân sự', icon: 'settings' }] : []),
    ] : []),
    ...(has('office') ? [
      { section: 'Office' },
      { to: '/office?tab=incoming', label: 'Công văn đến', icon: 'inbox' },
      { to: '/office?tab=outgoing', label: 'Công văn đi', icon: 'send' },
      { to: '/office?tab=notice', label: 'Thông báo', icon: 'megaphone' },
      { to: '/office?tab=decision', label: 'Quyết định', icon: 'scale' },
      { to: '/office?view=month', label: 'Theo dõi tuần / tháng / năm', icon: 'calendar' },
      { to: '/office?tab=templates', label: 'Kho mẫu văn bản', icon: 'library' },
    ] : []),
    ...(has('asset') ? [
      { section: 'Tài sản' },
      ...(user.perms?.asset?.view && user.perms.asset.view !== 'own' ? [{ to: '/assets?tab=overview', label: 'Tổng quan tài sản', icon: 'dashboard' }] : []),
      { to: '/assets?tab=list', label: user.perms?.asset?.view && user.perms.asset.view !== 'own' ? 'Danh sách tài sản' : 'Tài sản tôi giữ / mượn', icon: 'laptop' },
      { to: '/assets?tab=loans', label: 'Cho mượn – trả', icon: 'swap' },
      ...(user.perms?.asset?.audit ? [{ to: '/assets?tab=audits', label: 'Kiểm kê', icon: 'clipboard-check' }] : []),
    ] : []),
    ...(user.perms?.sales?.view ? [
      { section: 'Bán hàng' },
      { to: '/sales?view=customers', label: 'Tổng hợp theo khách', icon: 'users' },
      { to: '/sales?view=orders', label: 'Đơn hàng đã bán', icon: 'cart' },
      { to: '/sales?view=lines', label: 'Bảng kê chi tiết', icon: 'list' },
    ] : []),
    ...(user.perms?.payables?.view ? [
      { section: 'Công nợ' },
      { to: '/payables', label: 'Công nợ phải trả', icon: 'money' },
      { to: '/ai-tools', label: 'Theo dõi tài khoản AI', icon: 'zap' },
      { to: '/suppliers', label: 'Nhà cung cấp', icon: 'supplier' },
      { to: '/dntt-templates', label: 'Đề nghị thanh toán (mẫu)', icon: 'receipt' },
    ] : []),
    ...(!atLeast('admin') && appAdmin ? [{ section: 'Quản trị' }, { to: '/account', label: 'Phân quyền ứng dụng', icon: 'key' }] : []),
    ...(atLeast('admin') ? [
      { section: 'Quản trị' },
      { to: '/account', label: 'Tài khoản & phân quyền', icon: 'key' },
      { to: '/admin/org', label: 'Công ty & Phòng ban', icon: 'org' },
      { to: '/admin/users', label: 'Người dùng', icon: 'user-cog' },
      { to: '/admin/roles', label: 'Nhóm quyền', icon: 'users' },
      { to: '/admin/settings', label: 'Cấu hình', icon: 'settings' },
      { to: '/admin/security', label: 'Kiểm tra bảo mật & lỗi', icon: 'shield' },
    ] : []),
  ];

  // bỏ mục thuộc tính năng đang tắt
  const shown = links.filter((l) => l.section || !blockedBy(user, ...l.to.split('?').map((x, i) => (i ? '?' + x : x))));
  // Gom menu thành nhóm thu gọn: bấm tên nhóm để mở ứng dụng con
  const groups = [];
  for (const l of shown) {
    if (l.section) groups.push({ section: l.section, items: [] });
    else if (!groups.length) groups.push({ section: null, items: [l] });
    else groups[groups.length - 1].items.push(l);
  }
  const visibleGroups = groups.filter((g) => g.items.length);
  groups.length = 0; groups.push(...visibleGroups);
  const active = (l) => {
    if (l.to.includes('?')) {
      const [p, q] = l.to.split('?');
      if (loc.pathname !== p) return false;
      const cur = new URLSearchParams(loc.search);
      if (q === 'view=projects' && cur.get('view') === 'project') return true;
      return [...new URLSearchParams(q)].every(([k, v]) => (cur.get(k) || '') === v) && (q.includes('tab=') || !cur.get('tab'));
    }
    return l.end ? loc.pathname === l.to : loc.pathname === l.to || loc.pathname.startsWith(l.to + '/');
  };
  const isOpen = (g) => (open[g.section] ?? (pins.includes(`group:${g.section}`) || g.items.some(active)));
  const toggle = (sec) => setOpen((o) => {
    const g = groups.find((x) => x.section === sec);
    const n = { ...o, [sec]: !isOpen(g) };
    try { localStorage.setItem('amc_nav_open', JSON.stringify(n)); } catch { /* bỏ qua */ }
    return n;
  });

  // ghim cả ứng dụng (nhóm menu) lên đầu: pins = ['group:Công nợ', 'group:Nhân sự', ...]
  const pinKey = (g) => `group:${g.section}`;
  const pinnedGroups = pins.map((k) => groups.find((g) => g.section && pinKey(g) === k)).filter(Boolean);
  const restGroups = groups.filter((g) => !pinnedGroups.includes(g));
  const renderGroup = (g, i, isPinned) => !g.section
    ? g.items.map((l) => item(l, false))
    : (
      <div key={g.section + i} className={`nav-group ${isOpen(g) ? 'open' : ''} ${g.items.some(active) ? 'has-active' : ''} ${isPinned ? 'is-pinned' : ''}`}>
        <button type="button" className="nav-group-head" onClick={() => toggle(g.section)}>
          <span className="nav-icon"><I n={GROUP_ICON[g.section] || 'dashboard'} size={17} /></span><span style={{ flex: 1 }}>{g.section}</span>
          <span role="button" tabIndex={0} className={`nav-pin ${isPinned ? 'on' : ''}`} title={isPinned ? 'Bỏ ghim ứng dụng' : 'Ghim ứng dụng lên đầu menu'}
            onClick={(e) => { e.stopPropagation(); togglePin(pinKey(g)); }} onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), togglePin(pinKey(g)))}>
            <I n="pushpin" size={14} fill={isPinned ? 'currentColor' : 'none'} />
          </span>
          <span className="nav-chev"><I n="right" size={15} /></span>
        </button>
        {isOpen(g) && <div className="nav-group-body">{g.items.map((l) => item(l, true))}</div>}
      </div>
    );
  const item = (l, child) => (
    <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `nav-link${child ? ' nav-child' : ''}${(l.to.includes('?') ? active(l) : isActive) ? ' active' : ''}`}>
      <span className="nav-icon"><I n={l.icon} size={17} /></span><span className="nav-label">{l.label}</span>
      {l.warn > 0 && <span className="nav-badge red" title="Quá hạn">{l.warn}</span>}
      {l.badge > 0 && <span className="nav-badge">{l.badge > 99 ? '99+' : l.badge}</span>}
    </NavLink>
  );

  return (
    <ChatProvider>
    <div className={`app ${menu ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo img"><img src="/logo-mark.png" alt="AMACCAO" /></div>
          <div>
            <div className="brand-name">AMACCAO FLOW</div>
            <div className="brand-sub">TẬP ĐOÀN AMACCAO</div>
          </div>
        </div>
        <nav>
          {pinnedGroups.length > 0 && (
            <div className="nav-pinned">
              <div className="nav-section"><I n="pushpin" size={12} />Ứng dụng đã ghim</div>
              {pinnedGroups.map((g, i) => renderGroup(g, i, true))}
            </div>
          )}
          {restGroups.map((g, i) => renderGroup(g, i, false))}
        </nav>
      </aside>
      <div className="sidebar-overlay" onClick={() => setMenu(false)} />
      <div className="main">
        <header className="topbar">
          <button className="icon-btn hamburger" onClick={() => setMenu(!menu)} aria-label="Menu"><I n="menu" size={20} /></button>
          <div className="topbar-org">
            <span className="topbar-group"><span className="hide-sm">TẬP ĐOÀN </span><span className="amc-word"><b>AMA</b><i>CC</i><b>AO</b></span></span>
            {(user.company_name || user.department_name) && <span className="topbar-unit">{[user.company_name, user.department_name].filter(Boolean).join(' · ')}</span>}
          </div>
          <div className="topbar-right">
            <div className="tb-tools" role="toolbar" aria-label="Công cụ nhanh">
              <ModeToggle />
              <button className="icon-btn hide-sm" title="Cài đặt giao diện" onClick={() => nav('/settings/appearance')}><I n="palette" size={18} /></button>
              {isOn(user, 'chat') && <MessengerButton />}
              <NotificationBell />
            </div>
            <div className="user-chip" onClick={() => nav('/profile')} title="Tài khoản">
              <div className="avatar" style={{ background: 'var(--brand-red)' }}>{user.full_name.split(' ').pop()[0]}</div>
              <div className="user-meta">
                <div>{user.full_name}</div>
                <small>{user.role_label}</small>
              </div>
            </div>
            <button className="btn btn-ghost btn-sm" title="Đăng xuất" onClick={() => { logout(); nav('/login'); }}><I n="logout" /><span className="hide-sm">Đăng xuất</span></button>
          </div>
        </header>
        <main className="content">{blocked ? (loc.pathname === '/' ? <Navigate to="/overview" replace /> : <FeatureOff f={blocked} admin={atLeast('admin')} />) : <Suspense fallback={<div className="empty">Đang tải…</div>}><Outlet /></Suspense>}</main>
      </div>
      {isOn(user, 'chat') && <ChatDock />}
    </div>
    </ChatProvider>
  );
}
