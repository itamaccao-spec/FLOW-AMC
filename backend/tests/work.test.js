/**
 * Kiểm thử nâng cấp công việc kiểu 1Office: check-list, việc con, theo dõi, thảo luận, đính kèm,
 * chuyển giao, nhân bản, Kanban, dự án, mẫu báo cáo tùy chỉnh, workload, nhắc việc.
 */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');
const { today, addDays } = require('../src/lib/period');

let server; let base;
const tokens = {}; const me = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer() };
}

test.before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM tasks WHERE title LIKE 'W2:%'`);
  await pool.query(`DELETE FROM projects WHERE code LIKE 'W2-%'`);
  await pool.query(`DELETE FROM reports WHERE form_id IN (SELECT id FROM report_forms WHERE name LIKE 'W2:%')`);
  await pool.query(`DELETE FROM report_forms WHERE name LIKE 'W2:%'`);
  await pool.query(`DELETE FROM notifications WHERE title LIKE '%W2:%' OR title LIKE '%việc mai đến hạn%' OR title LIKE '%việc quá hạn%'`);
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['nv2', 'nv.cntt2', '123456'],
    ['nvx', 'nv.vh1', '123456'], ['tp', 'tp.cntt', '123456'], ['gd', 'gd.vptd', '123456']]) {
    const r = await api(null, 'POST', '/auth/login', { username: u, password: p });
    assert.equal(r.status, 200, `đăng nhập ${u}`);
    tokens[k] = r.body.token;
    me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
});
test.after(async () => { server.close(); await pool.end(); });

test('check-list tự tính tiến độ, việc con tính theo trọng số, lan lên việc cha', async () => {
  const r = await api('tp', 'POST', '/tasks', { title: 'W2: Triển khai phần mềm', assignee_id: me.nv.id, due_date: addDays(today(), 10),
    checklist: ['Khảo sát', 'Cài đặt', 'Đào tạo', 'Bàn giao'], follower_ids: [me.nv2.id] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id;
  let t = (await api('nv', 'GET', `/tasks/${id}`)).body;
  assert.equal(t.progress_mode, 'checklist');
  assert.equal(t.checklist.length, 4);
  assert.equal(t.followers.length, 1);
  // người theo dõi xem được, người phòng khác không
  assert.equal((await api('nv2', 'GET', `/tasks/${id}`)).status, 200);
  assert.equal((await api('nvx', 'GET', `/tasks/${id}`)).status, 403);
  // nhập tiến độ tay bị chặn
  assert.equal((await api('nv', 'POST', `/tasks/${id}/progress`, { progress: 30 })).status, 400);
  // tích 2/4 mục -> 50%
  for (const c of t.checklist.slice(0, 2)) assert.equal((await api('nv', 'PUT', `/tasks/checklist/${c.id}`, { done: true })).status, 200);
  t = (await api('nv', 'GET', `/tasks/${id}`)).body;
  assert.equal(t.progress, 50);
  assert.equal(t.status, 'in_progress');

  // Việc con theo trọng số
  const p = await api('tp', 'POST', '/tasks', { title: 'W2: Dự án con', assignee_id: me.nv.id, progress_mode: 'subtasks', due_date: addDays(today(), 10) });
  const s1 = await api('tp', 'POST', '/tasks', { title: 'W2: con 1', assignee_id: me.nv.id, parent_id: p.body.id, weight: 3 });
  const s2 = await api('tp', 'POST', '/tasks', { title: 'W2: con 2', assignee_id: me.nv2.id, parent_id: p.body.id, weight: 1 });
  assert.equal(s1.status, 201); assert.equal(s2.status, 201);
  // hạn việc con không vượt việc cha
  const bad = await api('tp', 'POST', '/tasks', { title: 'W2: con lố', assignee_id: me.nv.id, parent_id: p.body.id, due_date: addDays(today(), 30) });
  assert.equal(bad.status, 400);
  await api('nv2', 'POST', `/tasks/${s2.body.id}/progress`, { progress: 100 }); // -> review
  await api('tp', 'POST', `/tasks/${s2.body.id}/action`, { action: 'approve' });
  await api('nv', 'POST', `/tasks/${s1.body.id}/progress`, { progress: 50 });
  const parent = (await api('tp', 'GET', `/tasks/${p.body.id}`)).body;
  assert.equal(parent.subtasks.length, 2);
  assert.equal(parent.progress, Math.round((3 * 50 + 1 * 100) / 4)); // 63
});

test('thảo luận, đính kèm, chuyển giao, nhân bản, Kanban', async () => {
  const r = await api('tp', 'POST', '/tasks', { title: 'W2: Báo giá thiết bị', assignee_id: me.nv.id, checklist: ['Lấy 3 báo giá'] });
  const id = r.body.id;
  assert.equal((await api('nv', 'POST', `/tasks/${id}/comments`, { content: 'Em đã gửi yêu cầu báo giá' })).status, 201);
  const att = await api('nv', 'POST', `/tasks/${id}/attachments`, { files: [{ name: 'bao-gia.txt', content: Buffer.from('xin chao').toString('base64') }] });
  assert.equal(att.body.count, 1);
  let t = (await api('tp', 'GET', `/tasks/${id}`)).body;
  assert.equal(t.comments.length, 1);
  assert.equal(t.attachments.length, 1);
  const file = await api('tp', 'GET', `/tasks/attachments/${t.attachments[0].id}`);
  assert.equal(Buffer.from(file.body).toString(), 'xin chao');
  // thông báo thảo luận tới người giao việc
  const n = await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '%thảo luận%Báo giá thiết bị%'`, [me.tp.id]);
  assert.ok(n.rowCount >= 1);

  // Kanban: NV kéo sang đang làm được, kéo sang Hoàn thành thì không
  assert.equal((await api('nv', 'PUT', `/tasks/${id}/status`, { status: 'in_progress' })).status, 200);
  assert.equal((await api('nv', 'PUT', `/tasks/${id}/status`, { status: 'done' })).status, 403);

  // chuyển giao: NV không được, TP được; người cũ thành người theo dõi
  assert.equal((await api('nv', 'POST', `/tasks/${id}/transfer`, { assignee_id: me.nv2.id })).status, 403);
  assert.equal((await api('tp', 'POST', `/tasks/${id}/transfer`, { assignee_id: me.nv2.id, note: 'NV1 nghỉ phép' })).status, 200);
  t = (await api('nv', 'GET', `/tasks/${id}`)).body;
  assert.equal(t.assignee_id, me.nv2.id);
  assert.ok(t.followers.some((f) => f.user_id === me.nv.id || f.id === me.nv.id));

  // nhân bản kèm check-list
  const d = await api('tp', 'POST', `/tasks/${id}/duplicate`);
  assert.equal(d.status, 201);
  const copy = (await api('tp', 'GET', `/tasks/${d.body.id}`)).body;
  assert.match(copy.title, /bản sao/);
  assert.equal(copy.checklist.length, 1);
  assert.equal(copy.checklist[0].done, false);

  // danh sách: lọc theo dõi
  const fl = (await api('nv', 'GET', '/tasks?following=1')).body;
  const list = fl.items || fl;
  assert.ok(list.some((x) => x.id === id));
});

test('dự án: giai đoạn, thành viên, tiến độ, phạm vi xem', async () => {
  const r = await api('tp', 'POST', '/projects', {
    code: 'W2-' + Date.now(), name: 'W2: Chuyển đổi số 2027', start_date: today(), end_date: addDays(today(), 90),
    members: [{ user_id: me.nv.id }, { user_id: me.nv2.id }], phases: [{ name: 'Khảo sát' }, { name: 'Triển khai' }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pid = r.body.id;
  let p = (await api('tp', 'GET', `/projects/${pid}`)).body;
  assert.equal(p.phases.length, 2);
  assert.ok(p.members.length >= 3);
  assert.equal((await api('nvx', 'GET', `/projects/${pid}`)).status, 403);
  // NV không tạo được dự án
  assert.equal((await api('nv', 'POST', '/projects', { name: 'W2: x' })).status, 403);
  const t1 = await api('tp', 'POST', '/tasks', { title: 'W2: Khảo sát hiện trạng', assignee_id: me.nv.id, project_id: pid, phase_id: p.phases[0].id });
  await api('tp', 'POST', '/tasks', { title: 'W2: Lắp đặt', assignee_id: me.nv2.id, project_id: pid, phase_id: p.phases[1].id });
  await api('nv', 'POST', `/tasks/${t1.body.id}/progress`, { progress: 100 });
  await api('tp', 'POST', `/tasks/${t1.body.id}/action`, { action: 'approve' });
  p = (await api('nv', 'GET', `/projects/${pid}`)).body;
  assert.equal(p.task_count, 2);
  assert.equal(p.done_count, 1);
  assert.equal(p.progress, 50);
  const list = (await api('nv', 'GET', '/projects')).body;
  assert.ok(list.some((x) => x.id === pid));
  const tasks = (await api('nv', 'GET', `/tasks?project_id=${pid}`)).body;
  assert.equal((tasks.items || tasks).length, 2);
});

test('mẫu báo cáo tùy chỉnh: bắt buộc, kiểu số, tổng hợp & Excel', async () => {
  const f = await api('tp', 'POST', '/report-forms', {
    name: 'W2: Báo cáo kinh doanh ngày', types: ['daily'],
    fields: [
      { label: 'Số khách hàng gặp', type: 'integer', required: true },
      { label: 'Doanh số (triệu)', type: 'number' },
      { label: 'Kênh', type: 'select', options: ['Trực tiếp', 'Online'], required: true },
      { label: 'Sản phẩm quan tâm', type: 'multiselect', options: ['Máy lọc', 'Quan trắc', 'Xử lý nước'] },
      { label: 'Ghi chú', type: 'textarea', summary: false },
    ],
  });
  assert.equal(f.status, 201, JSON.stringify(f.body));
  // NV không tạo được; TP phòng khác không sửa được
  assert.equal((await api('nv', 'POST', '/report-forms', { name: 'W2: x', types: ['daily'], fields: [{ label: 'a', type: 'text' }] })).status, 403);
  const form = (await api('nv', 'GET', '/report-forms/for-me?type=daily')).body;
  assert.equal(form.id, f.body.id);
  const keys = form.fields.map((x) => x.key);
  assert.deepEqual(keys, ['so_khach_hang_gap', 'doanh_so_trieu', 'kenh', 'san_pham_quan_tam', 'ghi_chu']);

  await pool.query(`DELETE FROM reports WHERE user_id IN ($1,$2) AND type='daily' AND period_start=$3`, [me.nv.id, me.nv2.id, today()]);
  // thiếu trường bắt buộc khi nộp
  let r = await api('nv', 'POST', '/reports', { type: 'daily', form_id: form.id, custom: { doanh_so_trieu: 5 }, submit: true });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Số khách hàng gặp/);
  r = await api('nv', 'POST', '/reports', { type: 'daily', form_id: form.id, custom: { so_khach_hang_gap: '2.5', kenh: 'Online' }, submit: true });
  assert.equal(r.status, 400); // số nguyên
  r = await api('nv', 'POST', '/reports', { type: 'daily', form_id: form.id, submit: true,
    custom: { so_khach_hang_gap: 4, doanh_so_trieu: '12,5', kenh: 'Online', san_pham_quan_tam: ['Máy lọc', 'Quan trắc'] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const r2 = await api('nv2', 'POST', '/reports', { type: 'daily', form_id: form.id, submit: true, custom: { so_khach_hang_gap: 6, doanh_so_trieu: 7.5, kenh: 'Trực tiếp' } });
  assert.equal(r2.status, 201);
  const detail = (await api('tp', 'GET', `/reports/${r.body.id}`)).body;
  assert.equal(detail.custom.doanh_so_trieu, 12.5);
  assert.equal(detail.form.fields.length, 5);

  const s = (await api('tp', 'GET', `/report-forms/${form.id}/summary?from=${today()}&to=${today()}`)).body;
  assert.equal(s.rows.length, 2);
  assert.equal(s.fields.length, 4); // ghi chú không đưa lên tổng hợp
  const st = Object.fromEntries(s.stats.map((x) => [x.key, x]));
  assert.equal(st.so_khach_hang_gap.sum, 10);
  assert.equal(st.doanh_so_trieu.avg, 10);
  assert.equal(st.kenh.counts.Online, 1);
  assert.equal((await api('nv', 'GET', `/report-forms/${form.id}/summary`)).status, 403);
  const x = await api('tp', 'GET', `/report-forms/${form.id}/export`);
  assert.equal(x.status, 200);
  assert.ok(x.body.byteLength > 4000);
  // xóa mẫu đã dùng -> chỉ ngừng sử dụng
  const del = await api('tp', 'DELETE', `/report-forms/${form.id}`);
  assert.equal(del.body.deactivated, true);
  await pool.query(`DELETE FROM reports WHERE form_id=$1`, [form.id]);
});

test('workload: đếm việc & cảnh báo quá tải; nhắc việc không gửi trùng', async () => {
  await pool.query(`UPDATE settings SET value='2' WHERE key='workload_max_tasks'`);
  require('../src/lib/util').clearSettingsCache();
  const due = addDays(today(), 1);
  const late = await api('tp', 'POST', '/tasks', { title: 'W2: việc quá hạn', assignee_id: me.nv.id, start_date: addDays(today(), -5), due_date: addDays(today(), -5) }).catch(() => null);
  // tạo việc quá hạn trực tiếp (API không cho đặt hạn quá khứ thì chèn DB)
  if (!late || late.status !== 201) {
    await pool.query(`INSERT INTO tasks(title, assigner_id, assignee_id, company_id, department_id, due_date)
      SELECT 'W2: việc quá hạn', $1, id, company_id, department_id, $3 FROM users WHERE id=$2`, [me.tp.id, me.nv.id, addDays(today(), -5)]);
  }
  await api('tp', 'POST', '/tasks', { title: 'W2: việc mai đến hạn', assignee_id: me.nv.id, due_date: due });

  const w = (await api('tp', 'GET', '/workload')).body;
  const row = w.items.find((x) => x.id === me.nv.id);
  assert.ok(row.open >= 3);
  assert.ok(row.overdue >= 1);
  assert.equal(row.overloaded, true);
  assert.equal(row.daily.length, 14);
  assert.ok(w.items.every((x) => x.department_name === w.items[0].department_name), 'TP chỉ thấy phòng mình');
  const mine = (await api('nv', 'GET', '/workload')).body;
  assert.equal(mine.items.length, 1);

  await pool.query(`DELETE FROM reminder_log`);
  assert.equal((await api('nv', 'POST', '/workload/run-reminders', {})).status, 403);
  const a = (await api('admin', 'POST', '/workload/run-reminders', { time: '17:30' })).body;
  assert.ok(a.due_soon >= 1 && a.overdue >= 1);
  const b = (await api('admin', 'POST', '/workload/run-reminders', { time: '17:30' })).body;
  assert.equal(b.due_soon + b.overdue, 0, 'không gửi trùng trong ngày');
  const n = await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '⏰%việc mai đến hạn%'`, [me.nv.id]);
  assert.equal(n.rowCount, 1);
  await pool.query(`UPDATE settings SET value='10' WHERE key='workload_max_tasks'`);
});
