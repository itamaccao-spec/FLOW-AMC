/** Nhập file công theo tên + bảng lương */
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
const M = '2026-10';
let nv; let nv2;
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Admin@123' }) })).json()).token;
  nv = (await pool.query(`SELECT u.id, u.full_name, u.company_id, d.name dn FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE username='nv.cntt1'`)).rows[0];
  nv2 = (await pool.query(`SELECT id, full_name, employee_code FROM users WHERE username='nv.vh1'`)).rows[0];
  await pool.query(`DELETE FROM attendance WHERE work_date BETWEEN '2026-10-01' AND '2026-10-31'`);
  await pool.query(`DELETE FROM attendance_summary WHERE month=$1`, [M]);
  await pool.query(`DELETE FROM payroll_periods WHERE month=$1`, [M]);
  await pool.query(`DELETE FROM employee_contracts WHERE contract_no='PRT-1'`);
  await pool.query(`INSERT INTO employee_contracts(user_id, contract_no, contract_type, start_date, base_salary, allowance, insurance_salary, status) VALUES ($1,'PRT-1','definite','2026-01-01',26000000,2000000,10000000,'active')`, [nv.id]);
});
test.after(async () => {
  await pool.query(`DELETE FROM employee_contracts WHERE contract_no='PRT-1'`);
  await pool.query(`DELETE FROM attendance WHERE work_date BETWEEN '2026-10-01' AND '2026-10-31'`);
  await pool.query(`DELETE FROM attendance_summary WHERE month=$1`, [M]);
  await pool.query(`DELETE FROM payroll_periods WHERE month=$1`, [M]);
  server.close(); await pool.end();
});

test('Bảng công tháng theo HỌ TÊN (không dấu / có dấu) tự khớp nhân viên, rồi tính lương', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('T10');
  ws.addRow(['BẢNG CHẤM CÔNG THÁNG 10/2026']);
  ws.addRow(['STT', 'Họ và tên', 'Bộ phận', ...Array.from({ length: 31 }, (_, i) => i + 1), 'Tổng công', 'Giờ làm thêm']);
  const days = Array.from({ length: 31 }, (_, i) => { const w = new Date(Date.UTC(2026, 9, i + 1)).getUTCDay(); return w === 0 ? '' : i === 4 ? 'P' : i === 5 ? 'x/2' : 'x'; });
  ws.addRow([1, nv.full_name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(), nv.dn, ...days, '', 4]);
  ws.addRow([2, nv2.full_name, '', ...days.map((d) => (d ? 'x' : '')), '', '']);
  ws.addRow([3, 'Người Không Tồn Tại', '', ...days, '', '']);
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const pv = await api('POST', '/hrm/attendance/import', { data, month: M });
  assert.equal(pv.status, 200, JSON.stringify(pv.body).slice(0, 300));
  assert.equal(pv.body.layout, 'grid'); assert.equal(pv.body.total, 3); assert.equal(pv.body.matched, 2);
  assert.equal(pv.body.rows[0].user_id, nv.id); assert.equal(pv.body.rows[0].how, 'tên');
  const ok = await api('POST', '/hrm/attendance/import', { data, month: M, mode: 'commit' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.people, 2); assert.ok(ok.body.saved > 40);
  const a = (await pool.query(`SELECT code, COUNT(*)::int n FROM attendance WHERE user_id=$1 AND work_date BETWEEN '2026-10-01' AND '2026-10-31' GROUP BY code`, [nv.id])).rows;
  assert.ok(a.find((x) => x.code === 'leave').n === 1 && a.find((x) => x.code === 'half').n === 1);
  // bảng lương
  const c = await api('POST', '/hrm/payroll/compute', { month: M, company_id: nv.company_id });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const p = (await api('GET', `/hrm/payroll/periods/${c.body.id}`)).body;
  const r = p.rows.find((x) => x.user_id === nv.id);
  assert.ok(r, 'có nhân viên trong bảng lương');
  assert.equal(r.calc.base, 26000000); assert.equal(r.calc.insurance, 1050000); assert.equal(r.calc.ot_hours, 4);
  assert.ok(r.calc.paid_days > 20 && r.calc.net > 0 && r.calc.pit >= 0);
  const u = await api('PUT', `/hrm/payroll/periods/${c.body.id}/items/${nv.id}`, { bonus: 2000000, advance: 1000000, note: 'thưởng dự án' });
  assert.equal(u.status, 200, JSON.stringify(u.body)); assert.equal(u.body.calc.net, r.calc.net + 2000000 - 1000000 - (u.body.calc.pit - r.calc.pit));
  assert.equal((await api('POST', `/hrm/payroll/periods/${c.body.id}/lock`, { locked: true })).status, 200);
  assert.equal((await api('POST', '/hrm/payroll/compute', { month: M, company_id: nv.company_id })).status, 400);
  const x = await api('GET', `/hrm/payroll/periods/${c.body.id}/export`); assert.equal(x.status, 200);
  const sheet = XLSX.utils.sheet_to_json(XLSX.read(x.body).Sheets['Bảng lương'], { header: 1 });
  assert.match(String(sheet[0][0]), /BẢNG LƯƠNG/); assert.equal(sheet[2][23], 'THỰC LĨNH');
});

test('File tổng công & file máy chấm công (mỗi lần quẹt 1 dòng) theo mã', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Mã NV', 'Họ tên', 'Tổng công', 'Nghỉ phép', 'Giờ làm thêm']);
  ws.addRow([nv2.employee_code, nv2.full_name, 22.5, 1, 6]);
  let pv = await api('POST', '/hrm/attendance/import', { data: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'), month: '2026-09', mode: 'commit' });
  assert.equal(pv.status, 200, JSON.stringify(pv.body)); assert.equal(pv.body.summaries, 1);
  const s = (await pool.query(`SELECT work_days, ot_hours FROM attendance_summary WHERE user_id=$1 AND month='2026-09'`, [nv2.id])).rows[0];
  assert.equal(Number(s.work_days), 22.5); assert.equal(Number(s.ot_hours), 6);
  await pool.query(`DELETE FROM attendance_summary WHERE month='2026-09'`);
  const w2 = new ExcelJS.Workbook(); const s2 = w2.addWorksheet('Log');
  s2.addRow(['Mã chấm công', 'Tên', 'Ngày', 'Giờ']);
  s2.addRow([nv2.employee_code, nv2.full_name, '02/09/2026', '07:55']); s2.addRow([nv2.employee_code, nv2.full_name, '02/09/2026', '17:31']);
  s2.addRow([nv2.employee_code, nv2.full_name, '03/09/2026', '08:20']); s2.addRow([nv2.employee_code, nv2.full_name, '03/09/2026', '17:05']);
  pv = await api('POST', '/hrm/attendance/import', { data: Buffer.from(await w2.xlsx.writeBuffer()).toString('base64'), mode: 'commit' });
  assert.equal(pv.status, 200, JSON.stringify(pv.body)); assert.equal(pv.body.month, '2026-09');
  const d = (await pool.query(`SELECT work_date, code, check_in, check_out FROM attendance WHERE user_id=$1 AND work_date IN ('2026-09-02','2026-09-03') ORDER BY 1`, [nv2.id])).rows;
  assert.equal(d.length, 2); assert.equal(d[0].check_in.slice(0, 5), '07:55'); assert.equal(d[0].check_out.slice(0, 5), '17:31'); assert.equal(d[1].code, 'late');
  await pool.query(`DELETE FROM attendance WHERE user_id=$1 AND work_date IN ('2026-09-02','2026-09-03')`, [nv2.id]);
});
