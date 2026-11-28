/** Soạn văn bản chuẩn NĐ 30/2020/NĐ-CP (Office) */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const AdmZip = require('adm-zip');
const app = require('../src/index');
const { pool } = require('../src/db');
const nd = require('../src/lib/nd30');

let server; let base; let token;
async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const RAW = `TẬP ĐOÀN AMACCAO
CÔNG TY CỔ PHẦN TEST ND30
Số: 12/QĐ-TEST
CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc
Hà Nội, ngày 5 tháng 3 năm 2026
QUYẾT ĐỊNH
về việc bổ nhiệm trưởng phòng kỹ thuật
GIÁM ĐỐC CÔNG TY CỔ PHẦN TEST ND30
căn cứ Luật Doanh nghiệp ngày 17 tháng 6 năm 2020 ;
Căn cứ Điều lệ Công ty
Xét đề nghị của Trưởng phòng Hành chính nhân sự
QUYẾT ĐỊNH:
Điều 1: Bổ nhiệm ông Nguyễn Văn A giữ chức vụ Trưởng phòng Kỹ thuật.
Điều 2. Quyết định này có hiệu lực từ ngày ký. Các ông có tên tại Điều 1 chịu trách nhiệm thi hành quyết định này
Nơi nhận:
- Như Điều 2
- Lưu VT, HCNS
KT. GIÁM ĐỐC
PHÓ GIÁM ĐỐC
Trần Văn B`;

test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await api('POST', '/auth/login', { username: 'admin', password: 'Admin@123' })).body.token;
});
test.after(async () => { await pool.query(`DELETE FROM office_docs WHERE subject LIKE '%ND30 TEST%'`); server.close(); await pool.end(); });

test('Chuẩn hóa nội dung thô theo NĐ 30', () => {
  const s = nd.normalize(RAW);
  assert.equal(s.kind, 'decision'); assert.equal(s.parent_org, 'TẬP ĐOÀN AMACCAO'); assert.equal(s.org, 'CÔNG TY CỔ PHẦN TEST ND30');
  assert.equal(s.number, '12'); assert.equal(s.symbol, 'QĐ-TEST'); assert.equal(s.date, '2026-03-05');
  assert.equal(s.subject, 'Về việc bổ nhiệm trưởng phòng kỹ thuật');
  assert.deepEqual(s.bases, ['Căn cứ Luật Doanh nghiệp ngày 17 tháng 6 năm 2020;', 'Căn cứ Điều lệ Công ty;']);
  assert.equal(s.proposal, 'Xét đề nghị của Trưởng phòng Hành chính nhân sự.');
  assert.equal(s.articles.length, 2); assert.match(s.articles[1], /thi hành Quyết định này\.\/\.$/);
  assert.deepEqual(s.recipients, ['- Như Điều 2;', '- Lưu: VT, HCNS.']);
  assert.equal(s.sign_mode, 'KT.'); assert.equal(s.sign_authority, 'GIÁM ĐỐC'); assert.equal(s.signer_title, 'PHÓ GIÁM ĐỐC'); assert.equal(s.signer_name, 'Trần Văn B');
  assert.deepEqual(nd.check(s), []);
  assert.equal(nd.dateLine('Hà Nội', '2026-02-05'), 'Hà Nội, ngày 05 tháng 02 năm 2026');
  assert.equal(nd.dateLine('Hà Nội', '2026-11-23'), 'Hà Nội, ngày 23 tháng 11 năm 2026');
  const errs = nd.check(nd.tidy({ kind: 'decision', org: '', subject: '', bases: [], articles: [], recipients: [] }));
  assert.ok(errs.filter((x) => x.lvl === 'error').length >= 5);
});

test('API: mặc định, kiểm tra, Word, đọc lại file, lưu vào sổ', async () => {
  let r = await api('GET', '/office/nd30/defaults?kind=decision');
  assert.equal(r.status, 200); assert.ok(r.body.number && r.body.symbol);
  r = await api('POST', '/office/nd30/normalize', { text: RAW });
  assert.equal(r.status, 200); const spec = { ...r.body.spec, subject: 'Về việc ND30 TEST bổ nhiệm' };
  r = await api('POST', '/office/nd30/docx', spec);
  assert.equal(r.status, 200);
  const zip = new AdmZip(r.body); const xml = zip.readAsText('word/document.xml');
  assert.match(xml, /CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM/); assert.match(xml, /Độc lập - Tự do - Hạnh phúc/); assert.match(xml, /w:left="1701"/); assert.match(zip.readAsText('word/styles.xml'), /Times New Roman/);
  r = await api('POST', '/office/nd30/extract', { file: r.body.toString('base64'), file_name: 'qd.docx' });
  assert.equal(r.status, 200); assert.match(r.body.text, /Điều 1\./);
  const again = nd.normalize(r.body.text);
  assert.equal(again.articles.length, 2); assert.equal(again.signer_name, 'Trần Văn B');
  r = await api('POST', '/office/nd30/save', { spec, status: 'draft' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const doc = (await api('GET', `/office/docs/${r.body.id}`)).body;
  assert.equal(doc.kind, 'decision'); assert.equal(doc.files.length, 1); assert.match(doc.files[0].file_name, /\.docx$/);
});
