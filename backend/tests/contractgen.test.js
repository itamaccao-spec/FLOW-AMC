/** Tạo hợp đồng lao động hàng loạt từ mẫu Word */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const AdmZip = require('adm-zip');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base; let token;
async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const docText = (buf) => { const x = new AdmZip(buf).readAsText('word/document.xml'); return [...x.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join(''); };
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Admin@123' }) });
  token = (await r.json()).token;
  await pool.query(`DELETE FROM contract_doc_templates WHERE name LIKE '%mau%' OR name LIKE '%HĐ%' OR name LIKE '%hd%'`);
});
test.after(async () => { await pool.query(`DELETE FROM contract_doc_templates`); server.close(); await pool.end(); });

test('Mẫu .doc đã điền sẵn -> tự chèn trường; mẫu MERGEFIELD; sinh HĐ hàng loạt + lưu hồ sơ', async () => {
  const up = await api('POST', '/hrm/contract-gen/templates', { files: [
    { name: 'hdtv-mau.doc', data: fs.readFileSync(__dirname + '/fixtures/hdtv-mau.doc').toString('base64') },
    { name: 'hdld-mergefield.docx', data: fs.readFileSync(__dirname + '/fixtures/hdld-mergefield.docx').toString('base64') },
  ] });
  assert.equal(up.status, 201, JSON.stringify(up.body).slice(0, 300));
  const [tv, ld] = up.body;
  for (const k of ['ho_ten', 'so_cccd', 'ngay_sinh', 'thuong_tru', 'luong_co_ban', 'tu_ngay', 'den_ngay', 'nguoi_dai_dien', 'cong_ty']) assert.ok(tv.fields.includes(k), `HĐTV thiếu ${k}`);
  assert.equal(tv.samples.ho_ten, 'Phan Thị Nhiên');
  for (const k of ['ho_ten', 'so_cccd', 'ngay_cap_cccd', 'noi_cap_cccd', 'chuc_danh', 'stt']) assert.ok(ld.fields.includes(k), `HĐLĐ thiếu ${k}`);
  // dán thông tin
  const parsed = await api('POST', '/hrm/contract-gen/parse', { text: 'Họ tên\tSố CCCD\tNgày sinh\tChức danh\tMức lương\nTrần Văn Dán\t001090123456\t01/02/1990\tThợ điện\t9000000\nLê Thị Hai\t001190654321\t03/04/1995\tKế toán\t11000000' });
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body));
  assert.equal(parsed.body.length, 2); assert.equal(parsed.body[0].values.ho_ten, 'Trần Văn Dán'); assert.equal(parsed.body[0].values.luong_co_ban, '9000000');
  const nv = (await pool.query(`SELECT id, company_id FROM users WHERE username='nv.cntt1'`)).rows[0];
  const before = (await pool.query('SELECT COUNT(*)::int n FROM employee_contracts WHERE user_id=$1', [nv.id])).rows[0].n;
  const g = await api('POST', '/hrm/contract-gen/generate', { template_id: tv.id, save: true,
    common: { company_id: nv.company_id, ngay_ky: '2026-11-20', tu_ngay: '2026-11-20', months: 2, luong_co_ban: 8000000, nguoi_dai_dien: 'NGUYỄN VĂN GIÁM ĐỐC', chuc_vu_dai_dien: 'Tổng giám đốc', ma_cong_ty: 'AMC' },
    people: [{ user_id: nv.id, values: { chuc_danh: 'Kỹ sư' } }, ...parsed.body] });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.equal(g.body.count, 3); assert.equal(g.body.saved, 1); assert.equal(g.body.not_saved.length, 2);
  const zipBuf = (await api('GET', `/hrm/contract-gen/download/${g.body.token}`)).body;
  const z = new AdmZip(zipBuf);
  assert.equal(z.getEntries().length, 3);
  const t2 = docText(z.getEntries().find((e) => e.entryName.includes('Trần Văn Dán')).getData());
  assert.match(t2, /Trần Văn Dán/); assert.match(t2, /001090123456/); assert.match(t2, /9\.000\.000/); assert.match(t2, /Chín triệu đồng/);
  assert.match(t2, /20\/11\/2026/); assert.match(t2, /19\/01\/2027/); assert.match(t2, /NGUYỄN VĂN GIÁM ĐỐC/); assert.match(t2, /\/2026\/HĐTV-AMC/);
  assert.doesNotMatch(t2, /Phan Thị Nhiên|PHẠM TRUNG KIÊN|001164044396/);
  const after = (await pool.query('SELECT contract_no FROM employee_contracts WHERE user_id=$1 ORDER BY id DESC', [nv.id])).rows;
  assert.equal(after.length, before + 1); assert.match(after[0].contract_no, /\/2026\/HĐTV-AMC$/);
  // mẫu trộn thư
  const g2 = await api('POST', '/hrm/contract-gen/generate', { template_id: ld.id, common: { ngay_ky: '2026-11-20' }, people: [parsed.body[1]] });
  const one = (await api('GET', `/hrm/contract-gen/download/${g2.body.token}`)).body;
  const t3 = docText(one);
  assert.match(t3, /Lê Thị Hai/); assert.doesNotMatch(t3, /HỌ_VÀ_TÊN|MERGEFIELD/);
  const rep = (await pool.query('SELECT representative FROM companies WHERE id=$1', [nv.company_id])).rows[0];
  assert.equal(rep.representative, 'NGUYỄN VĂN GIÁM ĐỐC');
  await pool.query(`DELETE FROM employee_contracts WHERE user_id=$1 AND contract_no LIKE '%HĐTV-AMC'`, [nv.id]);
});

test('Trộn thư từ file Excel tổng hợp nhân sự: ghép cột theo tên trường Word, tạo HĐ, đồng bộ hồ sơ', async () => {
  const XLSX = require('xlsx');
  // file Excel kiểu "TỔNG HỢP NHÂN SỰ": tiêu đề nhiều dòng, ngày lưu dạng số, cột "bằng chữ" lỗi #NAME? (hàm VND của add-in)
  const ws = XLSX.utils.aoa_to_sheet([
    ['STT', 'HỌ VÀ TÊN', 'GIỚI TÍNH', 'NGÀY SINH', 'HỘ KHẨU THƯỜNG TRÚ', 'SỐ CMT', 'NGÀY CẤP', 'NƠI CẤP', 'VỊ TRÍ\n(nhân viên/ phó phòng,…)', 'PHÒNG BAN', 'ĐỊA ĐIỂM LÀM VIỆC', 'MÃ CÔNG TY', 'TÊN ĐƠN VỊ', 'ĐỊA CHỈ', 'MÃ SỐ THUẾ', 'TÊN NGƯỜI KÝ HĐ', 'THẨM QUYỀN KÝ QUYẾT ĐỊNH', 'CHỨC DANH', 'Các khoản bổ sung', 'Các khoản bổ sung bằng chữ'],
    [1, 'Trần Excel Một', 'Ông', 33000, 'Hà Nội', '001090777001', '15/03/2021', 'Cục CS QLHC về TTXH', 'Kỹ sư', 'Phòng Kỹ thuật', 'Văn phòng', 'TST', 'CÔNG TY TEST EXCEL', 'Số 1 Test', '0100000001', 'NGUYỄN KÝ', 'TỔNG GIÁM ĐỐC', 'Kỹ sư', 2500000, ''],
    [2, 'Lê Excel Hai', 'Bà', '20/10/1995', 'Hải Phòng', '001195777002', '', '', 'Kế toán', 'Phòng Kế toán', 'Văn phòng', 'TST', 'CÔNG TY TEST EXCEL', 'Số 1 Test', '0100000001', 'NGUYỄN KÝ', 'TỔNG GIÁM ĐỐC', 'Kế toán', 0, ''],
  ]);
  ws.T2 = { t: 'e', v: 29, f: '[1]!vnd(S2)', w: '#NAME?' };
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Mã đơn vị']]), 'Mã Công ty'); XLSX.utils.book_append_sheet(wb, ws, 'Nhân sự');
  const xbuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const up = await api('POST', '/hrm/contract-gen/excel', { name: 'TONG HOP NHAN SU.xlsx', data: xbuf.toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.source.sheet, 'Nhân sự'); assert.equal(up.body.people.length, 2);
  assert.equal(up.body.people[0].ngay_sinh, '07/05/1990'); // số 33000 → ngày
  const nv = (await pool.query(`SELECT id FROM users WHERE username='nv.cntt1'`)).rows[0];
  const oldCode = (await pool.query('SELECT employee_code FROM users WHERE id=$1', [nv.id])).rows[0].employee_code;
  await pool.query(`UPDATE users SET employee_code='001090777001' WHERE id=$1`, [nv.id]);
  const oldP = (await pool.query('SELECT birth_date, id_number, permanent_address FROM employee_profiles WHERE user_id=$1', [nv.id])).rows[0] || null;
  await pool.query('UPDATE employee_profiles SET birth_date=NULL, id_number=NULL, permanent_address=NULL WHERE user_id=$1', [nv.id]);
  const tpl = await api('POST', '/hrm/contract-gen/templates', { files: [{ name: 'hdld-mergefield.docx', data: fs.readFileSync(__dirname + '/fixtures/hdld-mergefield.docx').toString('base64') }] });
  const tid = tpl.body[0].id;
  const m = await api('GET', `/hrm/contract-gen/excel/match/${tid}`);
  assert.equal(m.status, 200); assert.ok(m.body.merge);
  const col = Object.fromEntries(m.body.fields.map((f) => [f.field, f.column]));
  assert.equal(col['HỌ_VÀ_TÊN'], 'HỌ VÀ TÊN'); assert.equal(col['SỐ_CMT'], 'SỐ CMT'); assert.equal(col['Các_khoản_bổ_sung_bằng_chữ'], 'Các khoản bổ sung bằng chữ');
  const rows = up.body.people.map((p) => p.row);
  const g = await api('POST', '/hrm/contract-gen/excel/generate', { template_id: tid, rows, save: true });
  assert.equal(g.status, 200, JSON.stringify(g.body)); assert.equal(g.body.count, 2); assert.equal(g.body.saved, 1);
  const z = new AdmZip((await api('GET', `/hrm/contract-gen/download/${g.body.token}`)).body);
  const t1 = docText(z.getEntries().find((e) => e.entryName.includes('Trần Excel Một')).getData());
  assert.match(t1, /Trần Excel Một/); assert.match(t1, /001090777001/); assert.match(t1, /07\/05\/1990/); assert.match(t1, /CÔNG TY TEST EXCEL/);
  assert.match(t1, /Hai triệu năm trăm nghìn đồng/); // tự đọc số bằng chữ thay cho #NAME?
  assert.doesNotMatch(t1, /MERGEFIELD|«|#NAME/);
  // đồng bộ hồ sơ
  const pv = await api('POST', '/hrm/contract-gen/excel/sync', { apply: false });
  assert.equal(pv.status, 200); assert.equal(pv.body.matched, 1);
  const ap = await api('POST', '/hrm/contract-gen/excel/sync', { apply: true, fields: ['birth_date', 'id_number', 'permanent_address'] });
  assert.equal(ap.body.updated, 1);
  const p = (await pool.query('SELECT birth_date, id_number, permanent_address FROM employee_profiles WHERE user_id=$1', [nv.id])).rows[0];
  assert.equal(p.birth_date, '1990-05-07'); assert.equal(p.id_number, '001090777001'); assert.equal(p.permanent_address, 'Hà Nội');
  await pool.query('UPDATE users SET employee_code=$2 WHERE id=$1', [nv.id, oldCode]);
  if (oldP) await pool.query('UPDATE employee_profiles SET birth_date=$2, id_number=$3, permanent_address=$4 WHERE user_id=$1', [nv.id, oldP.birth_date, oldP.id_number, oldP.permanent_address]);
  await pool.query('DELETE FROM contract_doc_templates WHERE id=$1', [tid]);
});
