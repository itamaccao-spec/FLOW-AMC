import { useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../../api';
import { useAuth } from '../../auth';
import { useFetch, Loading, Modal, Field, Badge, useToast, Empty, UserMultiSelect } from '../../components/ui';
import { fmtDateTime, timeAgo } from '../../constants';
import { UserModal } from '../admin/AdminUsers';
import I from '../../components/Icon';

const APP_COLOR = { report: 'blue', work: 'green', hrm: 'amber', payables: 'red' };

/* ---------- Cấp quyền ứng dụng / phạm vi / nhóm cho 1 người ---------- */
const SCOPES = [['own', 'Của mình'], ['department', 'Phòng ban'], ['company', 'Công ty'], ['group', 'Toàn tập đoàn']];
const SC_LABEL = Object.fromEntries(SCOPES);
const RANK = { own: 1, department: 2, company: 3, group: 4 };

/** Quyền từng chức năng – danh sách lấy tự động từ hệ thống nên chức năng mới tự hiện ra */
function ModulePerms({ meta, apps, value, onChange }) {
  const appOf = (code) => apps.find((a) => a.code === code);
  const usable = (a) => !a || a.access === 'allow' || (a.access === 'default' && a.default_all);
  const groups = [];
  for (const m of meta.list) {
    const key = m.app || '_sys';
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, app: appOf(m.app), name: m.app ? (appOf(m.app)?.name || m.app) : 'Hệ thống', items: [] }; groups.push(g); }
    g.items.push(m);
  }
  const ord = (g) => (g.key === '_sys' ? 999 : apps.findIndex((a) => a.code === g.key));
  groups.sort((a, b) => ord(a) - ord(b));
  const set = (mod, act, sc) => {
    const cur = { ...(value[mod] || {}) };
    if (sc) cur[act] = sc; else delete cur[act];
    const next = { ...value, [mod]: cur };
    if (!Object.keys(cur).length) delete next[mod];
    onChange(next);
  };
  const setAll = (m, sc) => onChange({ ...value, [m.code]: sc ? Object.fromEntries(m.actions.map((a) => [a, sc])) : {} });
  return (
    <div className="mp">
      <h3 style={{ margin: '18px 0 2px' }}>Quyền chức năng</h3>
      <div className="muted" style={{ marginBottom: 8, fontSize: 13 }}>Mặc định theo vai trò (chữ xám). Chọn phạm vi để <b>cấp thêm</b> cho riêng người này. Chức năng mới thêm vào hệ thống sẽ tự hiện ở đây.</div>
      {groups.map((g) => (
        <details key={g.key} className={`mp-g ${g.app && !usable(g.app) ? 'off' : ''}`} open={g.key === 'work' || g.items.some((m) => value[m.code])}>
          <summary className="mp-gh"><b>{g.app && <I n={g.app.icon} />}{g.name}{g.key === 'work' && ' (Work+)'}</b>
            <small className="muted"> · {g.items.map((m) => m.label.replace(/\s*\(Work\+\)$/, '')).join(', ')}</small>
            {g.items.some((m) => value[m.code]) && <span className="badge badge-blue" style={{ marginLeft: 6 }}>có cấp thêm</span>}
            {g.app && !usable(g.app) && <small className="muted"> · chưa được dùng ứng dụng này – tick "Được dùng" ở trên trước</small>}</summary>
          {g.items.map((m) => {
            const mine = value[m.code] || {};
            return (
              <div key={m.code} className="mp-row">
                <div className="mp-name">{m.label.replace(/\s*\(Work\+\)$/, '')}
                  <span className="mp-quick">
                    <select value="" onChange={(e) => setAll(m, e.target.value === 'none' ? null : e.target.value)} title="Đặt nhanh cho mọi thao tác">
                      <option value="">Đặt nhanh…</option>{SCOPES.map(([k, l]) => <option key={k} value={k}>Tất cả: {l}</option>)}<option value="none">Bỏ quyền cấp thêm</option>
                    </select>
                  </span>
                </div>
                <div className="mp-acts">
                  {m.actions.map((a) => {
                    const base = m.base[a]; const v = mine[a] || '';
                    return (
                      <label key={a} className={`mp-act ${v ? 'on' : ''}`}>
                        <span>{(meta.actions[a] || a).replace(/^Quản lý mẫu.*$/, 'Quản lý mẫu')}</span>
                        <select value={v} onChange={(e) => set(m.code, a, e.target.value)}>
                          <option value="">{base ? `Mặc định: ${SC_LABEL[base]}` : 'Không'}</option>
                          {SCOPES.filter(([k]) => !base || RANK[k] > RANK[base]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </details>
      ))}
    </div>
  );
}

function AccessModal({ member, orgs, groups, onClose, onSaved }) {
  const toast = useToast();
  const { data, loading } = useFetch(() => api.get(`/account/users/${member.id}/access`), [member.id]);
  const [f, setF] = useState(null);
  const [pw, setPw] = useState('');
  if (data && !f) setF({ module_perms: data.module_perms || {}, apps: data.apps, group_ids: data.group_ids, scopes: data.scopes.map((s) => ({ company_id: s.company_id || '', department_id: s.department_id || '' })), allowed_ips: data.user.allowed_ips || '' });
  const [companies, departments] = orgs || [[], []];
  const setApp = (code, patch) => setF({ ...f, apps: f.apps.map((a) => (a.code === code ? { ...a, ...patch } : a)) });
  const save = async () => {
    try {
      await api.put(`/account/users/${member.id}/access`, { ...f, scopes: f.scopes.map((s) => ({ company_id: s.company_id ? Number(s.company_id) : null, department_id: s.department_id ? Number(s.department_id) : null })) });
      if (pw) await api.post(`/account/users/${member.id}/password`, { password: pw });
      toast('Đã cập nhật quyền'); onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
  const isAdmin = member.role === 'admin';
  return (
    <Modal wide title={`Phân quyền: ${member.full_name}`} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy bỏ</button><button className="btn" disabled={!f} onClick={save}>Cập nhật</button></>}>
      {loading || !f ? <Loading /> : <>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Ứng dụng được dùng</h3>
          {!isAdmin && <span className="row">
            <button className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, apps: f.apps.map((a) => ({ ...a, access: a.default_all ? 'default' : 'allow' })) })}><I n="check" />Chọn tất cả</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, apps: f.apps.map((a) => ({ ...a, access: a.default_all ? 'deny' : 'default', is_admin: false })) })}><I n="x" />Bỏ chọn tất cả</button>
          </span>}
        </div>
        {isAdmin && <div className="warn-box" style={{ margin: '8px 0' }}>Tài khoản có vai trò <b>Quản trị hệ thống</b> luôn được dùng mọi ứng dụng nên không bỏ chọn được. Muốn giới hạn, bấm <b>Sửa</b> và đổi vai trò sang Nhân viên / Trưởng phòng… rồi phân quyền lại.</div>}
        <div><table style={{ width: '100%' }}>
          <thead><tr><th>Ứng dụng</th><th>Mặc định của ứng dụng</th><th>Được dùng</th><th>Quản trị ứng dụng</th></tr></thead>
          <tbody>{f.apps.map((a) => (
            <tr key={a.code}>
              <td><b><I n={a.icon} />{a.name}</b></td>
              <td><small className="muted">{a.default_all ? 'Tất cả được dùng' : 'Chỉ người được cấp'}</small></td>
              <td>{(() => {
                const ok = isAdmin || a.access === 'allow' || (a.access === 'default' && a.default_all);
                return <label className="row nowrap acc-use" style={{ cursor: isAdmin ? 'default' : 'pointer' }}>
                  <input type="checkbox" disabled={isAdmin} checked={ok} onChange={(e) => setApp(a.code, e.target.checked
                    ? { access: a.default_all ? 'default' : 'allow' }
                    : { access: a.default_all ? 'deny' : 'default', is_admin: false })} />
                  <span className={ok ? '' : 'muted'}>{ok ? 'Được dùng' : 'Không được dùng'}</span>
                </label>;
              })()}</td>
              <td><label className="row"><input type="checkbox" disabled={isAdmin || a.access === 'deny' || (a.access === 'default' && !a.default_all)} checked={a.is_admin} onChange={(e) => setApp(a.code, { is_admin: e.target.checked, access: e.target.checked && a.access === 'default' ? 'allow' : a.access })} /> Quản trị</label></td>
            </tr>
          ))}</tbody>
        </table></div>
        {!isAdmin && data.modules && <ModulePerms meta={data.modules} apps={f.apps} value={f.module_perms} onChange={(v) => setF({ ...f, module_perms: v })} />}
        <h3 style={{ marginTop: 16 }}>Phạm vi dữ liệu mở rộng</h3>
        <div className="muted" style={{ marginBottom: 6 }}>Ngoài đơn vị của mình ({member.company_name || '—'}{member.department_name ? ` · ${member.department_name}` : ''}), người này được xem / quản lý thêm dữ liệu (công việc, báo cáo, nhân sự, công nợ) của:</div>
        {f.scopes.map((s, i) => (
          <div key={i} className="row" style={{ marginBottom: 6 }}>
            <select value={s.company_id} onChange={(e) => setF({ ...f, scopes: f.scopes.map((x, j) => (j === i ? { company_id: e.target.value, department_id: '' } : x)) })}>
              <option value="">— Chọn công ty —</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select value={s.department_id} onChange={(e) => setF({ ...f, scopes: f.scopes.map((x, j) => (j === i ? { ...x, department_id: e.target.value } : x)) })}>
              <option value="">Toàn bộ công ty</option>
              {departments.filter((d) => String(d.company_id) === String(s.company_id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            <button className="icon-btn" onClick={() => setF({ ...f, scopes: f.scopes.filter((_, j) => j !== i) })}><I n="x" /></button>
          </div>
        ))}
        <button className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, scopes: [...f.scopes, { company_id: '', department_id: '' }] })}><I n="plus" />Thêm phạm vi</button>
        <div className="form-grid" style={{ marginTop: 16 }}>
          <Field label="Nhóm người dùng">
            <UserMultiSelect users={(groups || []).map((g) => ({ id: g.id, full_name: g.name }))} value={f.group_ids} onChange={(v) => setF({ ...f, group_ids: v })} placeholder="Chọn nhóm…" />
          </Field>
          <Field label="Giới hạn IP truy cập" hint="Bỏ trống = mọi nơi. Nhiều IP cách nhau dấu phẩy"><input value={f.allowed_ips} onChange={(e) => setF({ ...f, allowed_ips: e.target.value })} placeholder="VD: 113.161.1.10, 14.232.5.6" /></Field>
          <Field label="Đặt lại mật khẩu" hint="Bỏ trống nếu không đổi"><input value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
        </div>
      </>}
    </Modal>
  );
}

/* ---------- Thành viên ---------- */
function Members({ orgs, groups, apps }) {
  const toast = useToast();
  const { user } = useAuth();
  const [tab, setTab] = useState('all');
  const [f, setF] = useState({ q: '', company_id: '', department_id: '', group_id: '' });
  const { data, loading, reload } = useFetch(() => api.get('/account/members' + qs({ tab, ...f })), [tab, JSON.stringify(f)]);
  const [edit, setEdit] = useState(null);
  const [userModal, setUserModal] = useState(null);
  const [companies, departments] = orgs || [[], []];
  const appName = Object.fromEntries((apps || []).map((a) => [a.code, a.name]));
  const toggle = async (m) => {
    if (!confirm(`${m.is_active ? 'Vô hiệu hóa' : 'Kích hoạt lại'} tài khoản ${m.full_name}?`)) return;
    try { await api.post(`/account/users/${m.id}/active`, { is_active: !m.is_active }); toast('Đã cập nhật'); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const act = async (m, path, msg, ask) => {
    if (ask && !confirm(ask)) return;
    try { await api.post(`/account/users/${m.id}/${path}`, {}); toast(msg); reload(); } catch (e) { toast(e.message, 'err'); }
  };
  const c = data?.counts || {};
  return (
    <>
      <div className="tabs">
        {[['all', `Tất cả (${c.all ?? '…'})`], ['admins', `Quản trị (${c.admins ?? '…'})`], ['online', `Đang online (${c.online ?? '…'})`], ['locked', `Đang bị khóa (${c.locked ?? '…'})`], ['disabled', `Vô hiệu hóa (${c.disabled ?? '…'})`]].map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="card">
        <div className="filters">
          <input placeholder="Tìm tên, tài khoản, email…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value, department_id: '' })}>
            <option value="">Mọi công ty</option>{companies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <select value={f.department_id} onChange={(e) => setF({ ...f, department_id: e.target.value })}>
            <option value="">Mọi phòng ban</option>{departments.filter((d) => !f.company_id || String(d.company_id) === f.company_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <select value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })}>
            <option value="">Mọi nhóm</option>{(groups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <button className="btn right" onClick={() => setUserModal({})}><I n="plus" />Thêm thành viên</button>
        </div>
        {loading && !data ? <Loading /> : !data?.rows.length ? <Empty>Không có thành viên</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Thành viên</th><th>Đơn vị</th><th>Vai trò</th><th>Ứng dụng được dùng</th><th>Nhóm</th><th>Hoạt động</th><th /></tr></thead>
            <tbody>{data.rows.map((m) => (
              <tr key={m.id}>
                <td><b>{m.full_name}</b>{m.last_seen_at && Date.now() - new Date(m.last_seen_at) < 300000 && <span title="Đang online" style={{ color: '#16a34a' }}> ●</span>}<br /><small className="muted">@{m.username}{m.email ? ` · ${m.email}` : ''}</small></td>
                <td>{m.company_name}<br /><small className="muted">{m.department_name}{m.position ? ` · ${m.position}` : ''}</small></td>
                <td>{m.role_label}{m.app_members.filter((x) => x.is_admin).map((x) => <div key={x.app}><Badge color="amber">QT {appName[x.app]}</Badge></div>)}</td>
                <td>{m.apps.map((a) => <Badge key={a} color={APP_COLOR[a]}>{appName[a] || a}</Badge>)}
                  {m.app_members.filter((x) => x.access === 'deny').map((x) => <Badge key={x.app} color="gray"><I n="ban" />{appName[x.app]}</Badge>)}
                  {m.scope_count > 0 && <div><small className="muted">+{m.scope_count} phạm vi mở rộng</small></div>}
                  {m.allowed_ips && <div><small className="muted">Giới hạn IP</small></div>}
                  {m.totp_enabled && <div><Badge color="green"><I n="shield" />Xác thực 2 lớp</Badge></div>}
                  {m.locked && <div><Badge color="red"><I n="lock" />Khóa đăng nhập{new Date(m.locked_until).getFullYear() > 9000 ? '' : ` đến ${new Date(m.locked_until).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`}</Badge></div>}</td>
                <td>{m.groups.map((g) => <div key={g.id}><small>{g.name}</small></div>)}</td>
                <td><small>{m.last_login_at ? `Đăng nhập ${timeAgo(m.last_login_at)}` : 'Chưa đăng nhập'}</small></td>
                <td className="nowrap">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit(m)}>Phân quyền</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setUserModal(m)}>Sửa</button>
                  {m.locked && <button className="btn btn-ghost btn-sm" onClick={() => act(m, 'unlock', 'Đã mở khóa')}>Mở khóa</button>}
                  {m.totp_enabled && <button className="btn btn-ghost btn-sm" onClick={() => act(m, 'reset-mfa', 'Đã đặt lại xác thực 2 lớp', `Đặt lại xác thực 2 lớp của ${m.full_name}? (dùng khi mất điện thoại — lần đăng nhập sau phải quét QR lại)`)}>Đặt lại 2FA</button>}
                  {m.id !== user.id && <button className="btn btn-ghost btn-sm" onClick={() => toggle(m)}>{m.is_active ? 'Vô hiệu hóa' : 'Kích hoạt'}</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <AccessModal member={edit} orgs={orgs} groups={groups} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {userModal && <UserModal item={userModal.id ? userModal : null} companies={companies} departments={departments} onClose={() => setUserModal(null)} onSaved={() => { setUserModal(null); toast('Đã lưu'); reload(); }} />}
    </>
  );
}

/* ---------- Ứng dụng ---------- */
function AppMembersModal({ app, dir, groups, onClose, onSaved }) {
  const toast = useToast();
  const { user } = useAuth();
  const { data, reload } = useFetch(() => api.get(`/account/apps/${app.code}/members`), [app.code]);
  const [add, setAdd] = useState({ user_ids: [], access: 'allow', is_admin: false });
  const [gids, setGids] = useState(app.groups.map((g) => g.id));
  const run = async (fn, msg) => { try { await fn(); toast(msg); reload(); onSaved(false); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Modal wide title={app.name} onClose={() => onSaved(true)}>
      <div className="muted" style={{ marginBottom: 8 }}>{app.description}</div>
      {user.role === 'admin' && (
        <div className="card" style={{ padding: 12 }}>
          <label className="row"><input type="checkbox" checked={app.default_all} onChange={(e) => run(() => api.put(`/account/apps/${app.code}`, { default_all: e.target.checked }), 'Đã cập nhật')} />
            <b>Mặc định tất cả tài khoản được dùng</b></label>
          <small className="muted">Bật: mọi người dùng được, trừ người bị "Chặn". Tắt: chỉ thành viên được cấp, thành viên của nhóm được cấp và quản trị.</small>
          <Field label="Nhóm người dùng được cấp ứng dụng này">
            <div className="row"><div style={{ flex: 1 }}><UserMultiSelect users={(groups || []).map((g) => ({ id: g.id, full_name: g.name }))} value={gids} onChange={setGids} placeholder="Chọn nhóm…" /></div>
              <button className="btn btn-sm" onClick={() => run(() => api.put(`/account/apps/${app.code}/groups`, { group_ids: gids }), 'Đã lưu nhóm')}>Lưu nhóm</button></div>
          </Field>
        </div>
      )}
      <h3>Thêm thành viên / quản trị</h3>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><UserMultiSelect users={dir} value={add.user_ids} onChange={(v) => setAdd({ ...add, user_ids: v })} /></div>
        <select value={add.access} onChange={(e) => setAdd({ ...add, access: e.target.value })}><option value="allow">Cho phép</option><option value="deny">Chặn</option></select>
        {user.role === 'admin' && add.access === 'allow' && <label className="row"><input type="checkbox" checked={add.is_admin} onChange={(e) => setAdd({ ...add, is_admin: e.target.checked })} />Quản trị</label>}
        <button className="btn" disabled={!add.user_ids.length} onClick={() => run(() => api.put(`/account/apps/${app.code}/members`, add), 'Đã thêm').then(() => setAdd({ user_ids: [], access: 'allow', is_admin: false }))}>Thêm</button>
      </div>
      <h3 style={{ marginTop: 16 }}>Danh sách được cấp riêng ({data?.length ?? 0})</h3>
      {!data ? <Loading /> : !data.length ? <Empty>Chưa cấp riêng cho ai</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thành viên</th><th>Đơn vị</th><th>Quyền</th><th /></tr></thead>
          <tbody>{data.map((m) => (
            <tr key={m.user_id}>
              <td>{m.full_name} <small className="muted">@{m.username}</small></td>
              <td><small>{[m.company_name, m.department_name].filter(Boolean).join(' · ')}</small></td>
              <td>{m.access === 'deny' ? <Badge color="gray">Chặn</Badge> : m.is_admin ? <Badge color="amber">Quản trị</Badge> : <Badge color="green">Thành viên</Badge>}</td>
              <td><button className="icon-btn" title="Bỏ cấp riêng" onClick={() => run(() => api.del(`/account/apps/${app.code}/members/${m.user_id}`), 'Đã bỏ')}><I n="x" /></button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}
function Apps({ groups, dir }) {
  const { data, loading, reload } = useFetch(() => api.get('/account/apps'), []);
  const [open, setOpen] = useState(null);
  if (loading && !data) return <Loading />;
  const cur = open && data.find((a) => a.code === open);
  return (
    <>
      <div className="ov-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))', gap: 12 }}>
        {data.map((a) => (
          <div key={a.code} className="card" style={{ margin: 0 }}>
            <h2 style={{ marginBottom: 4 }}><I n={a.icon} />{a.name}</h2>
            <div className="muted" style={{ minHeight: 36 }}>{a.description}</div>
            <div style={{ margin: '8px 0' }}>{a.default_all ? <Badge color="green">Tất cả được dùng</Badge> : <Badge color="amber">Chỉ người được cấp</Badge>}
              {a.member_count > 0 && <Badge color="blue">{a.member_count} cấp riêng</Badge>}{a.deny_count > 0 && <Badge color="gray">{a.deny_count} bị chặn</Badge>}</div>
            <small className="muted">Quản trị: {a.admins.map((x) => x.full_name).join(', ') || '—'}</small><br />
            <small className="muted">Nhóm: {a.groups.map((x) => x.name).join(', ') || '—'}</small>
            {a.can_manage && <div style={{ marginTop: 8 }}><button className="btn btn-sm" onClick={() => setOpen(a.code)}>Quản lý quyền truy cập</button></div>}
          </div>
        ))}
      </div>
      {cur && <AppMembersModal app={cur} dir={dir} groups={groups} onClose={() => setOpen(null)} onSaved={(close) => { reload(); if (close) setOpen(null); }} />}
    </>
  );
}

/* ---------- Nhóm người dùng ---------- */
function GroupModal({ group, dir, apps, onClose, onSaved }) {
  const [f, setF] = useState(group ? { name: group.name, handle: group.handle || '', description: group.description || '', user_ids: group.members.map((m) => m.id), apps: group.apps || [] }
    : { name: '', handle: '', description: '', user_ids: [], apps: [] });
  const [err, setErr] = useState('');
  const save = async () => { try { group ? await api.put(`/account/groups/${group.id}`, f) : await api.post('/account/groups', f); onSaved(); } catch (e) { setErr(e.message); } };
  return (
    <Modal wide title={group ? 'Sửa nhóm' : 'Tạo nhóm người dùng'} onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Hủy</button><button className="btn" disabled={!f.name.trim()} onClick={save}>Lưu</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <Field label="Tên nhóm" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Mã nhóm (handle)"><input value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} placeholder="ke-toan" /></Field>
      </div>
      <Field label="Mô tả"><textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Field label="Thành viên"><UserMultiSelect users={dir} value={f.user_ids} onChange={(v) => setF({ ...f, user_ids: v })} /></Field>
      <Field label="Ứng dụng nhóm được dùng" hint="Thành viên nhóm được dùng các ứng dụng này kể cả khi ứng dụng không mở cho tất cả">
        <div className="row" style={{ flexWrap: 'wrap' }}>{(apps || []).map((a) => (
          <label key={a.code} className="row" style={{ minWidth: 0 }}><input type="checkbox" checked={f.apps.includes(a.code)}
            onChange={(e) => setF({ ...f, apps: e.target.checked ? [...f.apps, a.code] : f.apps.filter((x) => x !== a.code) })} /><I n={a.icon} />{a.name}</label>))}</div>
      </Field>
    </Modal>
  );
}
function Groups({ groups, reload, dir, apps }) {
  const [m, setM] = useState(null);
  const appName = Object.fromEntries((apps || []).map((a) => [a.code, a.name]));
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}><button className="btn" onClick={() => setM({})}><I n="plus" />Tạo nhóm</button></div>
      {!groups?.length ? <Empty>Chưa có nhóm người dùng</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Nhóm</th><th>Thành viên</th><th>Ứng dụng</th><th /></tr></thead>
          <tbody>{groups.map((g) => (
            <tr key={g.id}>
              <td><b>{g.name}</b>{g.handle && <small className="muted"> @{g.handle}</small>}<br /><small className="muted">{g.description}</small></td>
              <td>{g.members.length} người<br /><small className="muted">{g.members.slice(0, 5).map((x) => x.full_name).join(', ')}{g.members.length > 5 ? '…' : ''}</small></td>
              <td>{(g.apps || []).map((a) => <Badge key={a} color={APP_COLOR[a]}>{appName[a] || a}</Badge>)}</td>
              <td className="nowrap"><button className="btn btn-ghost btn-sm" onClick={() => setM(g)}>Sửa</button>
                <button className="icon-btn" onClick={async () => { if (confirm(`Xóa nhóm ${g.name}?`)) { await api.del(`/account/groups/${g.id}`); reload(); } }}><I n="x" /></button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {m && <GroupModal group={m.id ? m : null} dir={dir} apps={apps} onClose={() => setM(null)} onSaved={() => { setM(null); reload(); }} />}
    </div>
  );
}

/* ---------- Lịch sử đăng nhập ---------- */
function LoginLog() {
  const [failed, setFailed] = useState(false);
  const { data, loading } = useFetch(() => api.get('/account/login-log' + qs({ failed: failed ? 1 : '', limit: 500 })), [failed]);
  return (
    <div className="card">
      <div className="filters"><label className="row"><input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Chỉ đăng nhập thất bại</label></div>
      {loading && !data ? <Loading /> : !data?.length ? <Empty>Chưa có lịch sử</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Kết quả</th><th>IP</th><th>Thiết bị / trình duyệt</th></tr></thead>
          <tbody>{data.map((l) => (
            <tr key={l.id}>
              <td>{fmtDateTime(l.created_at)}</td>
              <td>{l.full_name || l.username}</td>
              <td>{l.success ? <Badge color="green">Thành công</Badge> : <Badge color="red">Sai mật khẩu</Badge>}</td>
              <td>{l.ip}</td>
              <td><small className="muted">{(l.user_agent || '').slice(0, 90)}</small></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export default function Account() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || (user.role === 'admin' ? 'members' : 'apps');
  const orgs = useFetch(() => Promise.all([api.get('/companies'), api.get('/departments')]), []);
  const groups = useFetch(() => api.get('/account/groups'), []);
  const apps = useFetch(() => api.get('/account/apps'), []);
  const dir = useFetch(() => api.get('/users/directory'), []);
  const tabs = user.role === 'admin'
    ? [['members', 'Thành viên'], ['groups', 'Nhóm người dùng'], ['apps', 'Ứng dụng'], ['logins', 'Lịch sử đăng nhập']]
    : [['apps', 'Ứng dụng tôi quản trị']];
  return (
    <>
      <div className="page-head">
        <div><h1>Tài khoản & phân quyền</h1>
          <div className="sub">Ai được vào ứng dụng nào, xem dữ liệu công ty / phòng ban nào, nhóm người dùng, lịch sử đăng nhập</div></div>
      </div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setSp({ tab: k })}>{l}</button>)}</div>
      {tab === 'members' && <Members orgs={orgs.data} groups={groups.data} apps={apps.data} />}
      {tab === 'groups' && <Groups groups={groups.data} reload={groups.reload} dir={dir.data} apps={apps.data} />}
      {tab === 'apps' && <Apps groups={groups.data} dir={dir.data} />}
      {tab === 'logins' && <LoginLog />}
    </>
  );
}
