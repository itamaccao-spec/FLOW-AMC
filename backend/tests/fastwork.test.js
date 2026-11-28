/** Kiểm thử nhập / xuất nhân sự theo trường Fastwork */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base; let token;
async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const HEAD = ['Mã nhân viên', 'Tên nhân viên', 'Có bổ sung thông tin', 'Ngày bắt đầu làm việc', 'Ngày bắt đầu thử việc', 'Thời gian thử việc', 'Ngày kết thúc thử việc',
  'Giới tính', 'Ngày sinh', 'MST Cá nhân', 'Số điện thoại', 'Email cá nhân', 'Email công việc', 'Phòng ban', 'Ngày tạo', 'Ngày cập nhật', 'Vị trí công việc', 'Quê quán',
  'Dân tộc', 'Tôn giáo', 'Số CMND', 'Ngày cấp CMND', 'Nơi cấp CMND', 'Địa chỉ thường trú', 'Địa chỉ tạm trú', 'Ngân hàng', 'STK Ngân hàng', 'Trình độ đào tạo',
  'Chứng chỉ bồi dưỡng', 'Lý luận chính trị', 'Số sổ BHXH', 'Số thẻ BHYT', 'Hồ sơ', 'Loại hồ sơ nhân viên'];
async function fwFile(rows) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['DANH SÁCH NHÂN VIÊN']); ws.addRow(HEAD); rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Admin@123' }) });
  token = (await r.json()).token;
  await pool.query(`UPDATE settings SET value='{"hidden":[],"custom":[]}' WHERE key='hr_field_config'`);
  await pool.query(`DELETE FROM users WHERE (employee_code LIKE 'FWT%' OR employee_code IN ('040090000001','001095000222'))`);
  await pool.query(`DELETE FROM departments WHERE name = 'FW Dự án điện rác Thử nghiệm'`);
});
test.after(async () => {
  await pool.query(`DELETE FROM users WHERE (employee_code LIKE 'FWT%' OR employee_code IN ('040090000001','001095000222'))`);
  await pool.query(`DELETE FROM departments WHERE name = 'FW Dự án điện rác Thử nghiệm'`);
  await require('../src/lib/textExtract').terminateOcr();
  server.close(); await pool.end();
});

test('Xem trước, nhập, cập nhật và xuất lại đủ trường Fastwork', async () => {
  const dept = (await pool.query('SELECT id, name, company_id FROM departments ORDER BY id LIMIT 1')).rows[0];
  const data = await fwFile([
    ['FWT1', 'Nguyễn Văn Thử', 'Có', '01/03/2024', '01/01/2024', '2 tháng', '29/02/2024', 'Nam', '15/08/1990', '8123456789', '0912000111', 'thu@gmail.com', '', dept.name,
      '01/01/2024', '02/02/2025', 'Thợ điện', 'Nghệ An', 'Kinh', 'Không', '040090000001', '10/05/2021', 'Cục CS QLHC', 'Xã A, Nghệ An', 'Phường B, Hà Nội', 'Vietcombank', '0011001234567',
      'Đại học', 'An toàn điện', 'Sơ cấp', '4012345678', 'DN4012345678', 'Sơ yếu lý lịch', 'Chính thức'],
    ['FWT2', 'Trần Thị Mới', '', '', '', '', '', 'Nữ', '1995-02-03', '', '0988000222', '', '', 'FW Dự án điện rác Thử nghiệm', '', '', 'Kế toán', '', '', '', '001095000222', '', '', '', '', '', '', '', '', '', '', '', '', 'Nghỉ việc'],
    ['', 'Không mã'],
  ]);
  const pv = await api('POST', '/hrm/employees/import', { data, mode: 'preview' });
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.equal(pv.body.create, 1);
  assert.equal(pv.body.skip, 2, 'phòng ban mới mà chưa biết công ty -> bỏ qua');
  const pv2 = await api('POST', '/hrm/employees/import', { data, mode: 'preview', default_company_id: dept.company_id });
  assert.equal(pv2.body.new_departments.length, 1);
  assert.equal(pv.body.unknown_columns.length, 0, pv.body.unknown_columns.join());
  const ok = await api('POST', '/hrm/employees/import', { data, mode: 'commit', default_company_id: dept.company_id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.done, { created: 2, updated: 0, departments: 1, companies: 0, errors: [] });
  const u = (await pool.query(`SELECT u.*, p.* FROM users u JOIN employee_profiles p ON p.user_id = u.id WHERE employee_code='040090000001'`)).rows[0];
  assert.equal(u.old_employee_code, 'FWT1', 'mã Fastwork giữ ở Mã NV cũ');
  assert.equal(u.department_id, dept.id); assert.equal(u.position, 'Thợ điện'); assert.equal(u.gender, 'male');
  assert.equal(u.birth_date, '1990-08-15'); assert.equal(u.hometown, 'Nghệ An'); assert.equal(u.religion, 'Không');
  assert.equal(u.probation_period, '2 tháng'); assert.equal(u.political_theory, 'Sơ cấp'); assert.equal(u.work_status, 'working');
  assert.equal(u.bank_account, '0011001234567'); assert.equal(u.synced_from, 'fastwork');
  const u2 = (await pool.query(`SELECT u.is_active, p.work_status FROM users u JOIN employee_profiles p ON p.user_id = u.id WHERE employee_code='001095000222'`)).rows[0];
  assert.equal(u2.work_status, 'resigned'); assert.equal(u2.is_active, false);
  // cập nhật lại: ô trống không xóa dữ liệu cũ
  // file Fastwork lần sau: khớp lại theo mã Fastwork cũ dù không có CCCD
  const data2 = await fwFile([['FWT1', 'Nguyễn Văn Thử', '', '', '', '', '', '', '', '', '0912999999', '', '', '', '', '', 'Tổ trưởng điện']]);
  const up = await api('POST', '/hrm/employees/import', { data: data2, mode: 'commit' });
  assert.deepEqual(up.body.done, { created: 0, updated: 1, departments: 0, companies: 0, errors: [] });
  const u3 = (await pool.query(`SELECT u.phone, u.position, p.hometown FROM users u JOIN employee_profiles p ON p.user_id = u.id WHERE employee_code='040090000001'`)).rows[0];
  assert.deepEqual(u3, { phone: '0912999999', position: 'Tổ trưởng điện', hometown: 'Nghệ An' });
  // xuất đầy đủ rồi đọc lại được
  const ex = await api('GET', '/hrm/employees/export-full?q=040090000001');
  assert.equal(ex.status, 200);
  const wb = XLSX.read(ex.body); const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  assert.equal(rows[0]['Mã nhân viên'], '040090000001'); assert.equal(rows[0]['Quê quán'], 'Nghệ An'); assert.equal(rows[0]['Ngày sinh'], '15/08/1990');
  // tạo tay: mã NV tự = CCCD, trùng CCCD bị chặn
  const c1 = await api('POST', '/hrm/employees', { full_name: 'FWT Tạo tay', company_id: dept.company_id, department_id: dept.id, create_account: false, profile: { id_number: '036 088 000 333' } });
  assert.equal(c1.status, 201, JSON.stringify(c1.body));
  assert.equal((await pool.query('SELECT employee_code FROM users WHERE id=$1', [c1.body.id])).rows[0].employee_code, '036088000333');
  const c2 = await api('POST', '/hrm/employees', { full_name: 'FWT Trùng', company_id: dept.company_id, department_id: dept.id, create_account: false, profile: { id_number: '036088000333' } });
  assert.equal(c2.status, 400); assert.match(c2.body.error, /FWT Tạo tay/);
  assert.equal((await api('POST', '/hrm/employees', { full_name: 'FWT Sai', company_id: dept.company_id, department_id: dept.id, create_account: false, profile: { id_number: '123' } })).status, 400);
  await pool.query(`DELETE FROM users WHERE employee_code='036088000333'`);
  const tpl = await api('GET', '/hrm/employees/fastwork-template'); assert.equal(tpl.status, 200);
});

test('Nhập theo cột Công ty: tự chuyển về đúng công ty, công ty chưa có thì tạo mới', async () => {
  await pool.query(`DELETE FROM companies WHERE name LIKE '%FWTEST%'`);
  const amc = (await pool.query(`SELECT id, name FROM companies WHERE code='AMC'`)).rows[0];
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Mã nhân viên', 'Tên nhân viên', 'Công ty', 'Phòng ban', 'Số CMND']);
  ws.addRow(['FWTC1', 'FWT Người AMC', 'Công ty CP Tập đoàn Amaccao', 'Phòng FWTEST Một', '001200000001']);
  ws.addRow(['FWTC2', 'FWT Người mới', 'CÔNG TY TNHH FWTEST SAO MAI', 'Phòng FWTEST Một', '001200000002']);
  ws.addRow(['FWTC3', 'FWT Người mới 2', 'Cty TNHH FWTEST Sao Mai', '', '001200000003']);
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const pv = await api('POST', '/hrm/employees/import', { data, mode: 'preview' });
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.deepEqual(pv.body.new_companies, ['CÔNG TY TNHH FWTEST SAO MAI']);
  assert.equal(pv.body.new_departments.length, 2, JSON.stringify(pv.body.new_departments));
  const ok = await api('POST', '/hrm/employees/import', { data, mode: 'commit' });
  assert.deepEqual(ok.body.done, { created: 3, updated: 0, departments: 2, companies: 1, errors: [] });
  const rows = (await pool.query(`SELECT u.employee_code, c.name AS c, d.name AS d FROM users u LEFT JOIN companies c ON c.id=u.company_id LEFT JOIN departments d ON d.id=u.department_id
    WHERE u.employee_code LIKE '0012000000%' ORDER BY 1`)).rows;
  assert.equal(rows[0].c, amc.name); assert.equal(rows[0].d, 'Phòng FWTEST Một');
  assert.equal(rows[1].c, 'CÔNG TY TNHH FWTEST SAO MAI'); assert.equal(rows[2].c, 'CÔNG TY TNHH FWTEST SAO MAI');
  await pool.query(`DELETE FROM users WHERE employee_code LIKE '0012000000%'`);
  await pool.query(`DELETE FROM departments WHERE name = 'Phòng FWTEST Một'`);
  await pool.query(`DELETE FROM companies WHERE name LIKE '%FWTEST%'`);
});

test('Xóa hàng loạt nhân sự ảo (kể cả đã có báo cáo / công việc)', async () => {
  const dry = await api('POST', '/hrm/employees/bulk-delete', { scope: 'not_synced', dry_run: true });
  assert.equal(dry.status, 200); assert.ok(dry.body.count > 5);
  const adm0 = (await pool.query(`SELECT id, company_id FROM users WHERE username='admin'`)).rows[0];
  const nv = (await pool.query(`INSERT INTO users(employee_code, username, password_hash, full_name, role) VALUES ('FWTDEL','fwtdel','x','FWT Ảo','employee') RETURNING id`)).rows[0];
  await pool.query(`INSERT INTO tasks(title, assigner_id, assignee_id) VALUES ('FWT việc', $1, $2)`, [adm0.id, nv.id]);
  await pool.query(`INSERT INTO tasks(title, assigner_id, assignee_id) VALUES ('FWT việc 2', $1, $1)`, [nv.id]);
  assert.equal((await api('POST', '/hrm/employees/bulk-delete', { scope: 'selected', ids: [nv.id] })).status, 400, 'phải gõ XOA');
  const sel = await api('POST', '/hrm/employees/bulk-delete', { scope: 'selected', ids: [nv.id], confirm: 'XOA' });
  assert.equal(sel.status, 200, JSON.stringify(sel.body)); assert.equal(sel.body.deleted, 1);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1', [nv.id])).rowCount, 0);
  const adm = (await pool.query(`SELECT id FROM users WHERE username='admin'`)).rows[0];
  const r = await api('POST', '/hrm/employees/bulk-delete', { scope: 'selected', ids: [adm.id], confirm: 'XOA' });
  assert.equal(r.body.deleted, 0, 'không xóa quản trị');
});

test('Gán phòng ban -> công ty khi file không có cột Công ty; gộp dòng trùng; trường ẩn / trường tùy chỉnh', async () => {
  const amc = (await pool.query(`SELECT id FROM companies WHERE code='AMC'`)).rows[0];
  await pool.query(`DELETE FROM users WHERE employee_code IN ('001200000011','001200000012')`);
  // cấu hình: ẩn Mã NV cũ, thêm trường "Size áo"
  const fc = await api('PUT', '/hrm/field-config', { hidden: ['old_employee_code'], custom: [{ key: 'size_ao', label: 'Size áo', section: 'Khác', type: 'select', options: ['M', 'L'] }] });
  assert.equal(fc.status, 200, JSON.stringify(fc.body));
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Mã nhân viên', 'Tên nhân viên', 'Phòng ban', 'Số CMND', 'Size áo', 'Quê quán']);
  ws.addRow(['FWTM1', 'FWT Gán Một', 'Phòng FWTEST Gán', '001200000011', 'L', '']);
  ws.addRow(['FWTM2', 'FWT Gán Hai', 'Phòng FWTEST Gán', '001200000012', 'M', '']);
  ws.addRow(['FWTM1', 'FWT Gán Một', 'Phòng FWTEST Gán', '001200000011', '', 'Hà Nam']);
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const pv = await api('POST', '/hrm/employees/import', { data, mode: 'preview' });
  assert.equal(pv.body.merged, 1); assert.equal(pv.body.total, 2);
  const g = pv.body.dept_groups.find((x) => x.department === 'Phòng FWTEST Gán');
  assert.equal(g.company_id, null); assert.equal(g.count, 2);
  const pv2 = await api('POST', '/hrm/employees/import', { data, mode: 'preview', org_map: { [g.key]: amc.id } });
  assert.equal(pv2.body.skip, 0); assert.equal(pv2.body.dept_groups[0].company_id, amc.id);
  const ok = await api('POST', '/hrm/employees/import', { data, mode: 'commit', org_map: { [g.key]: amc.id } });
  assert.equal(ok.body.done.created, 2, JSON.stringify(ok.body));
  const u = (await pool.query(`SELECT u.company_id, p.custom, p.hometown, p.old_employee_code FROM users u JOIN employee_profiles p ON p.user_id=u.id WHERE employee_code='001200000011'`)).rows[0];
  assert.deepEqual({ ...u }, { company_id: amc.id, custom: { size_ao: 'L' }, hometown: 'Hà Nam', old_employee_code: null });
  const tpl = await api('GET', '/hrm/employees/fastwork-template');
  const head = XLSX.utils.sheet_to_json(XLSX.read(tpl.body).Sheets['Nhân sự'], { header: 1 })[0];
  assert.ok(head.includes('Size áo'));
  await api('PUT', '/hrm/field-config', { hidden: [], custom: [] });
  await pool.query(`DELETE FROM users WHERE employee_code IN ('001200000011','001200000012')`);
  await pool.query(`DELETE FROM departments WHERE name = 'Phòng FWTEST Gán'`);
});

test('Dữ liệu xấu không làm hỏng cả lô: ngày sai, chuỗi quá dài', async () => {
  await pool.query(`DELETE FROM users WHERE employee_code IN ('001200000021','001200000022')`);
  const amc = (await pool.query(`SELECT id FROM companies WHERE code='AMC'`)).rows[0];
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Mã nhân viên', 'Tên nhân viên', 'Số CMND', 'Ngày sinh', 'Số điện thoại', 'Số thẻ BHYT', 'Tình trạng hôn nhân']);
  ws.addRow(['FWTB1', 'FWT Xấu Một', '001200000021', '31/02/1990', '0912345678 - 0987654321 - 0911222333 (nhà)', 'DN4012345678901234567890', 'Đã kết hôn, có 2 con nhỏ']);
  ws.addRow(['FWTB2', 'FWT Xấu Hai', '001200000022', '01/01/1991', '0912000000', '', '']);
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const ok = await api('POST', '/hrm/employees/import', { data, mode: 'commit', default_company_id: amc.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.done.created, 2, JSON.stringify(ok.body.done));
  const u = (await pool.query(`SELECT u.phone, p.birth_date FROM users u JOIN employee_profiles p ON p.user_id=u.id WHERE employee_code='001200000021'`)).rows[0];
  assert.equal(u.birth_date, null); assert.equal(u.phone.length, 30);
  await pool.query(`DELETE FROM users WHERE employee_code IN ('001200000021','001200000022')`);
});

test('Scan hồ sơ (ảnh): tự điền trường, nhận công ty; tạo hàng loạt', async () => {
  const fs = require('fs');
  await pool.query(`DELETE FROM users WHERE employee_code IN ('040090099888','001095077001')`);
  const data = fs.readFileSync(__dirname + '/fixtures/ho-so-mau.png').toString('base64');
  const r = await api('POST', '/hrm/employees/scan', { files: [{ name: 'ho-so-mau.png', mime: 'image/png', data }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.full_name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), /^Le Van Scan$/i);
  assert.equal(r.body.profile.id_number, '040090099888');
  assert.equal(r.body.profile.birth_date, '1990-07-20');
  assert.equal(r.body.profile.gender, 'male');
  assert.equal(r.body.profile.education_level, 'Cao đẳng');
  assert.match(r.body.company_name, /AMACCAO/i); assert.ok(r.body.company_id);
  const c = await api('POST', '/hrm/employees/scan-create', { items: [
    { ...r.body, department_name: 'Phòng FWTEST Scan' },
    { full_name: 'FWT Người Hai', company_name: 'Công ty TNHH FWTEST Bình Minh', profile: { id_number: '001095077001' } },
    { full_name: 'FWT Thiếu CCCD', company_id: r.body.company_id, profile: {} },
  ] });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.created.length, 2); assert.equal(c.body.errors.length, 1);
  assert.equal(c.body.companies, 1); assert.equal(c.body.departments, 1);
  const again = await api('POST', '/hrm/employees/scan', { files: [{ name: 'a.png', data }] });
  assert.ok(again.body.duplicate, 'báo trùng CCCD đã có');
  await pool.query(`DELETE FROM users WHERE employee_code IN ('040090099888','001095077001')`);
  await pool.query(`DELETE FROM departments WHERE name = 'Phòng FWTEST Scan'`);
  await pool.query(`DELETE FROM companies WHERE name LIKE '%FWTEST%'`);
});
