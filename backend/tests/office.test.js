/** Office: công văn đến / đi, thông báo, quyết định, kho mẫu, thống kê */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/index');
const { pool } = require('../src/db');

let server; let base; const tokens = {}; const me = {};
async function api(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, u, p] of [['admin', 'admin', 'Admin@123'], ['nv', 'nv.cntt1', '123456'], ['nvx', 'nv.vh1', '123456']]) {
    tokens[k] = (await api(null, 'POST', '/auth/login', { username: u, password: p })).body.token;
    me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
  await pool.query(`DELETE FROM office_docs WHERE subject LIKE 'OFT:%'`);
  await pool.query(`DELETE FROM office_templates WHERE name LIKE 'OFT:%'`);
});
test.after(async () => {
  await pool.query(`DELETE FROM office_docs WHERE subject LIKE 'OFT:%'`);
  await pool.query(`DELETE FROM office_templates WHERE name LIKE 'OFT:%'`);
  server.close(); await pool.end();
});

test('Công văn đi tự đánh số, đính kèm, phạm vi xem, thống kê tuần/tháng/năm, kho mẫu', async () => {
  const nx = await api('nv', 'GET', `/office/next-no?kind=outgoing&company_id=${me.nv.company_id}&date=2026-11-19`);
  assert.equal(nx.status, 200); assert.match(nx.body.doc_no, /^\d+\/2026\/CV/);
  const tpl = await api('admin', 'POST', '/office/templates', { items: [{ kind: 'outgoing', name: 'OFT: Mẫu công văn', file_name: 'mau.docx', data: Buffer.from('mau').toString('base64') }] });
  assert.equal(tpl.status, 201);
  const d1 = await api('nv', 'POST', '/office/docs', { kind: 'outgoing', doc_date: '2026-11-19', subject: 'OFT: Đề nghị cấp vật tư', recipient: 'Sở Công Thương',
    handler_id: me.nv.id, template_id: tpl.body.ids[0], files: [{ file_name: 'scan.pdf', mime: 'application/pdf', data: Buffer.from('%PDF').toString('base64') }] });
  assert.equal(d1.status, 201, JSON.stringify(d1.body));
  const d2 = await api('nv', 'POST', '/office/docs', { kind: 'outgoing', doc_date: '2026-11-20', subject: 'OFT: Công văn 2' });
  const det = (await api('nv', 'GET', `/office/docs/${d2.body.id}`)).body;
  const det1 = (await api('nv', 'GET', `/office/docs/${d1.body.id}`)).body;
  assert.equal(det.seq, det1.seq + 1); assert.equal(det1.files.length, 2);
  await api('nv', 'POST', '/office/docs', { kind: 'incoming', doc_date: '2026-10-05', subject: 'OFT: Công văn đến', sender: 'UBND tỉnh', due_date: '2026-10-10' });
  await api('nv', 'POST', '/office/docs', { kind: 'decision', doc_date: '2026-11-02', subject: 'OFT: Quyết định bổ nhiệm' });
  // người công ty khác không thấy
  if (me.nvx.company_id !== me.nv.company_id) assert.equal((await api('nvx', 'GET', `/office/docs/${d1.body.id}`)).status, 404);
  const m = (await api('nv', 'GET', '/office/stats?group=month&year=2026&q=OFT:')).body;
  const nov = m.find((x) => x.period === '2026-11');
  assert.equal(nov.outgoing, 2); assert.equal(nov.decision, 1);
  assert.equal(m.find((x) => x.period === '2026-10').overdue, 1);
  const w = (await api('nv', 'GET', '/office/stats?group=week&q=OFT:')).body; assert.ok(w.length >= 3);
  const y = (await api('nv', 'GET', '/office/stats?group=year&q=OFT:')).body; assert.equal(y[0].total, 4);
  const list = (await api('nv', 'GET', '/office/docs?kind=outgoing&q=OFT:')).body; assert.equal(list.length, 2);
  assert.equal((await api('nv', 'POST', `/office/docs/${d1.body.id}/status`, { status: 'issued' })).status, 200);
  const f = await api('nv', 'GET', `/office/files/${det1.files[0].id}`); assert.equal(f.status, 200);
  assert.equal((await api('nvx', 'DELETE', `/office/docs/${d1.body.id}`)).status, 404);
});

test('Nhập sổ công văn đi (mỗi sheet 1 công ty) rồi xuất lại đúng mẫu', async () => {
  const fs = require('fs'); const XLSX = require('xlsx');
  const data = fs.readFileSync(__dirname + '/fixtures/so-cong-van-di.xls').toString('base64');
  const pv = await api('admin', 'POST', '/office/import', { data, mode: 'preview' });
  assert.equal(pv.status, 200, JSON.stringify(pv.body).slice(0, 300));
  assert.ok(pv.body.sheets.length >= 40, String(pv.body.sheets.length));
  const td = pv.body.sheets.find((x) => x.sheet === 'TẬP ĐOÀN');
  assert.match(td.company_name || '', /AMACCAO/i);
  // chỉ nhập thử 2 sheet cho nhanh
  const sheet_map = Object.fromEntries(pv.body.sheets.map((x) => [x.sheet, 'skip']));
  sheet_map['TẬP ĐOÀN'] = td.company_id; sheet_map['AN THỚI'] = 'new:OFT Công ty An Thới';
  const ok = await api('admin', 'POST', '/office/import', { data, mode: 'commit', sheet_map });
  assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
  assert.equal(ok.body.done.errors.length, 0, ok.body.done.errors.join('\n'));
  assert.equal(ok.body.done.created, td.rows + 2); assert.equal(ok.body.done.companies, 1);
  const again = await api('admin', 'POST', '/office/import', { data, mode: 'commit', sheet_map });
  assert.equal(again.body.done.updated, td.rows + 2, 'nhập lại thì cập nhật, không nhân đôi');
  const nx = (await api('admin', 'GET', `/office/next-no?kind=outgoing&company_id=${td.company_id}&date=2026-12-01`)).body;
  assert.match(nx.doc_no, /\/2026\/CV-AMACCAO$/);
  const st = (await api('admin', 'GET', `/office/stats?group=company&kind=outgoing&year=2026`)).body;
  assert.ok(st.some((x) => /AMACCAO/i.test(x.period)));
  const ex = await api('admin', 'GET', `/office/export?kind=outgoing&company_id=${td.company_id}`);
  assert.equal(ex.status, 200);
  const wb = XLSX.read(ex.body); const a = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  assert.equal(a[0][0], 'SỔ THEO DÕI CÔNG VĂN ĐI'); assert.equal(a[2][7], 'Trích yếu VB'); assert.ok(a.length - 3 >= td.rows);
  await pool.query(`DELETE FROM office_docs WHERE source_sheet IN ('TẬP ĐOÀN','AN THỚI')`);
  await pool.query(`DELETE FROM companies WHERE name = 'OFT Công ty An Thới'`);
});

test('Thông báo: nhân viên đề nghị ban hành, lãnh đạo duyệt & đăng lên bảng tin kèm tệp; trả lại', async () => {
  const n = await api('nv', 'POST', '/office/docs', { kind: 'notice', doc_no: '1/TB-OFT', doc_date: '2026-11-26', effective_date: '2026-12-01', subject: 'OFT: Về việc nghỉ Tết Dương lịch 2027', signer: 'Tổng Giám đốc',
    content: 'Toàn thể CBNV nghỉ ngày 01/01/2027.', files: [{ file_name: 'thong-bao.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 tb').toString('base64') }] });
  assert.equal(n.status, 201, JSON.stringify(n.body));
  let d = (await api('nv', 'GET', `/office/docs/${n.body.id}`)).body;
  assert.equal(d.publishable, true); assert.equal(d.can_publish, false);
  // công văn đi không ban hành lên bảng tin
  const cv = await api('nv', 'POST', '/office/docs', { kind: 'outgoing', doc_date: '2026-11-26', subject: 'OFT: CV không đăng' });
  assert.equal((await api('nv', 'POST', `/office/docs/${cv.body.id}/publish-request`, {})).status, 400);
  // nhân viên đề nghị -> chờ duyệt, chưa có bài
  let r = await api('nv', 'POST', `/office/docs/${n.body.id}/publish-request`, { audience: { all: false, company_ids: [me.nv.company_id] }, require_ack: true, note: 'Nhờ anh duyệt' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.requested, true);
  assert.equal((await api('nv', 'POST', `/office/docs/${n.body.id}/publish`, {})).status, 403);
  const q = (await api('admin', 'GET', '/office/publish-queue')).body;
  assert.ok(q.some((x) => x.id === n.body.id && x.publish_note === 'Nhờ anh duyệt'));
  assert.deepEqual((await api('nv', 'GET', '/office/publish-queue')).body, []);
  // lãnh đạo duyệt & đăng (giữ lựa chọn của người đề nghị)
  r = await api('admin', 'POST', `/office/docs/${n.body.id}/publish`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const post = (await pool.query('SELECT * FROM feed_posts WHERE id = $1', [r.body.post_id])).rows[0];
  assert.equal(post.kind, 'announcement'); assert.match(post.title, /^Thông báo số .+: OFT: Về việc nghỉ Tết/); assert.equal(post.require_ack, true);
  assert.deepEqual(post.audience.company_ids, [me.nv.company_id]); assert.match(post.body, /Ngày hiệu lực: 01\/12\/2026/); assert.match(post.body, /nghỉ ngày 01\/01\/2027/);
  const media = (await pool.query('SELECT file_name, kind FROM feed_media WHERE post_id = $1', [post.id])).rows;
  assert.deepEqual(media.map((m) => m.file_name), ['thong-bao.pdf']);
  d = (await api('nv', 'GET', `/office/docs/${n.body.id}`)).body;
  assert.equal(d.publish_status, 'published'); assert.equal(d.status, 'issued'); assert.equal(d.feed_post_id, post.id);
  assert.equal((await api('admin', 'POST', `/office/docs/${n.body.id}/publish`, {})).status, 400, 'không đăng 2 lần');
  const fp = await api('nv', 'GET', `/feed/${post.id}`); assert.equal(fp.status, 200, 'nhân viên cùng công ty thấy bài');
  // quyết định: trả lại
  const q2 = await api('nv', 'POST', '/office/docs', { kind: 'decision', doc_date: '2026-11-26', subject: 'OFT: Quyết định thử' });
  await api('nv', 'POST', `/office/docs/${q2.body.id}/publish-request`, { audience: { all: true } });
  assert.equal((await api('admin', 'POST', `/office/docs/${q2.body.id}/publish-reject`, { note: 'Sửa lại số' })).status, 200);
  d = (await api('nv', 'GET', `/office/docs/${q2.body.id}`)).body;
  assert.equal(d.publish_status, 'rejected'); assert.equal(d.publish_note, 'Sửa lại số');
  // quản trị ban hành thẳng không cần duyệt
  r = await api('admin', 'POST', `/office/docs/${q2.body.id}/publish-request`, { audience: { all: false, company_ids: [me.nv.company_id] } });
  assert.equal(r.body.published, true);
  await pool.query('DELETE FROM feed_posts WHERE id IN ($1, $2)', [post.id, r.body.post_id]);
});
