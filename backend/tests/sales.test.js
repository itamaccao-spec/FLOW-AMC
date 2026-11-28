// Bán hàng: nhập bảng kê hóa đơn bán hàng, lọc theo khách, tổng hợp, thay dữ liệu khi nhập lại, xuất Excel, phân quyền
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base; const tok = {};
async function api(who, method, p, body) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tok[who] ? { Authorization: `Bearer ${tok[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const H = ['Ngày ct', 'Mã ct', 'Số ct', 'Mã khách', 'Tên khách', 'Người mua', 'Diễn giải', 'Mã hàng', 'Tên mặt hàng', 'Đvt', 'Số lượng', 'Giá bán', 'Doanh thu', 'Thuế', 'Chiết khấu', 'Phải thu', 'Giá vốn', 'Tiền vốn', 'Tỷ lệ chiết khấu', 'Giá sau chiết khấu', 'Tiền sau chiết khấu', 'Mã NVBH', 'Tên NVBH', 'Mã nx', 'Kho hàng', 'Đơn hàng', 'Ngày đơn hàng', 'Nhóm sản phẩm chính'];
async function file(rows, from = '01/03/2030', to = '31/03/2030') {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Sheet1');
  ws.addRow([]); ws.addRow(['Bảng kê hóa đơn bán hàng']); ws.addRow([`Từ ngày ${from} đến ngày ${to}...`]); ws.addRow([]); ws.addRow(H);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
const row = (d, so, ma, ten, hang, sl, gia, ck, thue, don) => [new Date(`${d}T00:00:00Z`), 'HD', so, ma, ten, '', `Xuất ${don}`, hang, `Mặt hàng ${hang}`, 'Cái', sl, gia, sl * gia, thue, ck, sl * gia - ck + thue, 100, sl * 100, 10, gia * 0.9, sl * gia - ck, 'NV1', 'Nguyễn Bán Hàng', '1311', 'KHO1', don, null, 'NHOM1'];
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456']]) tok[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
});
test.after(async () => { await pool.query(`DELETE FROM sales_imports WHERE file_name LIKE 'TEST%'`); server.close(); await pool.end(); });

test('Bán hàng: nhập bảng kê, lọc khách, tổng hợp, nhập lại thay dữ liệu, xuất Excel', async () => {
  const co = (await pool.query('SELECT id FROM companies ORDER BY id LIMIT 1')).rows[0].id;
  const rows = [
    row('2030-03-02', 'BB01', 'KH001', 'Nhà phân phối Hương Côn - Bắc Ninh', 'A1', 10, 1000, 2000, 800, 'DH01'),
    row('2030-03-02', 'BB01', 'KH001', 'Nhà phân phối Hương Côn - Bắc Ninh', 'A2', 5, 2000, 1000, 900, 'DH01'),
    row('2030-03-05', 'BB02', 'KH001', 'Nhà phân phối Hương Côn - Bắc Ninh', 'A1', 1, 1000, 0, 100, 'DH02'),
    row('2030-03-06', 'BB03', 'KH002', 'Công ty Đại Dương', 'A3', 2, 500, 0, 0, 'DH03'),
  ];
  assert.equal((await api('nv', 'POST', '/sales/import', { company_id: co, name: 'TEST.xlsx', content: await file(rows) })).status, 403);
  let r = await api('admin', 'POST', '/sales/import', { company_id: co, name: 'TEST-1.xlsx', content: await file(rows) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.lines, 4); assert.equal(r.body.from, '2030-03-01'); assert.equal(r.body.to, '2030-03-31'); assert.equal(r.body.customers, 2); assert.equal(r.body.orders, 3);
  const q = `company_id=${co}&from=2030-03-01&to=2030-03-31`;
  // tổng hợp theo khách
  r = await api('admin', 'GET', `/sales/customers?${q}`);
  const k1 = r.body.items.find((x) => x.code === 'KH001');
  assert.equal(k1.orders, 2); assert.equal(k1.receivable, 10000 - 2000 + 800 + 10000 - 1000 + 900 + 1000 + 100); assert.equal(r.body.totals.customers, 2);
  assert.ok('gross' in k1, 'quản trị xem được lãi gộp');
  // lọc theo tên khách không dấu -> toàn bộ đơn hàng + tổng
  r = await api('admin', 'GET', `/sales/orders?${q}&customer=${encodeURIComponent('huong con')}`);
  assert.equal(r.body.items.length, 2); assert.equal(r.body.totals.receivable, k1.receivable);
  const dh01 = r.body.items.find((x) => x.order_no === 'DH01'); assert.equal(dh01.lines, 2);
  r = await api('admin', 'GET', `/sales/lines?${q}&order_key=DH01`);
  assert.equal(r.body.items.length, 2);
  r = await api('admin', 'GET', `/sales/orders?${q}&customer_code=KH002`);
  assert.equal(r.body.items.length, 1); assert.equal(r.body.totals.receivable, 1000);
  r = await api('admin', 'GET', `/sales/lines?${q}&item=a1`);
  assert.equal(r.body.items.length, 2);
  // nhập lại cùng khoảng ngày (kế toán sửa số) -> thay, không cộng trùng
  r = await api('admin', 'POST', '/sales/import', { company_id: co, name: 'TEST-2.xlsx', content: await file(rows.slice(0, 2)) });
  assert.equal(r.body.replaced, 4);
  r = await api('admin', 'GET', `/sales/customers?${q}`);
  assert.equal(r.body.totals.lines, 2); assert.equal(r.body.items.length, 1);
  // xuất Excel có dòng tổng
  const x = await api('admin', 'GET', `/sales/export?${q}&mode=orders`);
  assert.equal(x.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A4').value, 'Ngày ct'); assert.equal(ws.getCell('A6').value, 'TỔNG CỘNG'); assert.match(ws.getCell('M6').value.formula, /SUBTOTAL\(9,M5:M5\)/);
  // nhân viên thường không xem được
  assert.equal((await api('nv', 'GET', `/sales/customers?${q}`)).status, 403);
  const meta = (await api('admin', 'GET', '/sales/meta')).body;
  assert.ok(meta.imports.some((i) => i.file_name === 'TEST-2.xlsx')); assert.ok(!meta.imports.some((i) => i.file_name === 'TEST-1.xlsx'), 'đợt nhập cũ đã bị thay hết thì tự xóa');
});
