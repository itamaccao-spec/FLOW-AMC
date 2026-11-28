/** Work+: hợp đồng mua / bán – mẫu, review, duyệt nhiều cấp, phân quyền */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const AdmZip = require('adm-zip');
const app = require('../src/index');
const { pool } = require('../src/db');
let server; let base; const tok = {}; const me = {};
async function api(who, path, method = 'GET', body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const docx = (text) => { const z = new AdmZip(); z.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>')); z.addFile('word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`)); return z.toBuffer(); };
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['tp', 'tp.cntt', '123456'], ['vh', 'nv.vh1', '123456'], ['tgd', 'tgd', '123456']]) {
    tok[k] = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
    me[k] = (await api(k, '/auth/me')).body;
  }
});
test.after(async () => { await pool.query('DELETE FROM biz_contracts'); await pool.query('DELETE FROM biz_contract_templates'); await pool.query('DELETE FROM biz_approval_flows'); server.close(); await pool.end(); });

test('Soạn hợp đồng theo mẫu → review → duyệt 2 cấp → ký; phân quyền xem / sửa / xoá', async () => {
  assert.equal((await api('nv', '/biz-contracts/meta')).body.can_manage, false);
  // mẫu chữ (dán vào)
  const tpl = await api('nv', '/biz-contracts/templates', 'POST', { name: 'Mẫu mua hàng', kind: 'buy', content: 'HỢP ĐỒNG MUA BÁN Số {{so_hd}}\nBên mua: {{ben_mua_ten}} – MST {{ben_mua_mst}}\nBên bán: {{ben_ban_ten}}\nGiá trị: {{tong_tien}} đồng ({{tong_tien_bang_chu}})\nThanh toán: {{thanh_toan}}' });
  assert.equal(tpl.status, 201, JSON.stringify(tpl.body));
  // quy trình chỉ người quản lý tạo được
  assert.equal((await api('nv', '/biz-contracts/flows', 'POST', { name: 'x', steps: [{ name: 'a', approver_ids: [me.tp.id] }] })).status, 403);
  const flow = await api('admin', '/biz-contracts/flows', 'POST', { name: 'Mua hàng ≥ 0', kind: 'buy', steps: [{ name: 'Trưởng phòng', approver_ids: [me.tp.id] }, { name: 'Tổng Giám đốc', approver_ids: [me.tgd.id] }] });
  assert.equal(flow.status, 201);
  // tạo hợp đồng + mời người tham gia
  const c = await api('nv', '/biz-contracts', 'POST', { kind: 'buy', title: 'Mua máy chủ Dell', code: '15/2026/HĐMB', partner: { name: 'Công ty ABC', tax_code: '0101234567' }, value: 100000000, vat_rate: 10, terms: { thanh_toan: '50% khi ký' }, template_id: tpl.body.id, members: [{ user_id: me.tp.id, role: 'reviewer' }, { user_id: me.admin.id, role: 'viewer' }] });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;
  let d = (await api('nv', `/biz-contracts/${id}`)).body;
  assert.match(d.body, /Số 15\/2026\/HĐMB/); assert.match(d.body, /Bên bán: Công ty ABC/); assert.match(d.body, /110\.000\.000/); assert.match(d.body, /Một trăm mười triệu/i); assert.match(d.body, /50% khi ký/);
  assert.equal((await api('vh', `/biz-contracts/${id}`)).status, 404, 'người ngoài không xem được');
  assert.equal((await api('tp', `/biz-contracts/${id}`)).body.perms.edit, false, 'reviewer không sửa được');
  // tải file Word
  const f = await api('nv', `/biz-contracts/${id}/file`);
  assert.equal(f.status, 200); assert.ok(new AdmZip(f.body).getEntry('word/document.xml').getData().toString().includes('Công ty ABC'));
  // review & góp ý
  assert.equal((await api('nv', `/biz-contracts/${id}/review`, 'POST', {})).status, 200);
  assert.equal((await api('tp', `/biz-contracts/${id}/comments`, 'POST', { body: 'Sửa thanh toán 30%', quote: '50% khi ký' })).status, 201);
  const sub1 = await api('nv', `/biz-contracts/${id}/submit`, 'POST', { flow_id: flow.body.id });
  assert.equal(sub1.status, 409, 'còn góp ý chưa xử lý');
  // sửa → trộn lại
  const upd = { kind: 'buy', title: 'Mua máy chủ Dell', code: '15/2026/HĐMB', partner: { name: 'Công ty ABC', tax_code: '0101234567' }, value: 100000000, vat_rate: 10, terms: { thanh_toan: '30% khi ký' }, template_id: tpl.body.id };
  assert.equal((await api('nv', `/biz-contracts/${id}?regenerate=1`, 'PUT', upd)).status, 200);
  d = (await api('nv', `/biz-contracts/${id}`)).body;
  assert.match(d.body, /30% khi ký/);
  await api('nv', `/biz-contracts/comments/${d.comments[0].id}`, 'PUT', { resolved: true });
  assert.equal((await api('nv', `/biz-contracts/${id}/submit`, 'POST', { flow_id: flow.body.id })).status, 200);
  assert.equal((await api('nv', `/biz-contracts/${id}?regenerate=1`, 'PUT', upd)).status, 403, 'đang trình duyệt không sửa');
  assert.equal((await api('tgd', `/biz-contracts/${id}/decide`, 'POST', { decision: 'approve' })).status, 403, 'chưa tới cấp TGĐ');
  assert.equal((await api('tp', '/biz-contracts/counts')).body.approve, 1);
  assert.equal((await api('tp', `/biz-contracts/${id}/decide`, 'POST', { decision: 'approve', note: 'OK' })).body.status, 'approving');
  assert.equal((await api('tgd', `/biz-contracts/${id}/decide`, 'POST', { decision: 'reject' })).status, 400, 'trả lại phải có lý do');
  assert.equal((await api('tgd', `/biz-contracts/${id}/decide`, 'POST', { decision: 'approve' })).body.status, 'approved');
  assert.equal((await api('nv', `/biz-contracts/${id}/status`, 'POST', { status: 'signed' })).status, 200);
  d = (await api('nv', `/biz-contracts/${id}`)).body;
  assert.equal(d.status, 'signed'); assert.ok(d.events.some((e) => e.action === 'approve' && e.step_name === 'Tổng Giám đốc'));
  assert.equal((await api('nv', `/biz-contracts/${id}`, 'DELETE')).status, 403, 'đã ký thì người soạn không xoá');
  assert.equal((await api('admin', `/biz-contracts/${id}`, 'DELETE')).status, 200, 'quản trị xoá được');
  // danh sách
  assert.equal((await api('vh', '/biz-contracts')).body.length, 0);
});

test('Mẫu Word có {{trường}}: trộn ra file hợp đồng', async () => {
  const t = await api('nv', '/biz-contracts/templates', 'POST', { name: 'Mẫu bán Word', kind: 'sell', file_name: 'mau-ban.docx', file: docx('Bên mua: {{ben_mua_ten}} – Tổng {{tong_tien}}').toString('base64') });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const c = await api('nv', '/biz-contracts', 'POST', { kind: 'sell', title: 'Bán điện', partner: { name: 'EVN Hà Nội' }, value: 2000000, vat_rate: 8, template_id: t.body.id });
  const d = (await api('nv', `/biz-contracts/${c.body.id}`)).body;
  assert.ok(d.has_file); assert.match(d.body, /Bên mua: EVN Hà Nội – Tổng 2\.160\.000/);
});
