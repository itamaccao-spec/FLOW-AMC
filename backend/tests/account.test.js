/** Kiểm thử Tài khoản & phân quyền ứng dụng + Base Work bổ sung */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
const { matches } = require('../src/lib/recurrence');

let server; let base;
const tokens = {}; const me = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : null };
}
async function login(k, u, p) {
  const r = await api(null, 'POST', '/auth/login', { username: u, password: p });
  assert.equal(r.status, 200, `đăng nhập ${u}`);
  tokens[k] = r.body.token;
  me[k] = (await api(k, 'GET', '/auth/me')).body;
}

test.before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM user_groups WHERE name LIKE 'ACC:%'`);
  await pool.query(`DELETE FROM tasks WHERE title LIKE 'ACC:%'`);
  await pool.query(`DELETE FROM task_recurrences WHERE title LIKE 'ACC:%'`);
  await pool.query(`DELETE FROM projects WHERE code LIKE 'ACC-%'`);
  await login('admin', 'admin', 'Admin@123');
  await login('nv', 'nv.cntt1', '123456');
  await login('tp', 'tp.cntt', '123456');
  await login('nvx', 'nv.vh1', '123456');
  await pool.query('DELETE FROM app_members WHERE user_id = ANY($1)', [[me.nv.id, me.tp.id, me.nvx.id]]);
  await pool.query('DELETE FROM user_scopes WHERE user_id = ANY($1)', [[me.nv.id, me.tp.id, me.nvx.id]]);
});
test.after(async () => {
  await pool.query('DELETE FROM app_members WHERE user_id = ANY($1)', [[me.nv.id, me.tp.id, me.nvx.id]]);
  await pool.query('DELETE FROM user_scopes WHERE user_id = ANY($1)', [[me.nv.id, me.tp.id, me.nvx.id]]);
  await pool.query(`UPDATE users SET module_perms = '{}' WHERE id = ANY($1)`, [[me.nv.id, me.tp.id, me.nvx.id]]);
  await pool.query(`DELETE FROM user_groups WHERE name LIKE 'ACC:%'`);
  await pool.query(`UPDATE apps SET default_all = (code NOT IN ('payables', 'sales'))`);
  server.close(); await pool.end();
});

test('Mặc định: nhân viên dùng báo cáo/công việc/nhân sự, không dùng công nợ', async () => {
  assert.deepEqual(me.nv.apps, ['feed', 'report', 'work', 'hrm', 'office', 'asset']);
  assert.equal((await api('nv', 'GET', '/payables')).status, 403);
  assert.equal((await api('nv', 'GET', '/tasks')).status, 200);
});

test('Quyền chức năng cấp riêng: danh mục tự động, cấp / thu hồi Báo cáo tài chính', async () => {
  let r = await api('admin', 'GET', `/account/users/${me.nv.id}/access`);
  const fin = r.body.modules.list.find((m) => m.code === 'fin_report');
  assert.ok(fin && fin.app === 'work' && fin.actions.includes('view'));
  assert.deepEqual(fin.base, {}); // nhân viên mặc định không có
  assert.equal((await api('nv', 'GET', '/fin-reports/templates')).status, 403);
  r = await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { module_perms: { fin_report: { view: 'company', create: 'own' }, hack: { view: 'group' }, payables: { fly: 'group' } } });
  assert.equal(r.status, 200);
  const perms = (await api('nv', 'GET', '/auth/me')).body.perms;
  assert.equal(perms.fin_report.view, 'company'); assert.equal(perms.fin_report.create, 'own');
  assert.equal((await api('nv', 'GET', '/fin-reports/templates')).status, 200);
  r = await api('admin', 'GET', `/account/users/${me.nv.id}/access`);
  assert.deepEqual(r.body.module_perms, { fin_report: { view: 'company', create: 'own' } });
  await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { module_perms: {} });
  assert.equal((await api('nv', 'GET', '/fin-reports/templates')).status, 403);
});

test('Chặn ứng dụng theo người và cấp lại; ghi lịch sử đăng nhập', async () => {
  let r = await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { apps: [{ code: 'work', access: 'deny' }] });
  assert.equal(r.status, 200);
  assert.equal((await api('nv', 'GET', '/tasks')).status, 403);
  assert.equal((await api('nv', 'GET', '/projects')).status, 403);
  r = await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { apps: [{ code: 'work', access: 'default' }, { code: 'payables', access: 'allow' }] });
  assert.equal((await api('nv', 'GET', '/tasks')).status, 200);
  assert.equal((await api('nv', 'GET', '/payables')).status, 200, 'thành viên công nợ được xem');
  const acc = (await api('admin', 'GET', `/account/users/${me.nv.id}/access`)).body;
  assert.equal(acc.apps.find((a) => a.code === 'payables').access, 'allow');
  assert.equal((await api('nv', 'GET', '/account/members')).status, 403);
  const log = (await api('admin', 'GET', `/account/login-log?user_id=${me.nv.id}`)).body;
  assert.ok(log.length >= 1 && log[0].success);
});

test('Nhóm người dùng cấp quyền ứng dụng; tắt "mặc định tất cả"', async () => {
  await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { apps: [{ code: 'payables', access: 'default' }] });
  const g = await api('admin', 'POST', '/account/groups', { name: 'ACC: Kế toán', handle: 'acc-ketoan', user_ids: [me.nvx.id], apps: ['payables'] });
  assert.equal(g.status, 201);
  assert.equal((await api('nvx', 'GET', '/payables')).status, 200);
  assert.equal((await api('nv', 'GET', '/payables')).status, 403);
  await api('admin', 'PUT', '/account/apps/hrm', { default_all: false });
  assert.equal((await api('nv', 'GET', '/hrm/leave')).status, 403);
  await api('admin', 'PUT', '/account/apps/hrm/members', { user_ids: [me.nv.id] });
  assert.notEqual((await api('nv', 'GET', '/hrm/leave')).status, 403);
  await api('admin', 'PUT', '/account/apps/hrm', { default_all: true });
  const apps = (await api('admin', 'GET', '/account/apps')).body;
  assert.equal(apps.find((a) => a.code === 'payables').groups[0].name, 'ACC: Kế toán');
  const m = (await api('admin', 'GET', '/account/members')).body;
  assert.ok(m.counts.all > 0 && m.rows.find((u) => u.id === me.nvx.id).apps.includes('payables'));
});

test('Quản trị ứng dụng: quản lý thành viên của ứng dụng đó', async () => {
  assert.equal((await api('tp', 'GET', '/account/apps/hrm/members')).status, 403);
  await api('admin', 'PUT', '/account/apps/hrm/members', { user_ids: [me.tp.id], is_admin: true });
  assert.equal((await api('tp', 'GET', '/account/apps/hrm/members')).status, 200);
  assert.equal((await api('tp', 'PUT', '/account/apps/hrm/members', { user_ids: [me.nvx.id], is_admin: true })).status, 403);
  // quản trị HRM xem hồ sơ toàn tập đoàn
  const emps = (await api('tp', 'GET', '/hrm/employees')).body;
  assert.ok(emps.some((e) => e.company_id !== me.tp.company_id), 'thấy nhân sự công ty khác');
});

test('Phạm vi mở rộng: trưởng phòng được xem thêm công ty khác', async () => {
  await pool.query('DELETE FROM app_members WHERE user_id = $1', [me.tp.id]);
  const before = (await api('tp', 'GET', '/users')).body;
  assert.ok(before.every((u) => u.department_id === me.tp.department_id || u.id === me.tp.id));
  await api('admin', 'PUT', `/account/users/${me.tp.id}/access`, { scopes: [{ company_id: me.nvx.company_id }] });
  const after = (await api('tp', 'GET', '/users')).body;
  assert.ok(after.some((u) => u.id === me.nvx.id));
  await api('admin', 'PUT', `/account/users/${me.tp.id}/access`, { scopes: [] });
});

test('Base Work: nhóm công việc, nhãn, thất bại, thảo luận, tài liệu, báo cáo, lặp lại', async () => {
  const p = await api('tp', 'POST', '/projects', { code: 'ACC-1', name: 'ACC dự án', groups: ['Thiết kế', 'Triển khai'], members: [{ user_id: me.nv.id }] });
  assert.equal(p.status, 201);
  const pd = (await api('tp', 'GET', `/projects/${p.body.id}`)).body;
  assert.equal(pd.groups.length, 2);
  const t = await api('tp', 'POST', '/tasks', { title: 'ACC: việc nhóm', assignee_id: me.nv.id, project_id: p.body.id, group_id: pd.groups[1].id, labels: ['gấp', 'web'] });
  assert.equal(t.status, 201);
  const list = (await api('tp', 'GET', `/tasks?project_id=${p.body.id}&label=web`)).body;
  assert.equal(list[0].group_name, 'Triển khai');
  assert.equal((await api('nv', 'POST', `/tasks/${t.body.id}/action`, { action: 'fail' })).status, 403);
  assert.equal((await api('tp', 'POST', `/tasks/${t.body.id}/action`, { action: 'fail', note: 'không đạt' })).status, 200);
  const rep = (await api('tp', 'GET', `/work/reports?group_by=project&project_id=${p.body.id}`)).body;
  assert.equal(rep[0].failed, 1);
  assert.equal((await api('nv', 'POST', `/projects/${p.body.id}/posts`, { content: 'Chào cả nhóm' })).status, 201);
  assert.equal((await api('tp', 'GET', `/projects/${p.body.id}/posts`)).body.length, 1);
  const f = await api('nv', 'POST', `/projects/${p.body.id}/files`, { file_name: 'a.txt', mime: 'text/plain', data: Buffer.from('xin chao').toString('base64') });
  assert.equal(f.status, 201);
  assert.equal((await api('tp', 'GET', `/projects/${p.body.id}/files`)).body.length, 1);
  assert.ok((await api('tp', 'GET', `/projects/${p.body.id}/activity`)).body.length >= 2);
  assert.ok((await api('tp', 'GET', '/work/labels')).body.some((l) => l.label === 'web'));

  const rc = await api('tp', 'POST', '/work/recurrences', { title: 'ACC: báo cáo tuần', assignee_id: me.nv.id, frequency: 'weekly', weekdays: [1], due_days: 2, checklist: ['Tổng hợp', 'Gửi'] });
  assert.equal(rc.status, 201);
  assert.equal((await api('nvx', 'POST', '/work/recurrences', { title: 'ACC: x', assignee_id: me.nv.id, frequency: 'daily' })).status, 403);
  const run = await api('tp', 'POST', `/work/recurrences/${rc.body.id}/run`);
  assert.equal(run.status, 201);
  const nt = (await api('nv', 'GET', `/tasks/${run.body.id}`)).body;
  assert.equal(nt.progress_mode, 'checklist');
  assert.ok(matches({ frequency: 'weekly', weekdays: [1] }, new Date('2026-11-16T08:00:00')));
  assert.ok(!matches({ frequency: 'weekly', weekdays: [1] }, new Date('2026-11-17T08:00:00')));
  assert.ok(matches({ frequency: 'monthly', month_day: 31 }, new Date('2026-11-30T08:00:00')));
});
