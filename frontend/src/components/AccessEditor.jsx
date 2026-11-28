// Phân quyền ứng dụng + nhóm quyền chức năng cho 1 tài khoản (dùng trong form Thêm / Sửa người dùng)
import I from './Icon';

const SCOPE_LABEL = { own: 'của bản thân', department: 'trong phòng ban', company: 'trong công ty', group: 'toàn tập đoàn' };

/** Quyền mặc định theo vai trò trong hệ thống */
export const ROLE_INFO = {
  employee: 'Lập báo cáo của mình, nhận và cập nhật việc được giao, xem dữ liệu của bản thân.',
  manager: 'Như nhân viên + duyệt báo cáo, giao việc, xem dữ liệu của cả phòng; lập báo cáo phòng.',
  company_director: 'Xem toàn bộ dữ liệu công ty mình, cho ý kiến báo cáo phòng, giao việc trong công ty.',
  group_director: 'Xem toàn tập đoàn (báo cáo, công việc, nhân sự…), giao việc mọi công ty.',
  admin: 'Toàn quyền: mọi ứng dụng, danh mục, tài khoản và cấu hình hệ thống.',
};

/** Giá trị ban đầu cho tài khoản mới: dùng các ứng dụng "mặc định cho tất cả" */
export const emptyAccess = (meta) => ({
  apps: (meta?.apps || []).map((a) => ({ code: a.code, access: 'default', is_admin: false })),
  role_ids: [], group_ids: [],
});

export function AccessEditor({ meta, value, onChange, role }) {
  if (!meta || !value) return null;
  if (role === 'admin') return <div className="info" style={{ margin: 0 }}><I n="shield" /> Vai trò <b>Quản trị hệ thống</b> luôn được dùng <b>mọi ứng dụng</b> với toàn quyền. Muốn chọn / bỏ chọn từng ứng dụng, đổi vai trò sang Nhân viên, Trưởng phòng…</div>;
  const st = (code) => value.apps.find((a) => a.code === code) || { code, access: 'default', is_admin: false };
  const setApp = (code, patch) => onChange({ ...value, apps: [...value.apps.filter((a) => a.code !== code), { ...st(code), ...patch }] });
  const on = (a) => { const s = st(a.code); return s.access === 'allow' || (s.access === 'default' && a.default_all); };
  const toggleApp = (a, v) => setApp(a.code, v
    ? { access: a.default_all ? 'default' : 'allow' }
    : { access: a.default_all ? 'deny' : 'default', is_admin: false });
  const toggleList = (k, id, v) => onChange({ ...value, [k]: v ? [...value[k], id] : value[k].filter((x) => x !== id) });
  const permText = (p) => Object.entries(p || {}).map(([m, acts]) => `${meta.modules[m]?.label || m}: ${acts.map((x) => meta.actions[x] || x).join(', ')}`).join(' · ');

  return (
    <div className="acc-ed">
      <div className="row" style={{ justifyContent: 'space-between', margin: '4px 0 6px' }}>
        <h3 style={{ margin: 0 }}><I n="dashboard" />Ứng dụng được vào</h3>
        <span className="row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ ...value, apps: meta.apps.map((a) => ({ ...st(a.code), access: a.default_all ? 'default' : 'allow' })) })}><I n="check" />Chọn tất cả</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ ...value, apps: meta.apps.map((a) => ({ ...st(a.code), access: a.default_all ? 'deny' : 'default', is_admin: false })) })}><I n="x" />Bỏ chọn tất cả</button>
        </span>
      </div>
      <div className="acc-apps">
        {meta.apps.map((a) => {
          const s = st(a.code); const ok = on(a);
          return (
            <div key={a.code} className={`acc-app ${ok ? 'on' : ''}`}>
              <label className="row nowrap" style={{ flex: 1, cursor: 'pointer' }}>
                <input type="checkbox" checked={ok} onChange={(e) => toggleApp(a, e.target.checked)} />
                <span><b><I n={a.icon} />{a.name}</b>{a.default_all && <small className="muted"> · mặc định ai cũng dùng</small>}</span>
              </label>
              <label className="row nowrap acc-admin" title="Quản lý thành viên & cấu hình riêng của ứng dụng này">
                <input type="checkbox" disabled={!ok} checked={!!s.is_admin} onChange={(e) => setApp(a.code, { is_admin: e.target.checked, access: e.target.checked && !a.default_all ? 'allow' : s.access })} />
                <small>Quản trị app</small>
              </label>
            </div>
          );
        })}
      </div>

      <h3 style={{ margin: '14px 0 4px' }}><I n="key" />Nhóm quyền chức năng</h3>
      <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>Cấp thêm quyền ngoài vai trò (vd. nhân viên nhân sự được sửa hồ sơ, kế toán được xem công nợ). Tạo / sửa nhóm ở <b>Nhân sự → Nhóm quyền</b>.</div>
      {!meta.roles.length ? <div className="muted">Chưa có nhóm quyền nào</div> : (
        <div className="acc-roles">
          {meta.roles.map((r) => (
            <label key={r.id} className={`acc-role ${value.role_ids.includes(r.id) ? 'on' : ''}`}>
              <input type="checkbox" checked={value.role_ids.includes(r.id)} onChange={(e) => toggleList('role_ids', r.id, e.target.checked)} />
              <span>
                <b>{r.name}</b> <small className="muted">· phạm vi {SCOPE_LABEL[r.scope] || r.scope}</small>
                <small className="acc-perm">{permText(r.permissions) || r.description || 'Chưa cấu hình quyền'}</small>
              </span>
            </label>
          ))}
        </div>
      )}

      {meta.groups.length > 0 && <>
        <h3 style={{ margin: '14px 0 4px' }}><I n="users" />Nhóm người dùng</h3>
        <div className="row">
          {meta.groups.map((g) => (
            <label key={g.id} className={`chip-check ${value.group_ids.includes(g.id) ? 'on' : ''}`}>
              <input type="checkbox" checked={value.group_ids.includes(g.id)} onChange={(e) => toggleList('group_ids', g.id, e.target.checked)} />{g.name}
            </label>
          ))}
        </div>
      </>}
    </div>
  );
}
