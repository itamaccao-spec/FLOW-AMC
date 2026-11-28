// Quản lý tài sản: danh mục, mã tự sinh, cho mượn – trả (từng chiếc & theo số lượng), phạm vi, bảo trì, kiểm kê, QR, Excel
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base; const tokens = {}; const me = {};
async function api(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const clean = async () => {
  await pool.query(`DELETE FROM asset_audits WHERE name LIKE 'TEST%'`);
  await pool.query(`DELETE FROM assets WHERE name LIKE 'TEST%'`);
  await pool.query(`DELETE FROM asset_categories WHERE name LIKE 'TEST%'`);
  await pool.query(`UPDATE users SET module_perms = '{}' WHERE username IN ('nv.cntt1','tp.cntt')`);
};
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  await clean();
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['tp', 'tp.cntt', '123456'], ['nvx', 'nv.vh1', '123456']]) {
    tokens[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
    me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
});
test.after(async () => { await clean(); server.close(); await pool.end(); });

test('Tài sản: thêm, mã tự sinh, cho mượn / trả, số lượng, phạm vi, bảo trì, kiểm kê, QR, Excel', async () => {
  const meta = (await api('admin', 'GET', '/assets/meta')).body;
  assert.ok(meta.categories.length >= 5 && meta.perms.create === 'group');
  let r = await api('admin', 'POST', '/assets/categories', { name: 'TEST Máy đo', prefix: 'md', kind: 'unit' });
  assert.equal(r.status, 201); const cat = r.body.id;
  assert.equal((await api('admin', 'POST', '/assets/categories', { name: 'TEST Máy đo' })).status, 400);

  // từng chiếc: mã tự sinh theo tiền tố
  r = await api('admin', 'POST', '/assets', { name: 'TEST Laptop A', category_id: cat, company_id: me.nv.company_id, department_id: me.nv.department_id, price: 20000000 });
  assert.equal(r.status, 201, JSON.stringify(r.body)); const lap = r.body.id;
  let a = (await api('admin', 'GET', `/assets/${lap}`)).body;
  assert.match(a.code, /^MD-\d{4}$/); assert.equal(a.qty_available, 1);
  const b2 = (await api('admin', 'POST', '/assets', { name: 'TEST Laptop B', category_id: cat })).body.id;
  assert.equal((await api('admin', 'GET', `/assets/${b2}`)).body.code, `MD-${String(Number(a.code.slice(3)) + 1).padStart(4, '0')}`);

  // nhân viên chưa thấy (không giữ, không mượn) -> cho mượn -> thấy, có thông báo
  assert.equal((await api('nvx', 'GET', `/assets/${lap}`)).status, 404);
  r = await api('admin', 'POST', `/assets/${lap}/lend`, { borrower_id: me.nvx.id, due_date: '2020-01-01', lent_at: '2019-12-20', cond_out: 'Tốt' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await api('admin', 'GET', `/assets/${lap}`)).body.status, 'lent');
  assert.equal((await api('nvx', 'GET', `/assets/${lap}`)).status, 200);
  assert.equal((await api('nvx', 'GET', '/assets?mine=1')).body.items.filter((x) => x.id === lap).length, 1);
  assert.equal((await api('admin', 'POST', `/assets/${lap}/lend`, { borrower_id: me.nv.id })).status, 400, 'đang cho mượn thì không mượn tiếp');
  assert.equal((await api('nvx', 'POST', `/assets/${lap}/lend`, { borrower_id: me.nv.id })).status, 403);
  const od = (await api('admin', 'GET', '/assets/loans?status=overdue')).body.find((x) => x.asset_id === lap);
  assert.ok(od && od.is_overdue && od.can_return);
  const n = (await pool.query(`SELECT COUNT(*)::int n FROM notifications WHERE user_id = $1 AND link = $2`, [me.nvx.id, `/assets/${lap}`])).rows[0].n;
  assert.ok(n >= 1);
  assert.equal((await api('nvx', 'POST', `/assets/loans/${od.id}/return`, {})).status, 403);
  r = await api('admin', 'POST', `/assets/loans/${od.id}/return`, { cond_in: 'Xước nhẹ', status: 'ready' });
  assert.equal(r.status, 200);
  a = (await api('admin', 'GET', `/assets/${lap}`)).body;
  assert.equal(a.status, 'ready'); assert.equal(a.loans[0].cond_in, 'Xước nhẹ');

  // theo số lượng
  const tv = (await api('admin', 'POST', '/assets', { name: 'TEST Tô vít', kind: 'qty', qty_total: 5, unit: 'cái' })).body.id;
  assert.equal((await api('admin', 'POST', `/assets/${tv}/lend`, { borrower_id: me.nv.id, qty: 3 })).status, 201);
  assert.equal((await api('admin', 'POST', `/assets/${tv}/lend`, { borrower_name: 'Thợ ngoài', qty: 3 })).status, 400, 'vượt số còn lại');
  assert.equal((await api('admin', 'POST', `/assets/${tv}/lend`, { borrower_name: 'Thợ ngoài', qty: 2 })).status, 201);
  let t = (await api('admin', 'GET', `/assets/${tv}`)).body;
  assert.equal(t.qty_available, 0); assert.equal(t.qty_lent, 5);
  assert.equal((await api('admin', 'PUT', `/assets/${tv}`, { ...t, qty_total: 4 })).status, 400);
  const l2 = t.loans.find((x) => x.borrower_name === 'Thợ ngoài');
  await api('admin', 'POST', `/assets/loans/${l2.id}/return`, { status: 'lost' });
  t = (await api('admin', 'GET', `/assets/${tv}`)).body;
  assert.equal(t.qty_total, 3); assert.equal(t.qty_available, 0);

  // quyền cấp riêng: nhân viên được cho mượn trong công ty mình
  await api('admin', 'PUT', `/account/users/${me.nv.id}/access`, { module_perms: { asset: { view: 'company', lend: 'company' } } });
  assert.equal((await api('nv', 'GET', `/assets/${lap}`)).status, 200);
  assert.equal((await api('nv', 'POST', `/assets/${lap}/lend`, { borrower_id: me.nv.id })).status, 201);

  // bảo trì
  assert.equal((await api('admin', 'POST', `/assets/${b2}/maintenance`, { description: 'Thay pin', cost: 900000, set_status: 'repair' })).status, 201);
  assert.equal((await api('admin', 'GET', `/assets/${b2}`)).body.status, 'repair');
  assert.equal((await api('admin', 'GET', '/assets/maintenance')).body.filter((x) => x.asset_id === b2).length, 1);

  // kiểm kê
  r = await api('admin', 'POST', '/assets/audits', { name: 'TEST kiểm kê' });
  const au = r.body.id;
  await api('admin', 'POST', `/assets/audits/${au}/check`, { asset_id: b2, result: 'missing' });
  await api('admin', 'POST', `/assets/audits/${au}/check`, { asset_id: tv, result: 'ok', qty_found: 0 });
  const ad = (await api('admin', 'GET', `/assets/audits/${au}`)).body;
  assert.equal(ad.items.find((x) => x.id === b2).result, 'missing');
  await api('admin', 'POST', `/assets/audits/${au}/close`, { apply: true });
  assert.equal((await api('admin', 'GET', `/assets/${b2}`)).body.status, 'lost');
  assert.equal((await api('admin', 'POST', `/assets/audits/${au}/check`, { asset_id: b2, result: 'ok' })).status, 400);

  // tem QR
  const lb = (await api('admin', 'POST', '/assets/labels', { ids: [lap, tv], base: 'http://may-chu:4000' })).body;
  assert.equal(lb.length, 2); assert.match(lb[0].qr, /^data:image\/png;base64,/); assert.match(lb[0].url, /\/assets\/\d+$/);

  // tổng quan + Excel xuất / nhập (trùng mã = cập nhật)
  const ov = (await api('admin', 'GET', '/assets/overview')).body;
  assert.ok(ov.total.n >= 3 && ov.by_category.length);
  const x = await api('admin', 'GET', '/assets/export?q=TEST');
  assert.equal(x.status, 200);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
  const ws = wb.worksheets[0];
  assert.ok(ws.rowCount >= 4);
  const codeCol = 1; const nameCol = 2;
  for (let i = 2; i <= ws.rowCount; i++) if (ws.getRow(i).getCell(codeCol).text === a.code) ws.getRow(i).getCell(nameCol).value = 'TEST Laptop A (đổi tên)';
  ws.addRow(['', 'TEST Máy khoan', 'TEST Dụng cụ điện', 'Theo số lượng', 4, 'cái', '', '', 'Kho', 'nv.cntt1', '', '', '', '01/02/2026', 1500000, '', 'Sẵn sàng', '']);
  const buf = await wb.xlsx.writeBuffer();
  r = await api('admin', 'POST', '/assets/import', { content: Buffer.from(buf).toString('base64') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created, 1, JSON.stringify(r.body)); assert.ok(r.body.updated >= 3); assert.deepEqual(r.body.new_categories, ['TEST Dụng cụ điện']);
  assert.equal((await api('admin', 'GET', `/assets/${lap}`)).body.name, 'TEST Laptop A (đổi tên)');
  assert.equal((await api('admin', 'GET', `/assets/${lap}`)).body.status, 'lent', 'đang cho mượn giữ nguyên trạng thái');
  const mk = (await api('admin', 'GET', '/assets?q=Máy khoan')).body.items[0];
  assert.equal(mk.kind, 'qty'); assert.equal(mk.qty_total, 4); assert.equal(mk.holder_id, me.nv.id); assert.equal(mk.purchase_date, '2026-02-01');

  // ghi cho mượn nhanh: thiết bị mới gõ tên + công ty người mượn tự điền / người ngoài gõ công ty
  r = await api('admin', 'POST', '/assets/loans', { new_asset: { name: 'TEST Tô vít dẹt', category_id: meta.categories.find((c) => c.kind === 'qty').id, kind: 'qty', qty_total: 4, unit: 'cái' }, qty: 2, borrower_id: me.nvx.id, due_date: '2099-01-01' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const nl = (await api('admin', 'GET', '/assets/loans?status=open')).body.find((x) => x.id === r.body.id);
  assert.equal(nl.name, 'TEST Tô vít dẹt'); assert.equal(nl.qty, 2); assert.ok(nl.borrower_company); assert.equal(nl.borrower_company_id, me.nvx.company_id);
  assert.equal((await api('admin', 'GET', `/assets/${r.body.asset_id}`)).body.qty_available, 2);
  r = await api('admin', 'POST', '/assets/loans', { asset_id: r.body.asset_id, qty: 1, borrower_name: 'Anh Nam', borrower_company_name: 'Công ty Đối tác X' });
  assert.equal(r.status, 201);
  const ext = (await api('admin', 'GET', '/assets/loans?q=Đối tác')).body;
  assert.equal(ext.length, 1); assert.equal(ext[0].borrower_company, 'Công ty Đối tác X');
  // sửa / bỏ trả / xóa lượt mượn
  const lid = ext[0].id;
  r = await api('admin', 'PUT', `/assets/loans/${lid}`, { ...ext[0], borrower_name: 'Anh Nam (sửa)', qty: 1, due_date: '2099-02-01' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await api('admin', 'GET', '/assets/loans?q=Anh Nam (sửa)')).body[0].due_date, '2099-02-01');
  assert.equal((await api('admin', 'POST', `/assets/loans/${lid}/unreturn`)).status, 400);
  await api('admin', 'POST', `/assets/loans/${lid}/return`, {});
  assert.equal((await api('admin', 'POST', `/assets/loans/${lid}/unreturn`)).status, 200);
  assert.equal((await api('admin', 'GET', '/assets/loans?status=open')).body.some((x) => x.id === lid), true);
  assert.ok([403, 404].includes((await api('nvx', 'DELETE', `/assets/loans/${lid}`)).status));
  assert.equal((await api('admin', 'DELETE', `/assets/loans/${lid}`)).status, 200);
  await api('admin', 'POST', '/assets/loans', { asset_id: ext[0].asset_id, qty: 1, borrower_name: 'Anh Nam', borrower_company_name: 'Công ty Đối tác X' });
  const bw = (await api('admin', 'GET', '/assets/borrowers')).body.find((x) => x.name === 'Anh Nam');
  assert.equal(bw.company, 'Công ty Đối tác X');
  assert.equal((await api('admin', 'GET', `/assets/loans?company_id=${me.nvx.company_id}`)).body.every((x) => x.borrower_company_id === me.nvx.company_id), true);
  assert.equal((await api('admin', 'POST', '/assets/loans', { borrower_id: me.nv.id })).status, 400);
  assert.equal((await api('nvx', 'POST', '/assets/loans', { new_asset: { name: 'TEST x' }, borrower_id: me.nvx.id })).status, 403);

  // xóa: đang mượn thì chặn
  assert.equal((await api('admin', 'DELETE', `/assets/${lap}`)).status, 400);
  assert.equal((await api('admin', 'DELETE', `/assets/categories/${cat}`)).status, 400);
});
