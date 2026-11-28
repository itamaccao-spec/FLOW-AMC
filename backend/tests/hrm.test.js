/** Kiểm thử HRM + phân quyền nhóm quyền + dán thông tin NCC */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const app = require('../src/index');
const { pool } = require('../src/db');
const { today, addDays } = require('../src/lib/period');

let server; let base;
const tokens = {}; const me = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer() };
}
async function login(k, u, p) {
  const r = await api(null, 'POST', '/auth/login', { username: u, password: p });
  assert.equal(r.status, 200, `đăng nhập ${u}`);
  tokens[k] = r.body.token;
  me[k] = (await api(k, 'GET', '/auth/me')).body;
}
// ngày làm việc gần nhất trong tương lai (T2–T6)
const nextWeekday = (n = 7) => { let d = addDays(today(), n); while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, 1); return d; };

test.before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM users WHERE employee_code LIKE 'HRT%'`);
  await pool.query(`DELETE FROM roles WHERE name LIKE 'HRT%'`);
  await pool.query(`DELETE FROM hr_catalogs WHERE code LIKE 'HRT%'`);
  await pool.query(`DELETE FROM hr_records WHERE title LIKE 'HRT%' OR data::text LIKE '%Cảm ơn anh hỗ trợ ca đêm%'`);
  await pool.query(`DELETE FROM leave_requests WHERE reason LIKE 'HRT%'`);
  await pool.query(`DELETE FROM attendance WHERE note LIKE 'HRT%' OR source IN ('excel','leave')`);
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['nv2', 'nv.cntt2', '123456'], ['tp', 'tp.cntt', '123456'], ['gd', 'gd.vptd', '123456'], ['nvx', 'nv.vh1', '123456']]) await login(k, u, p);
});
test.after(async () => { server.close(); await pool.end(); });

test('phân quyền mặc định: NV chỉ xem hồ sơ mình, TP xem phòng, không ai sửa nếu chưa có nhóm quyền', async () => {
  assert.equal(me.nv.perms.hrm_profile.view, 'own');
  assert.equal(me.tp.perms.hrm_profile.view, 'department');
  assert.ok(!me.tp.perms.hrm_profile.edit);
  assert.equal(me.admin.perms.account.create, 'group');
  const list = (await api('nv', 'GET', '/hrm/employees')).body;
  assert.deepEqual(list.map((x) => x.id), [me.nv.id]);
  const tpl = (await api('tp', 'GET', '/hrm/employees')).body;
  assert.ok(tpl.length >= 2 && tpl.every((x) => x.department_id === me.tp.department_id));
  assert.equal((await api('nv', 'GET', `/hrm/employees/${me.nv2.id}`)).status, 403);
  assert.equal((await api('tp', 'POST', '/hrm/employees', { employee_code: 'HRT0', full_name: 'x' })).status, 403);
  // NV tự sửa thông tin liên hệ được, không sửa được ngày vào làm
  const r = await api('nv', 'PUT', `/hrm/employees/${me.nv.id}`, { profile: { current_address: 'HRT địa chỉ mới', hire_date: '2001-01-01' } });
  assert.equal(r.status, 200);
  const e = (await api('nv', 'GET', `/hrm/employees/${me.nv.id}`)).body;
  assert.equal(e.current_address, 'HRT địa chỉ mới');
  assert.notEqual(e.hire_date, '2001-01-01');
  assert.equal(e.permissions.edit_full, false);
});

test('nhóm quyền tùy chỉnh: cán bộ nhân sự công ty tạo hồ sơ + tài khoản, hợp đồng, không vượt phạm vi', async () => {
  const role = await api('admin', 'POST', '/hrm/roles', { name: 'HRT Nhân sự VPTĐ', scope: 'company',
    permissions: { hrm_profile: ['view', 'create', 'edit', 'export'], hrm_contract: ['view', 'create', 'edit'], account: ['view', 'create', 'edit'], leave: ['view', 'approve', 'edit'], attendance: ['view', 'edit', 'import', 'export'], bogus: ['x'] },
    user_ids: [me.nv2.id] });
  assert.equal(role.status, 201);
  assert.equal((await api('tp', 'POST', '/hrm/roles', { name: 'HRT x', scope: 'group', permissions: {} })).status, 403);
  await login('nv2', 'nv.cntt2', '123456');
  assert.equal(me.nv2.perms.hrm_profile.create, 'company');
  assert.ok(!me.nv2.perms.payables.view);

  const depts = (await api('admin', 'GET', '/departments')).body;
  const myDept = depts.find((d) => d.company_id === me.nv2.company_id);
  const otherDept = depts.find((d) => d.company_id !== me.nv2.company_id);
  const body = { employee_code: 'HRT001', full_name: 'Nguyễn Văn Test', department_id: myDept.id, role: 'employee', username: 'hrt.test1', password: '123456',
    profile: { gender: 'male', birth_date: '1995-05-20', id_number: '001095012345', hire_date: '2020-03-01', employment_type: 'fulltime' } };
  // không cấp được vai trò cao hơn mình, không tạo ở công ty khác
  assert.equal((await api('nv2', 'POST', '/hrm/employees', { ...body, role: 'company_director' })).status, 403);
  assert.equal((await api('nv2', 'POST', '/hrm/employees', { ...body, department_id: otherDept.id })).status, 403);
  const c = await api('nv2', 'POST', '/hrm/employees', body);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;
  // tài khoản đăng nhập được
  await login('new', 'hrt.test1', '123456');
  assert.equal(me.new.full_name, 'Nguyễn Văn Test');
  // nhân sự công ty khác không xem được
  assert.equal((await api('nvx', 'GET', `/hrm/employees/${id}`)).status, 403);

  // hợp đồng: tạo mới -> hợp đồng cũ tự hết hiệu lực
  const k1 = await api('nv2', 'POST', `/hrm/employees/${id}/contracts`, { contract_type: 'probation', start_date: '2020-03-01', end_date: '2020-04-30', base_salary: 8000000 });
  assert.equal(k1.status, 201);
  const k2 = await api('nv2', 'POST', `/hrm/employees/${id}/contracts`, { contract_type: 'definite', contract_no: 'HĐ-01', start_date: '2020-05-01', end_date: addDays(today(), 20), base_salary: 12000000,
    file: { name: 'hd.pdf', content: Buffer.from('%PDF-1.4 test').toString('base64') } });
  assert.equal(k2.status, 201);
  const e = (await api('nv2', 'GET', `/hrm/employees/${id}`)).body;
  assert.equal(e.contracts.length, 2);
  assert.equal(e.contracts.find((x) => x.id === k1.body.id).status, 'expired');
  assert.equal(e.permissions.contract_edit, true);
  // nhân viên xem được hợp đồng của chính mình, đồng nghiệp thì không xem được hồ sơ
  assert.equal((await api('new', 'GET', `/hrm/employees/${id}`)).body.contracts.length, 2);
  assert.equal((await api('nv', 'GET', `/hrm/employees/${id}`)).status, 403);
  const f = await api('nv2', 'GET', `/hrm/contracts/${k2.body.id}/file`);
  assert.equal(Buffer.from(f.body).toString(), '%PDF-1.4 test');
  // dashboard: hợp đồng sắp hết hạn
  const dash = (await api('nv2', 'GET', '/hrm/dashboard')).body;
  assert.ok(dash.contracts_expiring.some((x) => x.id === id));
  assert.ok(dash.totals.active >= 1);
  // khóa tài khoản
  const acc = await api('nv2', 'PUT', `/hrm/employees/${id}/account`, { username: 'hrt.test1', is_active: false, role: 'employee' });
  assert.equal(acc.status, 200);
  assert.notEqual((await api(null, 'POST', '/auth/login', { username: 'hrt.test1', password: '123456' })).status, 200);
  // xuất Excel
  const x = await api('nv2', 'GET', '/hrm/employees/export');
  assert.equal(x.status, 200);
  // xóa nhân sự chưa có dữ liệu: cần quyền delete
  assert.equal((await api('nv2', 'DELETE', `/hrm/employees/${id}`)).status, 403);
  assert.equal((await api('admin', 'DELETE', `/hrm/employees/${id}`)).status, 200);
});

test('nghỉ phép: tính ngày, quỹ phép, duyệt -> ghi chấm công, không tự duyệt', async () => {
  const d1 = nextWeekday(7);
  const d2 = addDays(d1, 0);
  const r = await api('nv', 'POST', '/hrm/leave', { leave_type: 'annual', from_date: d1, to_date: d2, half: 'morning', reason: 'HRT việc riêng' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.days, 0.5);
  // trùng thời gian
  assert.equal((await api('nv', 'POST', '/hrm/leave', { leave_type: 'sick', from_date: d1, to_date: d1, reason: 'HRT trùng' })).status, 409);
  // thông báo cho trưởng phòng
  const n = await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '%xin nghỉ phép năm%'`, [me.tp.id]);
  assert.ok(n.rowCount >= 1);
  const list = (await api('tp', 'GET', '/hrm/leave?status=pending')).body;
  const item = list.items.find((x) => x.id === r.body.id);
  assert.equal(item.can_approve, true);
  assert.equal((await api('nv', 'POST', `/hrm/leave/${r.body.id}/approve`)).status, 403);
  assert.equal((await api('nvx', 'POST', `/hrm/leave/${r.body.id}/approve`)).status, 403);
  assert.equal((await api('tp', 'POST', `/hrm/leave/${r.body.id}/approve`, { note: 'OK' })).status, 200);
  const att = await pool.query('SELECT code, work_value FROM attendance WHERE user_id=$1 AND work_date=$2', [me.nv.id, d1]);
  assert.equal(att.rows[0].code, 'half');
  assert.equal(Number(att.rows[0].work_value), 0.5);
  const bal = (await api('nv', 'GET', '/hrm/leave?mine=1')).body.balance;
  assert.ok(bal.used >= 0.5);
  // vượt quỹ phép
  assert.equal((await api('nv', 'POST', '/hrm/leave', { leave_type: 'annual', from_date: nextWeekday(40), to_date: addDays(nextWeekday(40), 60), reason: 'HRT dài' })).status, 400);
  // hủy đơn đã duyệt (chưa tới ngày) -> xóa chấm công
  assert.equal((await api('nv', 'POST', `/hrm/leave/${r.body.id}/cancel`)).status, 200);
  assert.equal((await pool.query('SELECT 1 FROM attendance WHERE user_id=$1 AND work_date=$2', [me.nv.id, d1])).rowCount, 0);
});

test('chấm công: nhập tay, đi muộn tự nhận, import Excel 2 dạng, bảng công & xuất Excel', async () => {
  const month = today().slice(0, 7);
  const d = `${month}-03`;
  // NV không chấm công được
  assert.equal((await api('nv', 'PUT', '/hrm/attendance', { cells: [{ user_id: me.nv.id, work_date: d, code: 'x' }] })).status, 403);
  // nv2 có nhóm quyền chấm công cấp công ty (từ test trước)
  const r = await api('nv2', 'PUT', '/hrm/attendance', { cells: [{ user_id: me.nv.id, work_date: d, code: 'x', check_in: '08:25', check_out: '17:30', note: 'HRT' },
    { user_id: me.nvx.id, work_date: d, code: 'x' }] });
  assert.equal(r.body.saved, 1, 'không chấm được người công ty khác');
  const a = (await pool.query('SELECT code, late_minutes FROM attendance WHERE user_id=$1 AND work_date=$2', [me.nv.id, d])).rows[0];
  assert.equal(a.code, 'late');
  assert.equal(a.late_minutes, 25);

  // Import dạng từng dòng
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('a');
  ws.addRow(['Mã NV', 'Ngày', 'Giờ vào', 'Giờ ra', 'Ghi chú']);
  ws.addRow([me.nv.employee_code, `05/${month.slice(5)}/${month.slice(0, 4)}`, '07:55', '17:35', 'HRT']);
  ws.addRow(['KHONGCO', `05/${month.slice(5)}/${month.slice(0, 4)}`, '08:00', '17:00', '']);
  const imp = await api('nv2', 'POST', '/hrm/attendance/import', { content: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') });
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  assert.equal(imp.body.saved, 1);
  assert.equal(imp.body.errors.length, 1);
  // Import bảng công tháng
  const wb2 = new ExcelJS.Workbook(); const ws2 = wb2.addWorksheet('b');
  ws2.addRow(['Mã nhân viên', 'Họ tên', '6', '7', '8']);
  ws2.addRow([me.nv2.employee_code, 'x', 'X', 'P', 'KL']);
  const imp2 = await api('nv2', 'POST', '/hrm/attendance/import', { month, content: Buffer.from(await wb2.xlsx.writeBuffer()).toString('base64') });
  assert.equal(imp2.body.saved, 3, JSON.stringify(imp2.body));

  const t = (await api('nv2', 'GET', `/hrm/attendance?month=${month}`)).body;
  const row = t.rows.find((x) => x.id === me.nv2.id);
  assert.equal(row.cells[`${month}-07`].code, 'leave');
  assert.equal(row.unpaid, 1);
  assert.ok(t.standard > 20);
  assert.ok(!t.rows.some((x) => x.id === me.nvx.id));
  const x = await api('nv2', 'GET', `/hrm/attendance/export?month=${month}`);
  assert.equal(x.status, 200);
  // NV xem bảng công của chính mình
  const mine = (await api('nv', 'GET', `/hrm/attendance?month=${month}`)).body;
  assert.deepEqual(mine.rows.map((x) => x.id), [me.nv.id]);
});

test('nhóm quyền công nợ: nhân viên kế toán vào được công nợ', async () => {
  assert.equal((await api('nv', 'GET', '/payables/suppliers')).status, 403);
  const roles = (await api('admin', 'GET', '/hrm/roles')).body.items;
  const kt = roles.find((r) => r.name === 'Kế toán công nợ');
  await api('admin', 'PUT', `/hrm/employees/${me.nv.id}/account`, { username: 'nv.cntt1', is_active: true, role: 'employee', role_ids: [kt.id] });
  assert.equal((await api('nv', 'GET', '/payables/suppliers')).status, 200);
  const p = await api('nv', 'POST', '/payables/suppliers/parse', { text: 'Tên công ty: CÔNG TY TNHH HRT\nMST: 0108765432\nSTK: 1903456789 tại Techcombank\nĐT: 0912 345 678' });
  assert.equal(p.status, 200);
  assert.equal(p.body.fields.tax_code, '0108765432');
  assert.equal(p.body.fields.bank_account, '1903456789');
  assert.equal(p.body.fields.phone, '0912345678');
  await api('admin', 'PUT', `/hrm/employees/${me.nv.id}/account`, { username: 'nv.cntt1', is_active: true, role: 'employee', role_ids: [] });
  await pool.query(`DELETE FROM user_roles WHERE user_id=$1`, [me.nv2.id]);
  await pool.query(`DELETE FROM attendance WHERE user_id IN ($1,$2)`, [me.nv.id, me.nv2.id]);
});

test('mã NCC tự lấy theo tên công ty', async () => {
  await pool.query(`DELETE FROM suppliers WHERE name ILIKE '%Việt Thái Dương%'`);
  const r = await api('admin', 'POST', '/payables/suppliers', { name: 'CTCP Việt Thái Dương', tax_code: '0109990001' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.code, 'Việt Thái Dương');
  const r2 = await api('admin', 'POST', '/payables/suppliers', { name: 'Công ty TNHH Việt Thái Dương', tax_code: '0109990002' });
  assert.equal(r2.body.code, 'Việt Thái Dương 2');
  await pool.query(`DELETE FROM suppliers WHERE id IN ($1,$2)`, [r.body.id, r2.body.id]);
});

test('ĐNTT gộp từ hóa đơn: tổng tiền nhiều HĐ, STK theo NCC đã lưu', async () => {
  const sp = (await api('admin', 'POST', '/payables/suppliers', { name: 'CTCP Gộp Hóa Đơn HRT', tax_code: '0109990009', bank_account: '111222333', bank_name: 'Vietcombank CN HN' })).body;
  const sp2 = (await api('admin', 'POST', '/payables/suppliers', { name: 'CTCP Khác HRT', tax_code: '0109990010' })).body;
  const companies = (await api('admin', 'GET', '/companies')).body;
  const mk = async (supplier, amount, no) => (await api('admin', 'POST', '/payables', { company_id: companies[0].id, supplier_id: supplier, description: `Vật tư ${no}`, amount, doc_no: no, invoice_date: today() })).body.id;
  const a = await mk(sp.id, 10000000, 'HD-A'); const b = await mk(sp.id, 5500000, 'HD-B'); const c = await mk(sp2.id, 2000000, 'HD-C');
  const g = (await api('admin', 'POST', '/payables/dntt-batch/groups', { ids: [a, b, c] })).body;
  assert.equal(g.groups.length, 2);
  assert.equal(g.groups.find((x) => x.supplier_id === sp.id).total, 15500000);
  assert.equal((await api('admin', 'POST', '/payables/dntt-batch/defaults', { ids: [a, c] })).status, 400, 'khác NCC');
  const d = (await api('admin', 'POST', '/payables/dntt-batch/defaults', { ids: [a, b] })).body;
  assert.equal(d.amount, 15500000);
  assert.equal(d.bank_account, '111222333');
  assert.match(d.basis, /HD-A, HD-B/);
  const r = await api('admin', 'POST', '/payables/dntt-batch', { ...d, ids: [a, b] });
  assert.equal(r.status, 200, Buffer.from(r.body).toString().slice(0, 200));
  const reqs = (await pool.query('SELECT payable_id, amount FROM payment_requests WHERE payable_id = ANY($1) ORDER BY payable_id', [[a, b]])).rows;
  assert.deepEqual(reqs.map((x) => Number(x.amount)), [10000000, 5500000]);
  // NCC chưa có STK -> báo lỗi
  const d2 = (await api('admin', 'POST', '/payables/dntt-batch/defaults', { ids: [c] })).body;
  assert.equal(d2.missing_bank, true);
  assert.equal((await api('admin', 'POST', '/payables/dntt-batch', { ...d2, ids: [c] })).status, 400);
  await pool.query('DELETE FROM payables WHERE id = ANY($1)', [[a, b, c]]);
  await pool.query('DELETE FROM suppliers WHERE id = ANY($1)', [[sp.id, sp2.id]]);
});

test('kho mẫu ĐNTT: nhận diện nhiều file, tự đoán công ty', async () => {
  const fs = require('fs');
  const buf = fs.readFileSync(__dirname + '/fixtures/mau-dntt-bentre.xlsx').toString('base64');
  const r = await api('admin', 'POST', '/payables/dntt-templates/batch-detect', { files: [
    { name: 'Mau DNTT Ben Tre.xlsx', content: buf }, { name: 'DNTT ICB.xlsx', content: buf }, { name: 'cu.xls', content: buf }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.length, 3);
  assert.ok(r.body[0].found > 5);
  assert.match(r.body[0].company_name || '', /BẾN TRE/i);
  assert.match(r.body[1].company_name || '', /INDOCHINA/i);
  assert.match(r.body[2].error, /xlsx/);
  assert.equal((await api('nv', 'POST', '/payables/dntt-templates/batch-detect', { files: [{ name: 'a.xlsx', content: buf }] })).status, 403);
});

test('ngày bắt đầu tính công nợ: bỏ qua hóa đơn cũ, xóa công nợ cũ', async () => {
  const fs = require('fs');
  await api('admin', 'PUT', '/payables/start-date', { start: '2026-11-15' });
  const xml = fs.readFileSync(__dirname + '/fixtures/hoadon-mau-2.xml').toString('base64');
  const r = await api('admin', 'POST', '/payables/import-xml', { files: [{ name: 'hd.xml', content: xml }] });
  assert.equal(r.body.created.length, 0);
  assert.match(r.body.skipped[0].message, /trước ngày bắt đầu/);
  // xóa công nợ cũ: dùng mốc năm 2000 để không đụng dữ liệu thật
  const sp = (await api('admin', 'POST', '/payables/suppliers', { name: 'CTCP Cũ HRT', tax_code: '0109990011' })).body;
  const companies = (await api('admin', 'GET', '/companies')).body;
  await api('admin', 'POST', '/payables', { company_id: companies[0].id, supplier_id: sp.id, description: 'Nợ cũ', amount: 1000000, invoice_date: '1999-12-01' });
  await api('admin', 'PUT', '/payables/start-date', { start: '2000-01-01' });
  const s = (await api('admin', 'GET', '/payables/start-date')).body;
  assert.equal(s.old_count, 1);
  assert.equal((await api('gd', 'POST', '/payables/purge-before', { before: '2000-01-01', confirm: 'XOA' })).status, 403);
  assert.equal((await api('admin', 'POST', '/payables/purge-before', { before: '2000-01-01' })).status, 400);
  assert.equal((await api('admin', 'POST', '/payables/purge-before', { before: '2000-01-01', confirm: 'XOA' })).body.deleted, 1);
  await api('admin', 'PUT', '/payables/start-date', { start: '2026-11-15' });
  await pool.query('DELETE FROM suppliers WHERE id=$1', [sp.id]);
});

test('nhật ký công nợ, cảnh báo hóa đơn/NCC mới, báo cáo theo công ty × thời gian', async () => {
  await api('admin', 'PUT', '/payables/start-date', { start: '2000-01-01' });
  await api('admin', 'POST', '/payables/alerts/seen');
  await api('gd', 'POST', '/payables/alerts/seen');
  const fs = require('fs');
  await pool.query(`DELETE FROM payables WHERE invoice_no IN ('48430','48431') OR source_ref = 'log.xml'`);
  const xml = fs.readFileSync(__dirname + '/fixtures/hoadon-mau-1.xml').toString('base64');
  const before = (await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n;
  const r = await api('admin', 'POST', '/payables/import-xml', { files: [{ name: 'log.xml', content: xml }] });
  assert.equal(r.body.created.length, 1, JSON.stringify(r.body));
  const al = (await api('admin', 'GET', '/payables/alerts')).body;
  assert.equal(al.invoices.length, 1);
  assert.ok(al.invoice_total > 0);
  assert.equal((await api('gd', 'GET', '/payables/alerts')).body.invoices.length, 0, 'công nợ riêng: người khác không thấy hóa đơn mới của admin');
  assert.ok((await pool.query('SELECT COUNT(*)::int AS n FROM notifications')).rows[0].n > before, 'có thông báo');
  await api('admin', 'POST', '/payables/alerts/seen');
  assert.equal((await api('admin', 'GET', '/payables/alerts')).body.invoices.length, 0);
  const pid = r.body.created[0].payable_id;
  await api('admin', 'POST', `/payables/${pid}/mark-paid`);
  const log = (await api('admin', 'GET', '/payables/log?limit=20')).body.items;
  assert.ok(log.some((x) => x.kind === 'import'));
  assert.ok(log.some((x) => x.kind === 'paid' && x.payable_id === pid));
  assert.ok(log.some((x) => x.kind === 'invoice_new' && x.payable_id === pid));
  for (const g of ['week', 'month', 'year']) {
    const rp = (await api('admin', 'GET', `/payables/report?group=${g}`)).body;
    assert.ok(rp.periods.length >= 1);
    const sum = rp.cells.reduce((a, x) => a + x.amount, 0);
    assert.equal(rp.grand.amount, sum);
    assert.equal(rp.companies.reduce((a, c) => a + c.total.amount, 0), sum);
  }
  const gd = (await api('gd', 'GET', '/payables/report?group=month')).body;
  assert.ok(gd.companies.length <= 1, 'GĐ công ty chỉ thấy công ty mình');
  await api('admin', 'POST', `/payables/${pid}/mark-unpaid`);
  await pool.query('DELETE FROM payables WHERE id=$1', [pid]);
  await api('admin', 'PUT', '/payables/start-date', { start: '2026-11-15' });
});

test('hợp đồng kiểu Base: phân loại, thành phần lương, nhiều file, chờ HĐ, tổng quan', async () => {
  const types = (await api('admin', 'GET', '/hrm/contract-types')).body;
  const hdld = types.items.find((t) => t.code === 'HĐLĐ');
  const hdtv = types.items.find((t) => t.code === 'HĐTV');
  assert.ok(hdld && hdtv && types.components.length >= 10);
  const deps = (await api('admin', 'GET', '/departments')).body;
  const c = await api('admin', 'POST', '/hrm/employees', { employee_code: 'HRT-K1', full_name: 'Bùi Tuấn Test', department_id: deps[0].id, role: 'employee', create_account: false,
    profile: { hire_date: '2026-08-19', office: 'Nhà máy Seraphin', work_schedule: 'Khối vận hành (Ca HC)', salary_policy: 'Lương Seraphin' } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;
  let pend = (await api('admin', 'GET', '/hrm/contracts/pending?q=Tuấn Test')).body;
  assert.ok(pend.some((x) => x.id === id), 'chưa có HĐ -> nằm ở Chờ hợp đồng');
  const tv = await api('admin', 'POST', `/hrm/employees/${id}/contracts`, { type_id: hdtv.id, start_date: '2026-08-19', end_date: '2026-10-19', salary_total: 6000000 });
  assert.equal(tv.status, 201);
  const pdf = Buffer.from('%PDF-1.4 hop dong').toString('base64');
  const ld = await api('admin', 'POST', `/hrm/employees/${id}/contracts`, { type_id: hdld.id, contract_no: 'AMC-283', start_date: '2026-11-01', sign_status: 'pending',
    salary_total: 8000000, base_salary: 5690000, office: 'Nhà máy Seraphin', work_schedule: 'Bộ phận kỹ thuật 3 ca 4 kíp', specialty: 'Sửa chữa',
    components: { insurance: 5690000, phone: 400000, kpi: 400000, colleague_fund: 50000, standard_days: 'Ca', bogus: 1 },
    files: [{ name: 'HĐLĐ.pdf', content: pdf }, { name: 'phu-luc.png', content: Buffer.from('png').toString('base64') }] });
  assert.equal(ld.status, 201, JSON.stringify(ld.body));
  const k = (await api('admin', 'GET', `/hrm/contracts/${ld.body.id}`)).body;
  assert.equal(k.type_code, 'HĐLĐ');
  assert.equal(k.files.length, 2);
  assert.equal(k.components.phone, 400000);
  assert.equal(k.components.standard_days, 'Ca');
  assert.equal(k.components.bogus, undefined);
  const f = await api('admin', 'GET', `/hrm/contract-files/${k.files[0].id}`);
  assert.equal(Buffer.from(f.body).toString(), '%PDF-1.4 hop dong');
  // HĐ cũ tự hết hạn, hồ sơ có ngày chính thức
  const e = (await api('admin', 'GET', `/hrm/employees/${id}`)).body;
  assert.equal(e.contracts.find((x) => x.id === tv.body.id).status, 'expired');
  assert.equal(e.official_date, '2026-11-01');
  pend = (await api('admin', 'GET', '/hrm/contracts/pending?q=Tuấn Test')).body;
  assert.ok(!pend.some((x) => x.id === id));
  // danh sách: lọc, phân trang
  const l = (await api('admin', 'GET', `/hrm/contracts?q=Tuấn Test&ipp=1&page=1`)).body;
  assert.equal(l.total, 2); assert.equal(l.items.length, 1);
  assert.equal((await api('admin', 'GET', `/hrm/contracts?q=Tuấn Test&sign_status=pending`)).body.total, 1);
  const emp = (await api('admin', 'GET', '/hrm/employees?q=Tuấn Test')).body[0];
  assert.equal(emp.contract_code, 'HĐLĐ'); assert.equal(emp.salary_total, 8000000); assert.equal(emp.office, 'Nhà máy Seraphin');
  assert.equal((await api('nv', 'GET', '/hrm/employees')).body.every((x) => x.salary_total === null || x.id === me.nv.id), true);
  await api('admin', 'POST', `/hrm/contracts/${ld.body.id}/sign`, { sign_status: 'signed' });
  const ov = (await api('admin', 'GET', '/hrm/contracts/overview')).body;
  assert.ok(ov.current >= 1 && ov.no_contract >= 0);
  assert.equal((await api('admin', 'GET', '/hrm/contracts/export')).status, 200);
  await pool.query('DELETE FROM users WHERE id=$1', [id]);
});

test('phân hệ HRM kiểu Base: sự nghiệp, thôi việc, đề xuất, ghi nhận, giấy tờ, gia đình, danh mục', async () => {
  const meta = (await api('nv', 'GET', '/hrm/x/meta')).body;
  assert.ok(meta.modules.career && meta.catalogs.position);
  // danh mục: NV không sửa được, admin được
  assert.equal((await api('nv', 'POST', '/hrm/catalog/position', { name: 'HRT vị trí' })).status, 403);
  const pos = await api('admin', 'POST', '/hrm/catalog/position', { name: 'HRT Kỹ sư vận hành', code: 'HRT-KS', data: { salary_min: 10000000, salary_max: 15000000 } });
  assert.equal(pos.status, 201);
  const deps = (await api('admin', 'GET', '/departments')).body;
  const e = (await api('admin', 'POST', '/hrm/employees', { employee_code: 'HRT-X1', full_name: 'Trần Test Module', department_id: deps[2].id, role: 'employee', username: 'hrt.x1', password: '123456' })).body;
  await login('x1', 'hrt.x1', '123456');
  // sự nghiệp: tạo chờ duyệt -> duyệt -> đổi chức danh & phòng
  const c = await api('admin', 'POST', '/hrm/x/career', { user_id: e.id, status: 'pending', kind: 'Thăng chức', record_date: today(), new_position: 'Tổ trưởng', new_department_id: deps[3].id, amount: 12000000 });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await api('x1', 'POST', `/hrm/x/career/${c.body.id}/status`, { status: 'approved' })).status, 403);
  assert.equal((await api('admin', 'POST', `/hrm/x/career/${c.body.id}/status`, { status: 'approved' })).status, 200);
  let emp = (await api('admin', 'GET', `/hrm/employees/${e.id}`)).body;
  assert.equal(emp.position, 'Tổ trưởng'); assert.equal(emp.department_id, deps[3].id);
  // đề xuất cập nhật thông tin do chính NV gửi -> duyệt -> áp dụng
  const ur = await api('x1', 'POST', '/hrm/x/update_request', { user_id: e.id, title: 'Đổi STK', data: { changes: { bank_account: '0011223344', bank_name: 'VCB' } } });
  assert.equal(ur.status, 201, JSON.stringify(ur.body));
  const lst = (await api('x1', 'GET', '/hrm/x/update_request?mine=1')).body;
  assert.equal(lst.items[0].status, 'pending');
  await api('admin', 'POST', `/hrm/x/update_request/${ur.body.id}/status`, { status: 'approved' });
  emp = (await api('admin', 'GET', `/hrm/employees/${e.id}`)).body;
  assert.equal(emp.bank_account, '0011223344');
  // NV không tạo được bản ghi sự nghiệp cho mình
  assert.equal((await api('x1', 'POST', '/hrm/x/career', { user_id: e.id, kind: 'Tăng lương', record_date: today() })).status, 403);
  // ghi nhận đồng nghiệp + bảng xếp hạng
  const cats = (await api('admin', 'GET', '/hrm/catalog/appreciation_type')).body;
  const ap = await api('x1', 'POST', '/hrm/x/appreciation', { user_id: me.nv.id, catalog_id: cats.find((x) => x.code === 'XS').id, record_date: today(), message: 'Cảm ơn anh hỗ trợ ca đêm' });
  assert.equal(ap.status, 201, JSON.stringify(ap.body));
  const lb = (await api('nv2', 'GET', '/hrm/x/leaderboard')).body;
  assert.ok(lb.items.some((x) => x.id === me.nv.id && x.points >= 3));
  // giấy tờ sắp hết hạn
  const dt = (await api('admin', 'GET', '/hrm/catalog/doc_type')).body.find((x) => x.code === 'GKSK');
  await api('admin', 'POST', '/hrm/x/document', { user_id: e.id, catalog_id: dt.id, title: 'GKSK 2026', record_date: today(), date_to: addDays(today(), 10),
    files: [{ name: 'gksk.pdf', content: Buffer.from('%PDF').toString('base64') }] });
  const ex = (await api('admin', 'GET', '/hrm/x/document?expiring=30')).body;
  assert.ok(ex.items.some((x) => x.user_id === e.id && x.file_count === 1));
  // gia đình: người phụ thuộc -> giảm trừ gia cảnh
  await api('admin', 'POST', '/hrm/x/family', { user_id: e.id, title: 'Trần Bé', relation: 'Con', dependent: true });
  emp = (await api('admin', 'GET', `/hrm/employees/${e.id}`)).body;
  assert.equal(emp.dependents, 1);
  // NV khác không xem được bản ghi của người này
  const other = (await api('nvx', 'GET', `/hrm/x/family?user_id=${e.id}`)).body;
  assert.equal(other.items.length, 0);
  // thôi việc -> nghỉ việc, khóa tài khoản
  const tr = (await api('admin', 'GET', '/hrm/catalog/termination_reason')).body[0];
  const t = await api('admin', 'POST', '/hrm/x/termination', { user_id: e.id, catalog_id: tr.id, date_to: today(), status: 'pending' });
  await api('admin', 'POST', `/hrm/x/termination/${t.body.id}/status`, { status: 'approved' });
  emp = (await api('admin', 'GET', `/hrm/employees/${e.id}`)).body;
  assert.equal(emp.work_status, 'resigned'); assert.equal(emp.is_active, false);
  // thông báo / văn bản công ty
  assert.equal((await api('nv', 'POST', '/hrm/x/announcement', { title: 'x' })).status, 403);
  const an = await api('admin', 'POST', '/hrm/x/announcement', { title: 'HRT Nội quy 2027', record_date: today(), content: 'Nội dung' });
  assert.equal(an.status, 201);
  assert.ok((await api('nv', 'GET', '/hrm/x/announcement')).body.items.some((x) => x.id === an.body.id));
  await pool.query('DELETE FROM hr_records WHERE id=$1', [an.body.id]);
  await pool.query('DELETE FROM hr_records WHERE id=$1', [ap.body.id]);
  await pool.query('DELETE FROM users WHERE id=$1', [e.id]);
  await pool.query('DELETE FROM hr_catalogs WHERE id=$1', [pos.body.id]);
});
