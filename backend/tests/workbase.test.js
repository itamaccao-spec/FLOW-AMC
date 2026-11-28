/** Work+ theo Base Wework/Workflow: kết quả, phụ thuộc, mục tiêu, cài đặt dự án, báo cáo, hàng loạt, Excel, quy trình */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base;
const tokens = {}; const me = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM tasks WHERE title LIKE 'WB:%'`);
  await pool.query(`DELETE FROM projects WHERE code LIKE 'WB-%'`);
  await pool.query(`DELETE FROM wf_processes WHERE name LIKE 'WB:%'`);
  for (const [k, u, p] of [['tp', 'tp.cntt', '123456'], ['nv', 'nv.cntt1', '123456'], ['nv2', 'nv.cntt2', '123456'], ['x', 'nv.vh1', '123456']]) {
    const r = await api(null, 'POST', '/auth/login', { username: u, password: p }); assert.equal(r.status, 200, u);
    tokens[k] = r.body.token; me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
});
test.after(async () => { server.close(); await pool.end(); });

test('Dự án: cài đặt, mục tiêu, kết quả, phụ thuộc, trường tùy chỉnh, báo cáo, hàng loạt, Excel', async () => {
  const pr = await api('tp', 'POST', '/projects', { code: 'WB-1', name: 'WB: Dự án', members: [{ user_id: me.nv.id, role: 'member' }, { user_id: me.nv2.id, role: 'member' }] });
  assert.equal(pr.status, 201, JSON.stringify(pr.body)); const pid = pr.body.id;
  let r = await api('tp', 'PUT', `/projects/${pid}/settings`, { review_enabled: false, fail_enabled: false, require_due: true, require_description: false, require_result: true, lock_done: true,
    custom_fields: [{ key: 'hang_muc', label: 'Hạng mục', type: 'select', options: ['Móng', 'Thân'] }, { key: 'kl', label: 'Khối lượng', type: 'number' }], default_view: 'kanban' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await api('nv', 'PUT', `/projects/${pid}/settings`, { review_enabled: true, fail_enabled: true, require_due: false, require_description: false, require_result: false, lock_done: false, custom_fields: [], default_view: 'list' });
  assert.equal(r.status, 403, 'thành viên không sửa cài đặt');
  const g = await api('tp', 'POST', `/projects/${pid}/goals`, { title: 'Xong phần móng', due_date: '2026-12-31' });
  assert.equal(g.status, 201);
  // bắt buộc thời hạn
  r = await api('tp', 'POST', '/tasks', { title: 'WB: thiếu hạn', assignee_id: me.nv.id, project_id: pid });
  assert.equal(r.status, 400); assert.match(r.body.error, /thời hạn/);
  const t1 = (await api('tp', 'POST', '/tasks', { title: 'WB: Đào móng', assignee_id: me.nv.id, project_id: pid, due_date: '2026-12-20', goal_id: g.body.id, important: true, priority: 'urgent', estimate_hours: 16,
    custom: { hang_muc: 'Móng', kl: '120', la: 'bỏ' } })).body.id;
  const t2 = (await api('tp', 'POST', '/tasks', { title: 'WB: Đổ bê tông', assignee_id: me.nv2.id, project_id: pid, due_date: '2026-12-25', goal_id: g.body.id, dep_ids: [t1] })).body.id;
  r = await api('tp', 'PUT', `/tasks/${t1}`, { title: 'WB: Đào móng', assignee_id: me.nv.id, project_id: pid, due_date: '2026-12-20', goal_id: g.body.id, dep_ids: [t2] });
  assert.equal(r.status, 400, 'vòng lặp phụ thuộc'); assert.match(r.body.error, /vòng lặp/);
  let d = (await api('nv2', 'GET', `/tasks/${t2}`)).body;
  assert.equal(d.deps[0].id, t1); assert.equal(d.goal.id, g.body.id);
  d = (await api('nv', 'GET', `/tasks/${t1}`)).body;
  assert.deepEqual(d.custom, { hang_muc: 'Móng', kl: 120 }); assert.equal(Number(d.estimate_hours), 16); assert.equal(d.important, true);
  assert.equal(d.dependents[0].id, t2);
  // bắt buộc kết quả; không cần duyệt → xong luôn
  r = await api('nv', 'POST', `/tasks/${t1}/progress`, { progress: 100 });
  assert.equal(r.status, 400); assert.match(r.body.error, /Kết quả/);
  r = await api('nv', 'POST', `/tasks/${t1}/progress`, { progress: 100, result: 'Đào xong 120m3' });
  assert.equal(r.body.status, 'done');
  r = await api('nv', 'POST', `/tasks/${t1}/attachments`, { kind: 'result', files: [{ name: 'bien-ban.txt', content: Buffer.from('ok').toString('base64') }] });
  d = (await api('nv', 'GET', `/tasks/${t1}`)).body;
  assert.equal(d.result, 'Đào xong 120m3'); assert.equal(d.result_files.length, 1); assert.equal(d.attachments.length, 0);
  r = await api('tp', 'PUT', `/tasks/${t1}`, { title: 'WB: sửa', assignee_id: me.nv.id, project_id: pid, due_date: '2026-12-20' });
  assert.equal(r.status, 400, 'khóa việc đã xong');
  r = await api('tp', 'PUT', `/tasks/${t2}/status`, { status: 'failed' });
  assert.equal(r.status, 400, 'tắt thất bại');
  // mục tiêu & báo cáo
  const goals = (await api('nv', 'GET', `/projects/${pid}/goals`)).body;
  assert.equal(goals[0].task_count, 2); assert.equal(goals[0].done_count, 1); assert.equal(goals[0].progress, 50);
  const rep = (await api('nv', 'GET', `/projects/${pid}/report`)).body;
  assert.equal(rep.summary.total, 2); assert.equal(rep.summary.done, 1); assert.equal(rep.eisenhower.do, 0);
  assert.equal(rep.daily.length, 30); assert.equal(rep.weekly.length, 12);
  // hàng loạt
  r = await api('tp', 'POST', '/tasks/bulk', { ids: [t2], action: 'priority', value: 'high' });
  assert.equal(r.body.ok, 1);
  r = await api('nv', 'POST', '/tasks/bulk', { ids: [t2], action: 'priority', value: 'low' });
  assert.equal(r.body.ok, 0); assert.equal(r.body.skipped.length, 1);
  // xuất / nhập Excel
  const x = await api('tp', 'GET', `/tasks/export?project_id=${pid}`);
  assert.equal(x.status, 200); assert.ok(x.body.length > 1000);
  const XLSX = require('xlsx');
  const ws = XLSX.utils.aoa_to_sheet([['Tên công việc', 'Người thực hiện', 'Hạn', 'Ưu tiên', 'Nhóm'], ['WB: Nhập 1', 'nv.cntt1', '30/12/2026', 'Cao', 'Hoàn thiện'], ['WB: Nhập 2', 'không ai', '30/12/2026', '', '']]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S');
  const data = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
  r = await api('tp', 'POST', '/tasks/import', { project_id: pid, data, mode: 'preview' });
  assert.equal(r.body.total, 2); assert.equal(r.body.ok, 1);
  r = await api('tp', 'POST', '/tasks/import', { project_id: pid, data, mode: 'commit' });
  assert.equal(r.body.created, 1); assert.equal(r.body.errors.length, 1);
  const imp = (await pool.query(`SELECT t.priority, t.due_date::text, g.name FROM tasks t LEFT JOIN task_groups g ON g.id = t.group_id WHERE t.title='WB: Nhập 1'`)).rows[0];
  assert.deepEqual(imp, { priority: 'high', due_date: '2026-12-30', name: 'Hoàn thiện' });
});

test('Quy trình: tạo, chạy qua các bước, trả lại, trường bắt buộc, quyền, báo cáo', async () => {
  let r = await api('nv', 'POST', '/workflows', { name: 'WB: không quyền', stages: [{ name: 'B1' }] });
  assert.equal(r.status, 403);
  r = await api('tp', 'POST', '/workflows', { name: 'WB: Nhập kho', group_name: 'Sản xuất',
    fields: [{ key: 'ncc', label: 'Nhà cung cấp', type: 'text', required: true }, { key: 'so_tien', label: 'Số tiền', type: 'money' }],
    stages: [{ name: 'Đề nghị', assignee_ids: [], assign_mode: 'creator' },
      { name: 'Thủ kho kiểm', assignee_ids: [me.nv2.id], duration_hours: 24, fields: [{ key: 'so_luong', label: 'SL thực nhập', type: 'number', required: true }] },
      { name: 'Kế toán', assignee_ids: [me.nv.id], require_note: true }] });
  assert.equal(r.status, 201, JSON.stringify(r.body)); const wid = r.body.id;
  const proc = (await api('nv', 'GET', `/workflows/${wid}`)).body;
  assert.equal(proc.stages.length, 3); assert.equal(proc.permissions.manage, false); assert.equal(proc.permissions.create, true);
  r = await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: Nhập xi măng', data: {} });
  assert.equal(r.status, 400); assert.match(r.body.error, /Nhà cung cấp/);
  const cr = await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: Nhập xi măng', data: { ncc: 'Hoàng Long', so_tien: '12.000.000' } }); const jid = cr.body.id;
  let j = (await api('nv', 'GET', `/workflows/jobs/${jid}`)).body;
  assert.equal(j.stage.name, 'Đề nghị'); assert.equal(j.assignee_id, me.nv.id); assert.equal(j.data.so_tien, 12000000);
  assert.equal((await api('x', 'GET', `/workflows/jobs/${jid}`)).status, 403, 'người ngoài không xem');
  r = await api('nv', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next' });
  j = (await api('nv2', 'GET', `/workflows/jobs/${jid}`)).body;
  assert.equal(j.stage.name, 'Thủ kho kiểm'); assert.equal(j.assignee_id, me.nv2.id); assert.ok(j.stage_due_at);
  r = await api('nv2', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next' });
  assert.equal(r.status, 400); assert.match(r.body.error, /SL thực nhập/);
  r = await api('nv2', 'POST', `/workflows/jobs/${jid}/act`, { action: 'back' });
  assert.equal(r.status, 400, 'trả lại phải có lý do');
  r = await api('nv2', 'POST', `/workflows/jobs/${jid}/act`, { action: 'back', note: 'Thiếu hóa đơn' });
  j = (await api('nv', 'GET', `/workflows/jobs/${jid}`)).body;
  assert.equal(j.stage.name, 'Đề nghị'); assert.equal(j.assignee_id, me.nv.id);
  await api('nv', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next' });
  r = await api('nv2', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next', data: { so_luong: 50 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await api('nv', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next' });
  assert.equal(r.status, 400, 'bước kế toán bắt buộc ghi chú');
  r = await api('nv', 'POST', `/workflows/jobs/${jid}/act`, { action: 'next', note: 'Đã hạch toán' });
  j = (await api('nv', 'GET', `/workflows/jobs/${jid}`)).body;
  assert.equal(j.status, 'done'); assert.equal(j.data.so_luong, 50);
  assert.ok(j.events.filter((e) => e.action === 'back').length === 1);
  const mine = (await api('nv2', 'GET', '/workflows/jobs?box=involved')).body;
  assert.ok(mine.some((x) => x.id === jid));
  const rep = (await api('tp', 'GET', `/workflows/${wid}/report`)).body;
  assert.equal(rep.by_status.done, 1); assert.equal(rep.by_stage.length, 3);
  assert.equal((await api('nv', 'GET', `/workflows/${wid}/report`)).status, 403);
  // sửa quy trình: bỏ bước đang trống được
  r = await api('tp', 'PUT', `/workflows/${wid}`, { ...proc, fields: proc.fields, stages: proc.stages.slice(0, 2).map((s) => ({ ...s, fields: s.fields })) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await api('tp', 'GET', `/workflows/${wid}`)).body.stages.length, 2);
});

test('Quy trình: xem tất cả nhiệm vụ của 1 quy trình (không lọc hộp)', async () => {
  const w = (await pool.query(`SELECT id FROM wf_processes WHERE name='WB: Nhập kho'`)).rows[0];
  const r = await api('tp', 'GET', `/workflows/jobs?process_id=${w.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.length >= 1);
});

test('Quy trình rẽ nhánh (lựa chọn + điều kiện) và trường tệp', async () => {
  const r = await api('tp', 'POST', '/workflows', { name: 'WB: Tạm ứng nhánh',
    fields: [{ key: 'so_tien', label: 'Số tiền', type: 'money', required: true }, { key: 'ho_so', label: 'Hồ sơ', type: 'file', required: true }],
    stages: [
      { name: 'Đề nghị', assign_mode: 'creator', routes: [{ field: 'so_tien', op: '>', value: 50000000, to: 's:2' }] },
      { name: 'Trưởng BP duyệt', assignee_ids: [me.tp.id], routes: [{ label: 'Duyệt', to: 's:3' }, { label: 'Từ chối', to: 'fail' }] },
      { name: 'BLĐ duyệt', assignee_ids: [me.tp.id] },
      { name: 'Chi tiền', assignee_ids: [me.nv2.id], fields: [{ key: 'phieu_chi', label: 'Phiếu chi', type: 'file', required: true }] },
    ] });
  assert.equal(r.status, 201, JSON.stringify(r.body)); const wid = r.body.id;
  const proc = (await api('tp', 'GET', `/workflows/${wid}`)).body;
  assert.equal(proc.stages[0].routes[0].to, proc.stages[2].id, 'đổi s:2 → id bước');
  const file = (n) => ({ name: n, content: Buffer.from('pdf').toString('base64') });
  let x = await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: TU nhỏ', data: { so_tien: 2000000 } });
  assert.equal(x.status, 400, 'thiếu hồ sơ'); assert.match(x.body.error, /Hồ sơ/);
  const small = (await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: TU nhỏ', data: { so_tien: 2000000 }, files: { ho_so: [file('a.pdf')] } })).body.id;
  const big = (await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: TU lớn', data: { so_tien: 90000000 }, files: { ho_so: [file('b.pdf')] } })).body.id;
  let j = (await api('nv', 'GET', `/workflows/jobs/${small}`)).body;
  assert.equal(j.files.length, 1); assert.equal(j.data.ho_so.length, 1);
  assert.equal((await api('nv', 'GET', `/workflows/files/${j.files[0].id}`)).status, 200);
  assert.equal((await api('x', 'GET', `/workflows/files/${j.files[0].id}`)).status, 403);
  // nhỏ: tuần tự sang Trưởng BP; lớn: nhảy thẳng BLĐ
  await api('nv', 'POST', `/workflows/jobs/${small}/act`, { action: 'next' });
  await api('nv', 'POST', `/workflows/jobs/${big}/act`, { action: 'next' });
  assert.equal((await api('tp', 'GET', `/workflows/jobs/${small}`)).body.stage.name, 'Trưởng BP duyệt');
  assert.equal((await api('tp', 'GET', `/workflows/jobs/${big}`)).body.stage.name, 'BLĐ duyệt');
  // bước có lựa chọn: bắt buộc chọn hướng
  x = await api('tp', 'POST', `/workflows/jobs/${small}/act`, { action: 'next' });
  assert.equal(x.status, 400); assert.match(x.body.error, /Duyệt \/ Từ chối/);
  x = await api('tp', 'POST', `/workflows/jobs/${small}/act`, { action: 'next', route: 0 });
  j = (await api('tp', 'GET', `/workflows/jobs/${small}`)).body;
  assert.equal(j.stage.name, 'Chi tiền'); assert.equal(j.assignee_id, me.nv2.id);
  x = await api('nv2', 'POST', `/workflows/jobs/${small}/act`, { action: 'next' });
  assert.equal(x.status, 400, 'thiếu phiếu chi');
  x = await api('nv2', 'POST', `/workflows/jobs/${small}/act`, { action: 'next', files: { phieu_chi: [file('pc.pdf')] } });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal((await api('nv2', 'GET', `/workflows/jobs/${small}`)).body.status, 'done');
  // từ chối → thất bại
  const rej = (await api('nv', 'POST', `/workflows/${wid}/jobs`, { title: 'WB: TU bị từ chối', data: { so_tien: 1000 }, files: { ho_so: [file('c.pdf')] } })).body.id;
  await api('nv', 'POST', `/workflows/jobs/${rej}/act`, { action: 'next' });
  await api('tp', 'POST', `/workflows/jobs/${rej}/act`, { action: 'next', route: 1, note: 'Không hợp lệ' });
  assert.equal((await api('nv', 'GET', `/workflows/jobs/${rej}`)).body.status, 'failed');
});
