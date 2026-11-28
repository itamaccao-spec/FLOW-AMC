// Theo dõi tài khoản AI: đọc hóa đơn, tài khoản + người dùng, báo cáo chia chi phí, xuất bảng kê đúng mẫu
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const app = require('../src/index');
const { pool } = require('../src/db');
const { parseAiInvoice, vndOf } = require('../src/lib/aiInvoice');

let server; let base; const tokens = {}; const me = {};
async function api(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const clean = async () => { await pool.query(`DELETE FROM ai_invoices WHERE note LIKE 'TEST%' OR doc_no LIKE 'TEST%' OR source = 'excel'`); await pool.query(`DELETE FROM ai_accounts WHERE note LIKE 'TEST%'`); };
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  await clean();
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456']]) {
    tokens[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
    me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
});
test.after(async () => { await clean(); server.close(); await pool.end(); });

test('Đọc biên lai Anthropic / OpenAI', () => {
  const a = parseAiInvoice(`Receipt from Anthropic, PBC
Invoice number SRGSJVCN-0001
Receipt number 2347-8430-3650
Date paid November 4, 2026
Payment method Mastercard - 7859
Bill to congty@gmail.com
Team plan - Standard seat Nov 4 – Dec 4, 2026
Qty 6 $25.00 $150.00
Subtotal $150.00
VAT - Vietnam (10% on $166.67) $16.67
Total $166.67
Amount paid $166.67`);
  assert.equal(a.tool, 'Claude'); assert.equal(a.pay_date, '2026-11-04'); assert.equal(a.currency, 'USD');
  assert.equal(a.qty, 6); assert.equal(a.unit_price, 25); assert.equal(a.tax, 16.67); assert.equal(a.total, 166.67);
  assert.match(a.doc_no, /SRGSJVCN-0001/); assert.match(a.doc_no, /2347-8430-3650/);
  assert.equal(a.period_from, '2026-11-04'); assert.equal(a.period_to, '2026-12-04'); assert.equal(a.account_email, 'congty@gmail.com'); assert.equal(a.card, 'Mastercard 7859');
  const o = parseAiInvoice('OpenAI OpCo, LLC\nInvoice number XRL2BQMS-0001\nDate of issue 06/11/2026\nChatGPT Plus Subscription\nSubtotal 475.000 ₫\nVAT (10%) 47.500 ₫\nTotal 522.500 ₫');
  assert.equal(o.tool, 'ChatGPT'); assert.equal(o.currency, 'VND'); assert.equal(o.unit_price, 475000); assert.equal(o.tax, 47500); assert.equal(o.total, 522500); assert.equal(o.pay_date, '2026-11-06');
});

test('Tài khoản AI, hóa đơn, chia chi phí theo người dùng, xuất bảng kê đúng mẫu', async () => {
  const c1 = me.nv.company_id;
  let r = await api('admin', 'POST', '/ai-tools/accounts', { tool: 'Claude', vendor: 'Anthropic, PBC', plan: 'Team plan – Standard', login_email: 'team@test.vn', seats: 6, tax_mode: 'gross', company_id: c1, note: 'TEST',
    members: [{ user_id: me.nv.id }, { user_name: 'Cộng tác viên A', company_id: c1 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body)); const acc = r.body.id;
  // nhập Excel đúng mẫu -> xem trước 5 dòng -> lưu
  const tpl = fs.readFileSync(path.join(__dirname, '../data/mau-bang-ke-ai.xlsx')).toString('base64');
  r = await api('admin', 'POST', '/ai-tools/invoices/import-excel', { content: tpl });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.length, 5);
  assert.equal(r.body[0].tool, 'Claude'); assert.equal(r.body[0].tax_mode, 'gross'); assert.ok(r.body[0].account_id && /Claude/.test(r.body[0].matched), 'tự khớp tài khoản Claude'); r.body[0].account_id = acc;
  assert.equal(r.body[2].currency, 'VND'); assert.equal(r.body[4].tax_rate, 0.06);
  const items = r.body.map((x, i) => ({ ...x, company_id: c1, account_id: i === 0 ? acc : null }));
  r = await api('admin', 'POST', '/ai-tools/invoices/batch', { items });
  assert.equal(r.body.created, 5, JSON.stringify(r.body));
  assert.equal((await api('admin', 'POST', '/ai-tools/invoices/batch', { items })).body.duplicate, 5, 'không nhập trùng');
  const list = (await api('admin', 'GET', '/ai-tools/invoices?from=2026-11-01&to=2026-11-30&company_id=' + c1)).body;
  const mine = list.items.filter((x) => x.source === 'excel');
  assert.equal(mine.reduce((s, x) => s + x.vnd, 0), 5719821, 'tổng VNĐ khớp mẫu');
  assert.match(mine.find((x) => x.tool === 'Claude' && Number(x.qty) === 6).users, /Cộng tác viên A/);
  // báo cáo: hóa đơn Team 6 chỗ chia 6 phần, 2 người được gán, 4 chỗ trống
  const rep = (await api('admin', 'GET', '/ai-tools/report?from=2026-11-01&to=2026-11-30&company_id=' + c1)).body;
  const team = rep.items.filter((x) => x.invoice_id === mine.find((y) => Number(y.qty) === 6).id);
  assert.equal(team.length, 3); assert.equal(team.reduce((s, x) => s + x.vnd, 0), 4416755);
  assert.ok(rep.by_tool.find((x) => x.label === 'Claude') && rep.by_user.find((x) => x.label === me.nv.full_name));
  // xuất bảng kê
  const x = await api('admin', 'GET', `/ai-tools/export?from=2026-11-01&to=2026-11-30&company_id=${c1}&rate=26500&place=TP.%20H%E1%BB%93%20Ch%C3%AD%20Minh`);
  assert.equal(x.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A10').value, 'STT'); assert.equal(ws.getCell('D8').value, 26500);
  assert.match(ws.getCell('I3').value, /^TP\. Hồ Chí Minh, ngày/);
  const tr = [...Array(40).keys()].map((i) => i + 11).find((rr) => ws.getCell(`A${rr}`).value === 'TỔNG CỘNG (VNĐ)');
  assert.ok(tr >= 16); assert.match(ws.getCell(`M${tr}`).value.formula, /^SUM\(M11:M/);
  assert.match(ws.getCell(`A${tr + 1}`).value, /Năm triệu bảy trăm mười chín nghìn tám trăm hai mươi mốt đồng/);
  assert.match(ws.getCell('K11').value.formula, /\/\(1-J11\)/); assert.equal(ws.getCell('M11').value.formula, 'IF(F11="USD",ROUND(L11*$D$8,0),ROUND(L11,0))');
  // tích chọn hóa đơn -> chỉ xuất các hóa đơn đã chọn
  const two = mine.slice(0, 2).map((y) => y.id);
  const xs = await api('admin', 'GET', `/ai-tools/export?ids=${two.join(',')}&co=${c1}&rate=26500`);
  assert.equal(xs.status, 200);
  const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(xs.body);
  const ws2 = wb2.worksheets[0];
  const tr2 = [...Array(40).keys()].map((i) => i + 11).find((rr) => ws2.getCell(`A${rr}`).value === 'TỔNG CỘNG (VNĐ)');
  assert.equal(tr2 - 11, 2, 'chỉ 2 dòng đã chọn');
  // người dùng ghi trên hóa đơn: gõ tên / chọn nhân viên -> tính trọn cho người đó
  const ds = mine.find((y) => y.tool === 'DeepSeek'); const gpt = mine.find((y) => y.tool === 'ChatGPT');
  assert.equal((await api('admin', 'PUT', `/ai-tools/invoices/${ds.id}/user`, { user_name: 'Anh Hùng kế toán' })).status, 200);
  assert.equal((await api('admin', 'PUT', `/ai-tools/invoices/${gpt.id}/user`, { user_id: me.nv.id, user_name: 'bỏ qua' })).status, 200);
  const l2 = (await api('admin', 'GET', '/ai-tools/invoices?from=2026-11-01&to=2026-11-30&company_id=' + c1)).body.items;
  assert.equal(l2.find((y) => y.id === ds.id).inv_user, 'Anh Hùng kế toán');
  assert.equal(l2.find((y) => y.id === gpt.id).inv_user, me.nv.full_name); assert.equal(l2.find((y) => y.id === gpt.id).user_name, null);
  const rep2 = (await api('admin', 'GET', '/ai-tools/report?from=2026-11-01&to=2026-11-30&company_id=' + c1)).body;
  const a1 = rep2.items.filter((y) => y.invoice_id === ds.id);
  assert.equal(a1.length, 1); assert.equal(a1[0].user, 'Anh Hùng kế toán'); assert.equal(a1[0].vnd, ds.vnd);
  assert.equal(rep2.items.find((y) => y.invoice_id === gpt.id).company_id, me.nv.company_id);
  // đính kèm / xem / gỡ file hóa đơn gốc
  const pdf = Buffer.from('%PDF-1.4 TEST hoa don').toString('base64');
  assert.equal((await api('admin', 'PUT', `/ai-tools/invoices/${ds.id}/file`, { name: 'bien-lai.exe', content: pdf })).status, 400);
  assert.equal((await api('admin', 'PUT', `/ai-tools/invoices/${ds.id}/file`, { name: 'bien-lai.pdf', content: pdf })).status, 200);
  let fl = await api('admin', 'GET', `/ai-tools/invoices/${ds.id}/file`);
  assert.equal(fl.status, 200); assert.match(fl.body.toString(), /TEST hoa don/);
  assert.equal((await api('admin', 'GET', '/ai-tools/invoices?q=DeepSeek')).body.items.find((y) => y.id === ds.id).has_file, true);
  assert.equal((await api('admin', 'DELETE', `/ai-tools/invoices/${ds.id}/file`)).status, 200);
  assert.equal((await api('admin', 'GET', `/ai-tools/invoices/${ds.id}/file`)).status, 404);
  // lưu hóa đơn kèm file khi tải lên (xem trước -> lưu)
  r = await api('admin', 'POST', '/ai-tools/invoices/batch', { items: [{ tool: 'Cursor', pay_date: '2026-11-10', doc_no: 'TEST-F1', company_id: c1, qty: 1, unit_price: 20, user_name: 'CTV B', file: { name: 'cursor.pdf', content: pdf } }] });
  assert.equal(r.body.created, 1, JSON.stringify(r.body));
  const cf = (await api('admin', 'GET', '/ai-tools/invoices?q=TEST-F1')).body.items[0];
  assert.equal(cf.has_file, true); assert.equal(cf.file_name, 'cursor.pdf'); assert.equal(cf.inv_user, 'CTV B');
  // quyền: nhân viên không có Công nợ
  assert.equal((await api('nv', 'GET', '/ai-tools/invoices')).status, 403);
  assert.equal(vndOf({ qty: 1, unit_price: 2, tax_rate: 0.06, tax_mode: 'net', currency: 'USD' }, 26500), 56180);
});
