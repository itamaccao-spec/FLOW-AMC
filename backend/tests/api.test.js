/**
 * Kiểm thử luồng chính của API (chạy trên CSDL đã seed --demo)
 *   npm test
 * LƯU Ý: test ghi dữ liệu vào CSDL - chỉ chạy trên CSDL thử nghiệm.
 */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');

let server;
let base;
const tokens = {};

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
  // Dọn dữ liệu do lần chạy test trước tạo ra
  await pool.query(`DELETE FROM reports WHERE type IN ('weekly','monthly')`);
  await pool.query(`DELETE FROM department_reports WHERE period_start >= date_trunc('week', CURRENT_DATE)`);
  await pool.query(`DELETE FROM tasks WHERE title LIKE 'TEST:%'`);
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['nv2', 'nv.cntt2', '123456'],
    ['nvx', 'nv.vh1', '123456'], ['tp', 'tp.cntt', '123456'], ['tpx', 'tp.vh', '123456'], ['gd', 'gd.vptd', '123456'],
    ['gdx', 'gd.nmdr', '123456'], ['tgd', 'tgd', '123456']]) {
    const r = await api(null, 'POST', '/auth/login', { username: u, password: p });
    assert.equal(r.status, 200, `đăng nhập ${u}`);
    tokens[k] = r.body.token;
  }
});
test.after(async () => { server.close(); await pool.end(); });

test('đăng nhập sai mật khẩu bị từ chối', async () => {
  const r = await api(null, 'POST', '/auth/login', { username: 'admin', password: 'sai' });
  assert.equal(r.status, 401);
});

test('API yêu cầu đăng nhập', async () => {
  assert.equal((await api(null, 'GET', '/reports')).status, 401);
});

test('luồng báo cáo tuần: nháp -> nộp -> trả lại -> nộp lại -> duyệt', async () => {
  const sug = await api('nv', 'GET', '/reports/suggest?type=weekly');
  assert.equal(sug.status, 200);
  const taskId = sug.body.tasks[0]?.id;

  const c = await api('nv', 'POST', '/reports', {
    type: 'weekly', summary: 'Tuần làm việc tốt', items: [{ content: 'Việc A', result: 'Xong', progress: 70, hours: 8, task_id: taskId }],
  });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;

  // trùng kỳ
  const dup = await api('nv', 'POST', '/reports', { type: 'weekly', items: [] });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.id, id);

  // trưởng phòng không thấy bản nháp
  assert.equal((await api('tp', 'GET', `/reports/${id}`)).status, 403);

  const s = await api('nv', 'PUT', `/reports/${id}`, { summary: 'Tuần làm việc tốt', items: [{ content: 'Việc A', progress: 70, task_id: taskId }], submit: true });
  assert.equal(s.status, 200);

  // đồng nghiệp & phòng khác không được xem
  assert.equal((await api('nv2', 'GET', `/reports/${id}`)).status, 403);
  assert.equal((await api('tpx', 'GET', `/reports/${id}`)).status, 403);
  assert.equal((await api('gdx', 'GET', `/reports/${id}`)).status, 403);

  // không sửa được khi đã nộp
  assert.equal((await api('nv', 'PUT', `/reports/${id}`, { items: [] })).status, 400);

  // trưởng phòng phòng khác không duyệt được
  assert.equal((await api('tpx', 'POST', `/reports/${id}/review`, { action: 'approve' })).status, 403);

  const d = await api('tp', 'GET', `/reports/${id}`);
  assert.equal(d.body.permissions.review, true);

  // trả lại cần lý do
  assert.equal((await api('tp', 'POST', `/reports/${id}/review`, { action: 'reject' })).status, 400);
  assert.equal((await api('tp', 'POST', `/reports/${id}/review`, { action: 'reject', comment: 'Bổ sung số liệu' })).status, 200);

  assert.equal((await api('nv', 'PUT', `/reports/${id}`, { summary: 'Đã bổ sung', items: [{ content: 'Việc A', progress: 80 }], submit: true })).status, 200);
  assert.equal((await api('tp', 'POST', `/reports/${id}/review`, { action: 'approve', rating: 5, comment: 'Tốt' })).status, 200);

  const final = await api('nv', 'GET', `/reports/${id}`);
  assert.equal(final.body.status, 'approved');
  assert.equal(final.body.rating, 5);

  // bình luận
  assert.equal((await api('gd', 'POST', `/reports/${id}/comments`, { content: 'Ghi nhận' })).status, 201);

  // thông báo đến nhân viên
  const n = await api('nv', 'GET', '/notifications');
  assert.ok(n.body.items.some((x) => x.link === `/reports/${id}`));
});

test('đồng bộ tiến độ đầu việc khi nộp báo cáo', async () => {
  const sug = await api('nv2', 'GET', '/reports/suggest?type=monthly');
  const t = sug.body.tasks.find((x) => x.status !== 'review' && x.progress < 90);
  if (!t) return;
  const c = await api('nv2', 'POST', '/reports', { type: 'monthly', submit: true, items: [{ content: 'Làm việc', progress: 95, task_id: t.id }] });
  assert.equal(c.status, 201);
  const task = await api('nv2', 'GET', `/tasks/${t.id}`);
  assert.equal(task.body.progress, 95);
});

test('phạm vi danh sách báo cáo theo vai trò', async () => {
  const nv = await api('nv', 'GET', '/reports?limit=500');
  assert.ok(nv.body.items.every((r) => r.user_id === nv.body.items[0].user_id));
  const tp = await api('tp', 'GET', '/reports?limit=500');
  assert.ok(new Set(tp.body.items.map((r) => r.department_name)).size === 1);
  const gd = await api('gd', 'GET', '/reports?limit=500');
  assert.ok(new Set(gd.body.items.map((r) => r.company_name)).size === 1);
  const tgd = await api('tgd', 'GET', '/reports?limit=500');
  assert.ok(new Set(tgd.body.items.map((r) => r.company_name)).size === 2);
});

test('tình hình nộp báo cáo', async () => {
  assert.equal((await api('nv', 'GET', '/reports/submission-status')).status, 403);
  const r = await api('tp', 'GET', '/reports/submission-status?type=daily');
  assert.equal(r.status, 200);
  assert.equal(r.body.summary.total, 4);
});

test('luồng đầu việc: giao -> cập nhật -> nghiệm thu', async () => {
  const users = await api('tp', 'GET', '/users');
  const nvUser = users.body.find((u) => u.username === 'nv.cntt1');
  const other = (await api('admin', 'GET', '/users')).body.find((u) => u.username === 'nv.vh1');

  // giao ngoài phạm vi bị chặn
  assert.equal((await api('tp', 'POST', '/tasks', { title: 'TEST: x', assignee_id: other.id })).status, 403);
  // nhân viên giao cho người khác bị chặn
  assert.equal((await api('nv2', 'POST', '/tasks', { title: 'TEST: x', assignee_id: nvUser.id })).status, 403);

  const c = await api('tp', 'POST', '/tasks', { title: 'TEST: Viết tài liệu', assignee_id: nvUser.id, priority: 'high', due_date: '2099-01-01' });
  assert.equal(c.status, 201);
  const id = c.body.id;
  assert.equal((await api('nv2', 'GET', `/tasks/${id}`)).status, 403);
  assert.equal((await api('tp', 'POST', `/tasks/${id}/progress`, { progress: 50 })).status, 403);
  assert.equal((await api('nv', 'POST', `/tasks/${id}/progress`, { progress: 50, note: 'Đang viết' })).status, 200);
  const done = await api('nv', 'POST', `/tasks/${id}/progress`, { progress: 100 });
  assert.equal(done.body.status, 'review');
  assert.equal((await api('nv', 'POST', `/tasks/${id}/action`, { action: 'approve' })).status, 403);
  assert.equal((await api('tp', 'POST', `/tasks/${id}/action`, { action: 'approve' })).status, 200);
  const t = await api('nv', 'GET', `/tasks/${id}`);
  assert.equal(t.body.status, 'done');
  assert.ok(t.body.updates.length >= 4);

  // tự tạo việc cho mình -> 100% là xong luôn
  const own = await api('nv', 'POST', '/tasks', { title: 'TEST: tự làm', assignee_id: nvUser.id });
  assert.equal(own.status, 201);
  assert.equal((await api('nv', 'POST', `/tasks/${own.body.id}/progress`, { progress: 100 })).body.status, 'done');
});

test('báo cáo phòng ban: tổng hợp -> gửi -> Ban GĐ cho ý kiến', async () => {
  assert.equal((await api('nv', 'GET', '/dept-reports/compose?type=weekly')).status, 403);
  const comp = await api('tp', 'GET', '/dept-reports/compose?type=weekly');
  assert.equal(comp.status, 200);
  assert.ok(comp.body.draft.summary.includes('nhân sự đã nộp'));
  const c = await api('tp', 'POST', '/dept-reports', { type: 'weekly', ...comp.body.draft, submit: false });
  assert.equal(c.status, 201);
  const id = c.body.id;
  // Ban GĐ không thấy nháp
  assert.equal((await api('gd', 'GET', `/dept-reports/${id}`)).status, 403);
  assert.equal((await api('tp', 'PUT', `/dept-reports/${id}`, { ...comp.body.draft, submit: true })).status, 200);
  assert.equal((await api('gdx', 'POST', `/dept-reports/${id}/acknowledge`, { comment: 'x' })).status, 403);
  assert.equal((await api('gd', 'POST', `/dept-reports/${id}/acknowledge`, { comment: 'Đồng ý đề xuất' })).status, 200);
  const r = await api('tgd', 'GET', `/dept-reports/${id}`);
  assert.equal(r.body.status, 'acknowledged');
  const list = await api('tgd', 'GET', '/dept-reports');
  assert.ok(list.body.length >= 1);
});

test('dashboard theo vai trò', async () => {
  const nv = await api('nv', 'GET', '/dashboard');
  assert.equal(nv.status, 200);
  assert.ok(!nv.body.management);
  const tgd = await api('tgd', 'GET', '/dashboard');
  assert.equal(tgd.body.management.byDepartment.length, 6);
  assert.equal(tgd.body.management.trend.length, 14);
  const tp = await api('tp', 'GET', '/dashboard');
  assert.equal(tp.body.management.byDepartment.length, 1);
  // tương tác: khoảng thời gian, ngày chọn, lọc công ty / phòng ban, chi tiết ngày
  const t0 = tgd.body.management.trend.at(-1).date;
  const from = tgd.body.management.trend.at(-7).date;
  const r = await api('tgd', 'GET', `/dashboard?from=${from}&to=${t0}&day=${from}`);
  assert.equal(r.body.management.trend.length, 7);
  assert.equal(r.body.management.range.day, from);
  assert.ok('prev' in r.body.management.range && 'range_rate' in r.body.management.byDepartment[0]);
  const dep = r.body.management.byDepartment[0];
  const f = await api('tgd', 'GET', `/dashboard?department_id=${dep.id}`);
  assert.equal(f.body.management.byDepartment.length, 1);
  const dd = await api('tgd', 'GET', `/dashboard/day-detail?date=${t0}&department_id=${dep.id}`);
  assert.equal(dd.status, 200); assert.equal(dd.body.items.length, Number(dep.members));
  assert.equal((await api('nv', 'GET', '/dashboard/day-detail')).status, 403);
  // trưởng phòng lọc công ty khác vẫn chỉ thấy phạm vi của mình
  const tpo = await api('tp', 'GET', `/dashboard/day-detail?date=${t0}`);
  assert.ok(tpo.body.items.length <= tp.body.management.today.members);
});

test('xuất Excel', async () => {
  const r = await api('gd', 'GET', '/reports/export?type=daily');
  assert.equal(r.status, 200);
  assert.ok(r.body.byteLength > 5000);
});

test('quản trị: chỉ admin tạo người dùng', async () => {
  const depts = (await api('admin', 'GET', '/departments')).body;
  const body = { employee_code: 'TEST' + Date.now(), username: 'test' + Date.now(), full_name: 'Test', role: 'employee', department_id: depts[0].id, password: '123456' };
  assert.equal((await api('tp', 'POST', '/users', body)).status, 403);
  assert.equal((await api('admin', 'POST', '/users', { ...body, department_id: null })).status, 400);
  const r = await api('admin', 'POST', '/users', body);
  assert.equal(r.status, 201);
  await pool.query('DELETE FROM users WHERE id=$1', [r.body.id]);
});
