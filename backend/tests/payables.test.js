/**
 * Kiểm thử module Công nợ phải trả (chạy trên CSDL đã seed --demo)
 */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const app = require('../src/index');
const { pool } = require('../src/db');

let server, base;
const tokens = {};
async function api(who, method, p, body, extra = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer() };
}
const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));

test.before(async () => {
  // dữ liệu thử là hóa đơn 2025 -> tạm bỏ mốc ngày bắt đầu tính công nợ
  await pool.query(`UPDATE settings SET value='2000-01-01' WHERE key='payable_start_date'`);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM dntt_templates`);
  await pool.query(`DELETE FROM payables WHERE source <> 'manual' OR description LIKE 'TEST%' OR note = 'Tạo từ phiếu đề nghị thanh toán của bên bán' OR description = 'Mua vật tư'`);
  await pool.query(`DELETE FROM payables WHERE supplier_id IN (SELECT id FROM suppliers WHERE tax_code IN ('0104753865','0106869738-059'))`);
  await pool.query(`DELETE FROM suppliers WHERE tax_code IN ('0101468933','0106530945','0104753865','0106869738-059') OR code LIKE 'TEST%'`);
  await pool.query(`DELETE FROM companies WHERE code LIKE 'MST%'`);
  await pool.query(`UPDATE companies SET tax_code = NULL`);
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['tgd', 'tgd', '123456'], ['gd', 'gd.vptd', '123456'], ['gdx', 'gd.nmdr', '123456'], ['tp', 'tp.cntt', '123456'], ['nv', 'nv.cntt1', '123456']]) {
    tokens[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
  }
});
test.after(async () => {
  await pool.query(`UPDATE settings SET value='2026-11-15' WHERE key='payable_start_date'`); server.close(); await require('../src/lib/textExtract').terminateOcr(); await pool.end(); });

test('phân quyền xem công nợ', async () => {
  assert.equal((await api('nv', 'GET', '/payables')).status, 403);
  assert.equal((await api('tp', 'GET', '/payables/dashboard')).status, 403);
  assert.equal((await api('tgd', 'GET', '/payables')).status, 200);
  const gd = await api('gd', 'GET', '/payables');
  assert.equal(gd.status, 200);
  // mỗi người chỉ thấy công nợ của chính mình
  const gdId = (await api('gd', 'GET', '/auth/me')).body.id;
  assert.ok(gd.body.items.every((x) => x.owner_id === gdId));
  // chỉ admin được ghi
  assert.equal((await api('tgd', 'POST', '/payables/suppliers', { code: 'TEST1', name: 'x' })).status, 403);
});

test('nhập khoản nợ, trả nhiều đợt, tự tính còn nợ', async () => {
  const s = await api('admin', 'POST', '/payables/suppliers', { code: 'TEST01', name: 'NCC Test', payment_terms_days: 30 });
  assert.equal(s.status, 201);
  const comp = (await api('admin', 'GET', '/companies')).body[0];
  const c = await api('admin', 'POST', '/payables', { company_id: comp.id, supplier_id: s.body.id, description: 'TEST mua vật tư', amount: 10000000, invoice_date: '2026-11-01', due_date: '2026-12-01' });
  assert.equal(c.status, 201);
  const id = c.body.id;
  assert.equal((await api('admin', 'POST', `/payables/${id}/payments`, { pay_date: '2026-11-05', amount: 4000000 })).status, 201);
  let p = (await api('admin', 'GET', `/payables/${id}`)).body;
  assert.equal(p.status, 'partial');
  assert.equal(p.remaining, 6000000);
  // vượt số còn nợ
  assert.equal((await api('admin', 'POST', `/payables/${id}/payments`, { pay_date: '2026-11-06', amount: 7000000 })).status, 400);
  assert.equal((await api('admin', 'POST', `/payables/${id}/payments`, { pay_date: '2026-11-06', amount: 6000000, reference: 'UNC-01' })).status, 201);
  p = (await api('admin', 'GET', `/payables/${id}`)).body;
  assert.equal(p.status, 'paid');
  assert.equal(p.payments.length, 2);
  // xóa 1 đợt -> quay lại trả một phần
  assert.equal((await api('admin', 'DELETE', `/payables/payments/${p.payments[1].id}`)).status, 200);
  assert.equal((await api('admin', 'GET', `/payables/${id}`)).body.status, 'partial');
  // không sửa số phải trả nhỏ hơn đã trả
  assert.equal((await api('admin', 'PUT', `/payables/${id}`, { company_id: comp.id, supplier_id: s.body.id, description: 'TEST', amount: 1000000 })).status, 400);
  // không xóa được khi đã có thanh toán
  assert.equal((await api('admin', 'DELETE', `/payables/${id}`)).status, 400);
});

test('nhập hóa đơn XML thật: tạo NCC + công ty theo MST, chống trùng, nhận "Đã thanh toán"', async () => {
  // gán MST cho 1 công ty sẵn có để kiểm tra khớp người mua
  const comp = (await api('admin', 'GET', '/companies')).body[0];
  await api('admin', 'PUT', `/companies/${comp.id}`, { ...comp, tax_code: '0101542947' });

  const zip = new AdmZip();
  zip.addFile('hd2.xml', fx('hoadon-mau-2.xml'));
  const files = [
    { name: 'hd1.xml', content: fx('hoadon-mau-1.xml').toString('base64') },
    { name: 'hoadon.zip', content: zip.toBuffer().toString('base64') },
    { name: 'linh-tinh.txt', content: Buffer.from('abc').toString('base64') },
    { name: 'sai.xml', content: Buffer.from('<a>khong phai hoa don</a>').toString('base64') },
  ];
  const r = await api('admin', 'POST', '/payables/import-xml', { files });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created.length, 2);
  assert.equal(r.body.errors.length, 2);
  assert.equal(r.body.total_amount, 5700000 + 3150000);
  // Seraphin đã có trong danh mục (chưa có MST) -> khớp theo tên và tự lưu MST, không tạo công ty mới
  assert.deepEqual(r.body.new_companies, []);
  const srp = (await pool.query(`SELECT tax_code FROM companies WHERE code = 'SRP'`)).rows[0];
  assert.equal(srp.tax_code, '0101664991');
  assert.equal(r.body.new_suppliers.length, 2);

  const list = (await api('admin', 'GET', '/payables?q=48430')).body.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].company_id, comp.id); // khớp đúng công ty theo MST
  assert.equal(list[0].amount, 5700000);
  assert.equal(list[0].status, 'unpaid');
  assert.equal(list[0].due_date, '2026-12-17'); // 17/11 + 30 ngày mặc định
  const viettel = (await api('admin', 'GET', '/payables?q=4679')).body.items[0];
  assert.equal(viettel.status, 'paid');

  // NCC tạo tự động có đủ thông tin ngân hàng
  const sup = (await api('admin', 'GET', '/payables/suppliers?q=0101468933')).body[0];
  assert.equal(sup.bank_account, '0301001537202');

  // nhập lại -> trùng, không tạo thêm
  const again = await api('admin', 'POST', '/payables/import-xml', { files: files.slice(0, 2) });
  assert.equal(again.body.created.length, 0);
  assert.equal(again.body.duplicate.length, 2);

  // file XML được lưu làm "hóa đơn đính kèm" (không nhân đôi khi nhập lại) + xem hóa đơn dựng từ XML
  const it = (await api('admin', 'GET', '/payables?q=48430')).body.items[0];
  assert.equal(it.files.length, 1); assert.equal(it.files[0].mime, 'application/xml'); assert.equal(it.files[0].name, 'hd1.xml');
  const v = (await api('admin', 'GET', `/payables/${it.id}/invoice-view`)).body;
  assert.equal(v.from, 'xml'); assert.equal(v.number, '48430'); assert.equal(v.total, 5700000); assert.ok(v.items.length >= 1 && v.seller.tax_code);
  const f = await fetch(`${base}/payables/attachments/${it.files[0].id}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
  assert.equal(f.status, 200); assert.match(await f.text(), /<HDon|<TTChung/);
  // không có file -> dựng từ dữ liệu đã lưu; lấy lại file từ Gmail khi chưa kết nối -> báo lỗi rõ ràng
  const m = (await api('admin', 'POST', '/payables', { company_id: comp.id, supplier_id: sup.id, doc_no: 'TAY-01', description: 'TEST nhập tay', invoice_date: '2026-11-20', amount: 1000 })).body;
  const vm = (await api('admin', 'GET', `/payables/${m.id}/invoice-view`)).body;
  assert.equal(vm.from, 'data'); assert.equal(vm.total, 1000);
  const rf = await api('nv', 'POST', '/payables/gmail/refetch-files', { ids: [it.id] });
  assert.ok([400, 403].includes(rf.status));
  await api('admin', 'DELETE', `/payables/${m.id}`);
});

test('lập Giấy đề nghị chuyển khoản (ĐNTT 01A)', async () => {
  const p = (await api('admin', 'GET', '/payables?q=48430')).body.items[0];
  const def = await api('admin', 'GET', `/payables/${p.id}/dntt-defaults`);
  assert.equal(def.status, 200);
  assert.equal(def.body.amount, 5700000);
  assert.ok(def.body.basis.includes('48430'));
  assert.equal((await api('tgd', 'POST', `/payables/${p.id}/dntt`, def.body)).status, 403);
  assert.equal((await api('admin', 'POST', `/payables/${p.id}/dntt`, { ...def.body, amount: 9999999 })).status, 400);
  const r = await api('admin', 'POST', `/payables/${p.id}/dntt`, { ...def.body, requester: 'Nguyễn Văn Test', department: 'IT', remember: true });
  assert.equal(r.status, 200);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(r.body));
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('B9').value, 5700000);
  assert.equal(ws.getCell('C10').value, 'Năm triệu bảy trăm nghìn đồng chẵn.');
  assert.ok(String(ws.getCell('A11').value).includes('AN PHÁT'));
  assert.ok(String(ws.getCell('A12').value).includes('0301001537202'));
  assert.equal(ws.getCell('E21').value, 0);
  const d = (await api('admin', 'GET', `/payables/${p.id}`)).body;
  assert.equal(d.requests.length, 1);
  assert.equal((await api('admin', 'GET', `/payables/${p.id}/dntt-defaults`)).body.requester, 'Nguyễn Văn Test');
  // ghi nhớ riêng từng người: người khác vẫn thấy tên + phòng ban của chính mình
  const other = await api('tgd', 'GET', `/payables/${p.id}/dntt-defaults`);
  if (other.status === 200) assert.notEqual(other.body.requester, 'Nguyễn Văn Test');
});

test('dashboard công nợ & xuất Excel', async () => {
  const d = await api('admin', 'GET', '/payables/dashboard');
  assert.equal(d.status, 200);
  // người khác (Ban TGĐ) không thấy công nợ admin đã nhập
  assert.equal((await api('tgd', 'GET', '/payables/dashboard')).body.totals.remaining, 0);
  const t = d.body.totals;
  assert.ok(t.remaining > 0 && t.overdue > 0);
  assert.equal(t.age_current + t.age_1_30 + t.age_31_60 + t.age_61_90 + t.age_90, t.remaining);
  assert.equal(d.body.monthly.length, 6);
  const gd = await api('gd', 'GET', '/payables/dashboard');
  assert.ok(gd.body.totals.remaining < t.remaining);
  const x = await api('admin', 'GET', '/payables/export?status=open');
  assert.equal(x.status, 200);
  assert.ok(x.body.byteLength > 4000);
});

test('Gmail: báo chưa cấu hình', async () => {
  const s = await api('admin', 'GET', '/payables/gmail/status');
  assert.equal(s.body.configured, false);
  const r = await api('admin', 'POST', '/payables/gmail/sync', { since: '2026-06-01' });
  assert.equal(r.status, 400);
});

test('mẫu ĐNTT riêng: tải lên, tự nhận diện, điền đúng ô, giữ nguyên hình vẽ', async () => {
  const comp = (await pool.query(`SELECT id FROM companies WHERE tax_code = '0101542947'`)).rows[0];
  const up = await api('admin', 'POST', '/payables/dntt-templates', {
    name: 'Mẫu Bến Tre 2026', company_id: comp.id, file_name: 'mau.xlsx', file: fx('mau-dntt-bentre.xlsx').toString('base64'),
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.sheet, 'TT CK (01AB)');
  assert.deepEqual(up.body.missing, []);
  assert.equal((await api('tgd', 'POST', '/payables/dntt-templates', { name: 'x', file: 'xxxxxxxxxxxx' })).status, 403);
  assert.equal((await api('admin', 'POST', '/payables/dntt-templates', { name: 'x', file_name: 'a.doc', file: 'xxxxxxxxxxxx' })).status, 400);

  const p = (await api('admin', 'GET', '/payables?q=48430')).body.items[0];
  const def = (await api('admin', 'GET', `/payables/${p.id}/dntt-defaults`)).body;
  assert.equal(def.template_id, up.body.id); // tự chọn mẫu của công ty
  const r = await api('admin', 'POST', `/payables/${p.id}/dntt`, { ...def, requester: 'Người Test', department: 'IT', amount: 1000000 });
  assert.equal(r.status, 200);
  const buf = Buffer.from(r.body);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('TT CK (01AB)');
  assert.equal(ws.getCell('B9').value, 1000000);
  assert.equal(ws.getCell('C6').value, 'Người Test');
  assert.equal(ws.getCell('C10').value, 'Một triệu đồng chẵn.');
  assert.equal(String(ws.getCell('A5').value), `KÍNH GỬI: BAN LÃNH ĐẠO ${p.company_name.toUpperCase().replace(/^CÔNG TY CỔ PHẦN /, 'CTCP ')}`);
  assert.match(String(ws.getCell('A11').value), /AN PHÁT/);
  assert.equal(ws.getCell('F15').value, '17/11/2026');
  // hình vẽ & ô tick của mẫu gốc vẫn còn
  const zip = new AdmZip(buf);
  // Excel báo "found a problem" nếu <alignment> đứng sau <protection> trong kiểu ô, hoặc vùng gộp ô chồng nhau
  const styles = zip.readAsText('xl/styles.xml');
  for (const x of styles.match(/<xf\b[^>]*>[\s\S]*?<\/xf>/g) || []) assert.ok(!/<protection[\s\S]*<alignment/.test(x), `sai thứ tự: ${x}`);
  for (const e of zip.getEntries().filter((x) => /worksheets\/sheet\d+\.xml$/.test(x.entryName))) {
    const mg = [...zip.readAsText(e.entryName).matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) => [m[1], +m[2], m[3], +m[4]]);
    const cn = (l) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    const boxes = mg.map(([a, b, c, d]) => [cn(a), b, cn(c), d]);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [p1, q1] = [boxes[i], boxes[j]];
      assert.ok(!(p1[0] <= q1[2] && q1[0] <= p1[2] && p1[1] <= q1[3] && q1[1] <= p1[3]), `gộp ô chồng nhau ở ${e.entryName}`);
    }
  }
  assert.equal(zip.getEntries().filter((e) => /ctrlProp/.test(e.entryName)).length,
    new AdmZip(fx('mau-dntt-bentre.xlsx')).getEntries().filter((e) => /ctrlProp/.test(e.entryName)).length);
  const list = (await api('admin', 'GET', '/payables/dntt-templates')).body;
  assert.ok(list.some((t) => t.id === up.body.id && t.detected.length > 10));
});

test('chuẩn bị MST', async () => {
  await pool.query(`UPDATE companies SET tax_code = '0104835204' WHERE code = 'ICB'`);
});

test('phiếu ĐNTT của bên bán: đọc, khớp công ty theo MST, tạo khoản nợ & cập nhật STK', async () => {
  const r = await api('admin', 'POST', '/payables/seller-request/parse', { name: 'phieu.xlsx', content: fx('phieu-dntt-ben-ban.xlsx').toString('base64') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const x = r.body.parsed;
  assert.equal(x.buyer_tax_code, '0104835204');
  assert.equal(x.invoice_no, '33689');
  assert.equal(x.invoice_date, '2025-08-11');
  assert.equal(x.amount, 6890000);
  assert.equal(x.bank_account, '1220413217');
  assert.ok(r.body.company, 'khớp được công ty ICB theo MST');
  assert.ok(r.body.supplier, 'khớp được NCC An Phát theo tên');
  assert.equal(r.body.payable, null);
  const a = await api('admin', 'POST', '/payables/seller-request/apply', {
    company_id: r.body.company.id, supplier_id: r.body.supplier.id, seller_name: x.seller_name, bank_account: x.bank_account,
    bank_name: x.bank_name, invoice_no: x.invoice_no, invoice_date: x.invoice_date, amount: x.amount, description: 'Mua thiết bị',
  });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.created, true);
  // gửi lại lần 2 -> dùng khoản nợ đã có
  const again = await api('admin', 'POST', '/payables/seller-request/apply', {
    company_id: r.body.company.id, supplier_id: r.body.supplier.id, seller_name: x.seller_name, invoice_no: x.invoice_no, amount: x.amount, description: 'x',
  });
  assert.equal(again.body.created, false);
  assert.equal(again.body.payable_id, a.body.payable_id);
  const sup = (await pool.query('SELECT bank_account FROM suppliers WHERE id=$1', [r.body.supplier.id])).rows[0];
  assert.equal(sup.bank_account, '1220413217'); // cập nhật theo phiếu mới
});

test('lập ĐNTT từ chứng từ: tự gõ nội dung + nhiều tệp (ảnh, Excel, XML)', async () => {
  const typed = await api('admin', 'POST', '/payables/seller-request/parse', {
    text: 'An Phát đề nghị thanh toán HĐ 99001 ngày 05/11/2026 cho Indochina Build\nSố tiền 2.500.000đ\nSTK 1220413217 BIDV CN Hà Thành',
  });
  assert.equal(typed.status, 200, JSON.stringify(typed.body));
  assert.equal(typed.body.parsed.invoice_no, '99001');
  assert.equal(typed.body.parsed.amount, 2500000);
  assert.equal(typed.body.parsed.bank_name, 'BIDV - CN Hà Thành');
  assert.ok(typed.body.company && typed.body.supplier, 'khớp tên tắt công ty & NCC');
  assert.equal((await api('admin', 'POST', '/payables/seller-request/parse', {})).status, 400);

  const multi = await api('admin', 'POST', '/payables/seller-request/parse', {
    files: [
      { name: 'anh-chup.png', content: fx('anh-phieu-dntt.png').toString('base64') },
      { name: 'hoadon.xml', content: fx('hoadon-mau-1.xml').toString('base64') },
      { name: 'ghichu.docx', content: Buffer.from('abc').toString('base64') },
    ],
    text: 'Số tiền 1.000.000đ',
  });
  assert.equal(multi.status, 200, JSON.stringify(multi.body));
  assert.equal(multi.body.sources.length, 4);
  assert.equal(multi.body.parsed.amount, 1000000); // nội dung tự gõ được ưu tiên
  assert.equal(multi.body.parsed.invoice_no, '48430'); // từ XML (ưu tiên hơn ảnh)
  const img = multi.body.sources.find((s) => s.name === 'anh-chup.png');
  assert.ok(img.found >= 4 && /AN PH/i.test(img.text), 'đọc được chữ trong ảnh');

  // lưu kèm chứng từ
  const ap = await api('admin', 'POST', '/payables/seller-request/apply', {
    company_id: typed.body.company.id, supplier_id: typed.body.supplier.id, seller_name: 'An Phát', invoice_no: '99001',
    invoice_date: '2026-11-05', amount: 2500000, description: 'Mua vật tư',
    attachments: [{ name: 'anh-chup.png', content: fx('anh-phieu-dntt.png').toString('base64') }, { name: 'hd.xml', content: fx('hoadon-mau-1.xml').toString('base64') }],
  });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  const d = (await api('admin', 'GET', `/payables/${ap.body.payable_id}`)).body;
  assert.equal(d.attachments.length, 2);
  assert.equal(d.attachments[0].mime, 'image/png');
  const nv = await fetch(`${base}/payables/attachments/${d.attachments[0].id}`, { headers: { Authorization: `Bearer ${tokens.nv}` } });
  assert.equal(nv.status, 403); // nhân viên không xem được chứng từ công nợ
  const own = await fetch(`${base}/payables/attachments/${d.attachments[0].id}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
  assert.equal(own.headers.get('content-type'), 'image/png');
  assert.equal((await api('admin', 'POST', `/payables/${d.id}/attachments`, { files: [{ name: 'them.pdf', content: Buffer.from('%PDF-1.4 test').toString('base64') }] })).status, 201);
  assert.equal((await api('admin', 'GET', `/payables/${d.id}`)).body.attachments.length, 3);
});

test('ô tick Đã trả: không còn tính công nợ, bỏ tick thì tính lại', async () => {
  const before = (await api('admin', 'GET', '/payables/dashboard')).body.totals.remaining;
  const p = (await api('admin', 'GET', '/payables?q=99001')).body.items[0];
  assert.equal((await api('tgd', 'POST', `/payables/${p.id}/mark-paid`)).status, 403);
  assert.equal((await api('admin', 'POST', `/payables/${p.id}/mark-paid`)).status, 200);
  let x = (await api('admin', 'GET', `/payables/${p.id}`)).body;
  assert.equal(x.status, 'paid');
  const after = (await api('admin', 'GET', '/payables/dashboard')).body.totals.remaining;
  assert.equal(before - after, 2500000);
  assert.ok(!(await api('admin', 'GET', '/payables?status=open')).body.items.some((i) => i.id === p.id));
  assert.equal((await api('admin', 'POST', `/payables/${p.id}/mark-unpaid`)).status, 200);
  x = (await api('admin', 'GET', `/payables/${p.id}`)).body;
  assert.equal(x.status, 'unpaid');
  // khoản có thanh toán chi tiết thì không bỏ tick nhanh được
  await api('admin', 'POST', `/payables/${p.id}/payments`, { pay_date: '2026-11-10', amount: 2500000 });
  assert.equal((await api('admin', 'POST', `/payables/${p.id}/mark-unpaid`)).status, 400);
});

test('nhập hóa đơn PDF: tự thêm nhà cung cấp + khoản nợ + lưu PDF làm chứng từ', async () => {
  await pool.query(`DELETE FROM payables WHERE supplier_id IN (SELECT id FROM suppliers WHERE tax_code IN ('0104753865','0106869738-059'))`);
  await pool.query(`DELETE FROM suppliers WHERE tax_code IN ('0104753865','0106869738-059')`);
  const r = await api('admin', 'POST', '/payables/import-xml', { files: [
    { name: 'C23TVC111779.pdf', content: fx('hoadon-pdf-viettel.pdf').toString('base64') },
    { name: 'vnpt.pdf', content: fx('hoadon-pdf-vnpt.pdf').toString('base64') },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.created.length, 2, JSON.stringify(r.body));
  assert.equal(r.body.total_amount, 102934425 + 3600000);
  assert.ok(r.body.new_suppliers.includes('TỔNG CÔNG TY CỔ PHẦN CÔNG TRÌNH VIETTEL'));
  const sup = (await pool.query(`SELECT * FROM suppliers WHERE tax_code = '0104753865'`)).rows[0];
  assert.equal(sup.bank_name, 'Ngân hàng Quân đội MB');
  const p = (await api('admin', 'GET', '/payables?q=111779')).body.items[0];
  assert.equal(p.amount, 102934425);
  assert.equal(p.invoice_series, '1C23TVC');
  assert.equal(p.source, 'pdf');
  assert.match(p.description, /Camera cho Thuỷ điện Nậm Củm 3/);
  const d = (await api('admin', 'GET', `/payables/${p.id}`)).body;
  assert.equal(d.attachments.length, 1);
  assert.equal(d.attachments[0].mime, 'application/pdf');
  // nhập lại -> trùng
  const again = await api('admin', 'POST', '/payables/import-xml', { files: [{ name: 'a.pdf', content: fx('hoadon-pdf-viettel.pdf').toString('base64') }] });
  assert.equal(again.body.duplicate.length, 1);
});

test('lấy thông tin chuyển khoản từ Word / PDF', async () => {
  const r = await api('admin', 'POST', '/payables/seller-request/parse', { files: [{ name: 'dn.docx', content: fx('de-nghi-ben-ban.docx').toString('base64') }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.parsed.bank_account, '118601765868');
  assert.equal(r.body.parsed.seller_name, 'CÔNG TY TNHH DV VÀ TM ITSHOP LAI CHÂU');
  assert.equal(r.body.parsed.amount, 9145200);
  const p = await api('admin', 'POST', '/payables/seller-request/parse', { files: [{ name: 'hd.pdf', content: fx('hoadon-pdf-vnpt.pdf').toString('base64') }] });
  assert.equal(p.body.sources[0].type, 'Hóa đơn PDF');
  assert.equal(p.body.parsed.invoice_no, '94261');
  const old = await api('admin', 'POST', '/payables/seller-request/parse', { files: [{ name: 'cu.doc', content: Buffer.from('abcdef').toString('base64') }] });
  assert.match(old.body.sources[0].error, /Lưu thành \.docx/);
});

test('lập ĐNTT: chọn file mẫu trực tiếp + sửa thông tin chuyển khoản + lưu mẫu', async () => {
  const p = (await api('admin', 'GET', '/payables?q=111779')).body.items[0];
  const det = await api('admin', 'POST', '/payables/dntt-templates/detect', { file: fx('mau-dntt-bentre.xlsx').toString('base64'), file_name: 'mau.xlsx' });
  assert.equal(det.status, 200);
  assert.equal(det.body.sheet, 'TT CK (01AB)');
  const def = (await api('admin', 'GET', `/payables/${p.id}/dntt-defaults`)).body;
  const r = await api('admin', 'POST', `/payables/${p.id}/dntt`, {
    ...def, template_id: null, amount: 50000000, template_file: fx('mau-dntt-bentre.xlsx').toString('base64'), template_file_name: 'Mau ICB.xlsx',
    save_template: true, beneficiary: 'TỔNG CÔNG TY CỔ PHẦN CÔNG TRÌNH VIETTEL', bank_account: '0101 2345 6789', bank_name: 'MB - CN Ba Đình', update_supplier: true,
  });
  assert.equal(r.status, 200);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(r.body));
  const ws = wb.getWorksheet('TT CK (01AB)');
  assert.equal(ws.getCell('B9').value, 50000000);
  assert.equal(ws.getCell('C12').value, '010123456789');
  assert.equal(ws.getCell('E12').value, 'Ngân hàng: MB - CN Ba Đình');
  const sup = (await pool.query('SELECT bank_account, bank_name FROM suppliers WHERE id=$1', [p.supplier_id])).rows[0];
  assert.equal(sup.bank_account, '010123456789');
  const tpls = (await api('admin', 'GET', '/payables/dntt-templates')).body;
  assert.ok(tpls.some((t) => t.name === 'Mau ICB' && t.company_id === p.company_id));
  assert.equal((await api('admin', 'POST', '/payables/dntt-templates/detect', { file: 'xxxxxxxxxxxx', file_name: 'a.xls' })).status, 400);
});

test('xóa nhà cung cấp: báo số khoản nợ, xóa kèm khi xác nhận', async () => {
  const s = (await pool.query(`SELECT id FROM suppliers WHERE tax_code = '0106869738-059'`)).rows[0];
  const r1 = await api('admin', 'DELETE', `/payables/suppliers/${s.id}`);
  assert.equal(r1.status, 409);
  assert.equal(r1.body.payable_count, 1);
  assert.equal((await api('tgd', 'DELETE', `/payables/suppliers/${s.id}?force=1`)).status, 403);
  const r2 = await api('admin', 'DELETE', `/payables/suppliers/${s.id}?force=1`);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.deleted_payables, 1);
  assert.equal((await pool.query('SELECT 1 FROM suppliers WHERE id=$1', [s.id])).rows.length, 0);
  const n = await api('admin', 'POST', '/payables/suppliers', { code: 'TESTDEL', name: 'NCC xóa' });
  assert.equal((await api('admin', 'DELETE', `/payables/suppliers/${n.body.id}`)).status, 200);
});

test('công nợ riêng từng người: cùng hóa đơn mỗi người 1 bản, admin xem tất cả bằng X-Pay-All', async () => {
  const xml = fx('hoadon-mau-1.xml').toString('base64');
  const files = [{ name: 'own-test.xml', content: xml }];
  await pool.query(`UPDATE users SET module_perms = '{"payables":{"view":"own","edit":"own"}}' WHERE username = 'tp.cntt'`);
  tokens.tp = (await api(null, 'POST', '/auth/login', { username: 'tp.cntt', password: '123456' })).body.token;
  await pool.query(`UPDATE settings SET value='2026-01-01' WHERE key='payable_start_date'`);
  const a1 = await api('admin', 'POST', '/payables/import-xml', { files });
  const t1 = await api('tp', 'POST', '/payables/import-xml', { files });
  assert.equal(t1.status, 200, JSON.stringify(t1.body));
  const tpList = (await api('tp', 'GET', '/payables')).body.items;
  assert.ok(tpList.length >= 1, 'tp có bản riêng của hóa đơn');
  const tpIds = new Set(tpList.map((x) => x.id));
  const adm = (await api('admin', 'GET', '/payables')).body.items;
  assert.ok(!adm.some((x) => tpIds.has(x.id)), 'admin mặc định không thấy công nợ của tp');
  const all = (await api('admin', 'GET', '/payables', null, { 'X-Pay-All': '1' })).body.items;
  assert.ok(all.some((x) => tpIds.has(x.id)), 'admin bật Tất cả thì thấy');
  const fake = (await api('tp', 'GET', '/payables', null, { 'X-Pay-All': '1' })).body.items;
  assert.deepEqual(fake.map((x) => x.id).sort(), [...tpIds].sort(), 'người thường gửi X-Pay-All vẫn chỉ thấy của mình');
  // hóa đơn mới của tp không hiện trên dải cảnh báo của admin
  const al = (await api('admin', 'GET', '/payables/alerts')).body.invoices;
  assert.ok(!al.some((x) => tpIds.has(x.payable_id)));
  await pool.query('DELETE FROM payables WHERE id = ANY($1)', [[...tpIds]]);
  await pool.query(`UPDATE users SET module_perms = '{}' WHERE username = 'tp.cntt'`);
  void a1;
});
