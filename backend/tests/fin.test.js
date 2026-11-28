/** Báo cáo tài chính (Work+): mẫu, nộp Excel/PDF, hợp nhất, theo dõi nộp, phân quyền */
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const app = require('../src/index');
const { pool } = require('../src/db');
const { _test: T } = require('../src/routes/finReports');

let server; let base; const tokens = {}; const me = {};
async function api(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const sample = fs.readFileSync(path.join(__dirname, 'fixtures/fin-mau.xlsx')).toString('base64');
function b02(rev, cogs) {
  // giống file Fast xuất ra: ô tiêu đề gộp nhiều cột, dòng đánh số 1 2 3 4 5, mã số có khoảng trắng
  const E = [null, null];
  const ws = XLSX.utils.aoa_to_sheet([['CHI NHÁNH TEST MIỀN NAM'], ['Mẫu số B02-DN (Ban hành theo Thông tư số 200/2014/TT-BTC ngày 22/12/2014)'], ['BÁO CÁO KẾT QUẢ SẢN XUẤT KINH DOANH'], ['Từ ngày 01/01/2025 đến ngày 31/10/2025'], [],
    ['Chỉ tiêu', null, null, 'Mã số', null, 'Thuyết minh', 'Kỳ này', ...E, 'Kỳ trước'], [1, null, null, 2, null, 3, 4, ...E, 5],
    ['1. Doanh thu bán hàng và cung cấp dịch vụ', null, null, '01   ', null, 'VI.25', rev, ...E, rev / 2], ['2. Các khoản giảm trừ doanh thu', null, null, '02', null, '', 0, ...E, 0],
    ['3. Doanh thu thuần về bán hàng', null, null, '10', null, '', rev, ...E, rev / 2], ['4. Giá vốn hàng bán', null, null, '11', null, 'VI.27', cogs, ...E, cogs / 2], ['5. Lợi nhuận gộp về bán hàng', null, null, '20', null, '', rev - cogs, ...E, (rev - cogs) / 2]]);
  ws['!merges'] = [{ s: { r: 5, c: 0 }, e: { r: 5, c: 2 } }, { s: { r: 5, c: 3 }, e: { r: 5, c: 4 } }, { s: { r: 5, c: 6 }, e: { r: 5, c: 8 } }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'B02'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
}
let c1; let c2;
test.before(async () => {
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  await pool.query(`DELETE FROM fin_templates WHERE code LIKE 'TEST-%'`);
  await pool.query(`DELETE FROM fin_dashboards WHERE name LIKE 'TEST%'`);
  await pool.query(`DELETE FROM fin_submissions WHERE period_key IN ('2026-10', '2025-10')`);
  for (const [k, u, p] of [['ad', 'admin', 'Admin@123'], ['tgd', 'tgd', '123456'], ['tp', 'tp.cntt', '123456']]) {
    const r = await api(null, 'POST', '/auth/login', { username: u, password: p }); assert.equal(r.status, 200, u);
    tokens[k] = r.body.token; me[k] = (await api(k, 'GET', '/auth/me')).body;
  }
  const cs = (await pool.query('SELECT id FROM companies ORDER BY id LIMIT 2')).rows; c1 = cs[0].id; c2 = cs[1].id;
});
test.after(async () => { await pool.query(`DELETE FROM companies WHERE name LIKE 'Chi nhánh Test%'`); await pool.query(`DELETE FROM fin_submissions WHERE period_key IN ('2026-10', '2025-10')`); await pool.query(`DELETE FROM fin_templates WHERE code LIKE 'TEST-%'`); server.close(); await pool.end(); });

test('Kỳ báo cáo', () => {
  assert.deepEqual(T.periodInfo('10d', '2026-02-K3'), { key: '2026-02-K3', start: '2026-02-21', end: '2026-02-28', label: 'Kỳ 3 T2/2026' });
  assert.equal(T.periodInfo('quarter', '2026-Q2').end, '2026-06-30');
  assert.equal(T.periodInfo('month', '2026-13'), null);
  const { detectDate } = require('../src/lib/finParse');
  assert.equal(detectDate('Từ ngày 01/01/2026 đến ngày 31/08/2026'), '2026-08-31');
  assert.equal(detectDate('DANH SÁCH TÀI SẢN CỐ ĐỊNH ĐẾN 30/09/2026'), '2026-09-30');
  assert.equal(detectDate('KQKD - Quý 3.2026'), '2026-09-30');
  assert.equal(detectDate('Ban hành theo Thông tư số 200/2014/TT-BTC ngày 22/12/2014'), null);
  assert.deepEqual(T.recentPeriods('month', 3, new Date('2026-01-15T00:00:00Z')).map((p) => p.key), ['2026-01', '2025-12', '2025-11']);
  assert.deepEqual(T.recentPeriods('10d', 2, new Date('2026-03-05T00:00:00Z')).map((p) => p.key), ['2026-03-K1', '2026-02-K3']);
});

test('Nộp file mẫu Excel → khớp mẫu → dashboard hợp nhất & theo dõi', async () => {
  const tpls = (await api('ad', 'GET', '/fin-reports/templates')).body;
  const m20b = tpls.find((t) => t.code === 'BMAMC-TC/CP'); const m21 = tpls.find((t) => t.code === 'BMAMC-TC/M21');
  assert.ok(m20b && m21);
  let r = await api('ad', 'POST', '/fin-reports/upload/preview', { file: sample, file_name: 'mau.xlsx' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sh20 = r.body.sheets.find((s) => s.template_id === m20b.id); const sh21 = r.body.sheets.find((s) => s.template_id === m21.id);
  assert.ok(sh20 && sh21, 'gợi ý đúng mẫu CP, M21');
  for (const cid of [c1, c2]) {
    r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: sample, file_name: 'mau.xlsx', company_id: cid, period_key: '2026-10', items: [{ index: sh20.index, template_id: m20b.id }, { index: sh21.index, template_id: m21.id }] });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.saved.length, 2);
  }
  // nộp lại = ghi đè
  r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: sample, file_name: 'mau2.xlsx', company_id: c1, period_key: '2026-10', items: [{ index: sh20.index, template_id: m20b.id }] });
  assert.equal(r.body.saved[0].replaced, true);
  r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: sample, company_id: c1, period_key: '2026-Q1', items: [{ index: sh20.index, template_id: m20b.id }] });
  assert.equal(r.status, 400);

  const one = (await api('ad', 'GET', `/fin-reports/data?template_id=${m20b.id}&period=2026-10&company=${c1}`)).body;
  const all = (await api('ad', 'GET', `/fin-reports/data?template_id=${m20b.id}&period=2026-10&company=all`)).body;
  assert.equal(all.period, '2026-10');
  const [rk, rv] = Object.entries(one.values).find(([, v]) => Object.values(v).some((x) => typeof x === 'number' && x));
  const ck = Object.keys(rv).find((k) => typeof rv[k] === 'number' && rv[k] && all.columns.find((c) => c.key === k)?.type === 'number');
  assert.ok(Math.abs(all.values[rk][ck] - 2 * rv[ck]) < 1e-6, 'hợp nhất = tổng 2 công ty');
  assert.ok(all.by_company[c1] && all.by_company[c2]);
  assert.ok(all.columns.every((c) => c.role));

  const tr = (await api('ad', 'GET', `/fin-reports/tracking?template_id=${m20b.id}&n=24`)).body;
  assert.ok(['ontime', 'late'].includes(tr.cells[c1]['2026-10'].st));
  const ov = (await api('ad', 'GET', '/fin-reports/tracking')).body;
  assert.ok(ov.rows.length >= 10);
  const subs = (await api('ad', 'GET', `/fin-reports/submissions?template_id=${m20b.id}`)).body;
  assert.ok(subs.length >= 2 && subs[0].period_label);
  const f = await api('ad', 'GET', `/fin-reports/submissions/${subs[0].id}/file`); assert.equal(f.status, 200); assert.ok(f.body.length > 1000);
});

test('BCTC xuất từ phần mềm kế toán (B02) → khớp mẫu chuẩn, cột Năm nay/Năm trước', async () => {
  const b02t = (await api('ad', 'GET', '/fin-reports/templates')).body.find((t) => t.code === 'B02-DN');
  let r = await api('ad', 'POST', '/fin-reports/upload/preview', { file: b02(1000, 600), file_name: 'fast.xlsx' });
  assert.equal(r.body.sheets[0].template_id, b02t.id, JSON.stringify(r.body));
  assert.equal(r.body.sheets[0].as_of, '2025-10-31');
  r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: b02(1000, 600), file_name: 'fast.xlsx', company_id: c1, items: [{ index: 0, template_id: b02t.id, period_key: '2025-10' }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = (await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&period=2025-10&company=${c1}`)).body;
  assert.equal(d.values.c01.cur, 1000); assert.equal(d.values.c01.prev, 500); assert.equal(d.values.c20.cur, 400);
});

test('Phân quyền & quản lý mẫu', async () => {
  assert.equal((await api('tp', 'GET', '/fin-reports/templates')).status, 403);
  assert.equal((await api('tp', 'POST', '/fin-reports/upload/preview', { file: sample })).status, 403);
  const meta = (await api('tgd', 'GET', '/fin-reports/meta')).body;
  assert.equal(meta.can_group, true); assert.equal(meta.can_manage, true);
  // tạo mẫu mới từ file
  const parsed = (await api('tgd', 'POST', '/fin-reports/templates/parse', { file: b02(1, 1), file_name: 'x.xlsx' })).body;
  assert.equal(parsed[0].kind, 'statement');
  let r = await api('tgd', 'POST', '/fin-reports/templates', { code: 'TEST-KQ', name: 'Test KQKD', freq: 'quarter', kind: 'matrix', columns: parsed[0].columns, rows: parsed[0].rows });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const x = await api('tgd', 'GET', `/fin-reports/templates/${r.body.id}/xlsx`); assert.equal(x.status, 200);
  const wb = XLSX.read(x.body); assert.match(JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })), /Doanh thu/);
  assert.equal((await api('tp', 'DELETE', `/fin-reports/templates/${r.body.id}`)).status, 403);
  assert.equal((await api('tgd', 'DELETE', `/fin-reports/templates/${r.body.id}`)).status, 200);
});

test('Dashboard tùy biến: riêng / chung, sao chép, quyền, lọc theo ngày', async () => {
  let r = await api('ad', 'GET', '/fin-reports/dashboards');
  const shared = r.body.find((d) => d.shared); assert.ok(shared && shared.widgets.length >= 5 && shared.can_edit);
  const w = [{ id: 'a', type: 'kpi', tpl: 'B02-DN', rows: ['c10'], col: 'cur', cmp: 'prev', size: 1 }];
  r = await api('tgd', 'POST', '/fin-reports/dashboards', { name: 'TEST riêng', widgets: w }); assert.equal(r.status, 201); const mine = r.body.id;
  assert.equal((await api('ad', 'PUT', `/fin-reports/dashboards/${mine}`, { name: 'x', widgets: [] })).status, 404, 'không thấy dashboard riêng của người khác');
  r = await api('tgd', 'PUT', `/fin-reports/dashboards/${mine}`, { name: 'TEST riêng 2', widgets: [...w, { id: 'b', type: 'insights', size: 4 }] }); assert.equal(r.status, 200);
  r = await api('tgd', 'POST', `/fin-reports/dashboards/${shared.id}/copy`); assert.equal(r.status, 201);
  await pool.query('UPDATE fin_dashboards SET name = $2 WHERE id = $1', [r.body.id, 'TEST copy']);
  assert.equal((await api('tgd', 'POST', '/fin-reports/dashboards', { name: 'TEST bad', widgets: [{ id: 'x', type: 'hack' }] })).status, 400);
  assert.equal((await api('tp', 'GET', '/fin-reports/dashboards')).status, 403);
  // as_of: lấy kỳ gần nhất kết thúc trước ngày chọn
  const b02t = (await api('ad', 'GET', '/fin-reports/templates')).body.find((t) => t.code === 'B02-DN');
  const ao = (await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=${c1}&as_of=2025-12-31`)).body;
  assert.equal(ao.period, ao.periods.find((p) => p.end && p.end <= '2025-12-31').key);
  assert.ok(ao.period >= '2025-10' && ao.period <= '2025-12');
  assert.equal((await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=${c1}&as_of=2025-09-30`)).body.period, null);
  await pool.query(`DELETE FROM fin_dashboards WHERE name LIKE 'TEST%'`);
});

test('Thêm công ty nộp báo cáo & tự nhận đơn vị từ file', async () => {
  assert.equal((await api('tp', 'POST', '/fin-reports/companies', { name: 'Chi nhánh Test A' })).status, 403);
  let r = await api('tgd', 'POST', '/fin-reports/companies', { name: 'Chi nhánh Test Miền Nam' });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.ok(r.body.code);
  const id = r.body.id;
  r = await api('tgd', 'POST', '/fin-reports/companies', { name: 'CHI NHÁNH TEST MIỀN NAM' }); assert.equal(r.body.existed, true); assert.equal(r.body.id, id);
  r = await api('ad', 'POST', '/fin-reports/upload/preview', { file: b02(10, 5), file_name: 'x.xlsx' });
  assert.equal(r.body.org, 'CHI NHÁNH TEST MIỀN NAM'); assert.equal(r.body.company_id, id);
  assert.equal((await api('ad', 'GET', '/fin-reports/meta')).body.can_add_company, true);
});

test('Lũy kế (YTD) ↔ trong kỳ: tự quy đổi', async () => {
  const { detectFrom } = require('../src/lib/finParse');
  assert.equal(detectFrom('Từ ngày 01/01/2026 đến ngày 30/09/2026'), '2026-01-01');
  const t = { freq: 'quarter', accumulate: 'flow', default_basis: 'ytd' };
  const cols = [{ key: 'cur', type: 'number' }, { key: 'p', type: 'percent' }];
  assert.equal(T.guessBasis(t, T.periodInfo('quarter', '2026-Q3'), '2026-01-01'), 'ytd');
  assert.equal(T.guessBasis(t, T.periodInfo('quarter', '2026-Q3'), '2026-07-01'), 'period');
  assert.equal(T.guessBasis(t, T.periodInfo('quarter', '2026-Q1'), '2026-01-01'), 'period');
  // công ty 1 nộp lũy kế Q1, Q2(6 tháng), Q3(9 tháng); công ty 2 nộp riêng từng quý
  const subs = [
    { company_id: 1, period_key: '2026-Q1', period_end: '2026-03-31', basis: 'ytd', values: { r: { cur: 100, p: 1 } } },
    { company_id: 1, period_key: '2026-Q2', period_end: '2026-06-30', basis: 'ytd', values: { r: { cur: 250 } } },
    { company_id: 1, period_key: '2026-Q3', period_end: '2026-09-30', basis: 'ytd', values: { r: { cur: 450 } } },
    { company_id: 2, period_key: '2026-Q1', period_end: '2026-03-31', basis: 'period', values: { r: { cur: 10 } } },
    { company_id: 2, period_key: '2026-Q3', period_end: '2026-09-30', basis: 'period', values: { r: { cur: 30 } } },
  ];
  T.deriveBases(t, subs, cols);
  assert.equal(subs[2].per.r.cur, 200); assert.equal(subs[1].per.r.cur, 150); assert.equal(subs[0].per.r.cur, 100);
  assert.equal(subs[3].ytd.r.cur, 10); assert.equal(subs[4].ytd, null, 'thiếu quý 2 → không tính được lũy kế');
  // qua API: nộp B02 lũy kế 9 tháng sau khi có 6 tháng → xem "trong kỳ"
  const b02t = (await api('ad', 'GET', '/fin-reports/templates')).body.find((x) => x.code === 'B02-DN');
  for (const [pk, rev] of [['2025-08', 800], ['2025-09', 950]]) {
    const r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: b02(rev, rev / 2), file_name: 'x.xlsx', company_id: c2, items: [{ index: 0, template_id: b02t.id, period_key: pk, basis: 'ytd' }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const per = (await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=${c2}&period=2025-09&view=period`)).body;
  assert.equal(per.view, 'period'); assert.equal(per.values.c01.cur, 150);
  const ytd = (await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=${c2}&period=2025-09&view=ytd`)).body;
  assert.equal(ytd.values.c01.cur, 950);
  await pool.query(`DELETE FROM fin_submissions WHERE period_key IN ('2025-08', '2025-09')`);
});

test('Tạo mẫu mới từ file + nộp số luôn (người quản lý mẫu)', async () => {
  const XLSX2 = require('xlsx');
  const ws = XLSX2.utils.aoa_to_sheet([['CÔNG TY TEST'], ['BÁO CÁO TÌNH HÌNH NHÂN SỰ TEST'], ['Từ ngày 01/10/2025 đến ngày 31/10/2025'], [],
    ['STT', 'Chỉ tiêu', 'Kế hoạch', 'Thực hiện'], ['A', 'B', '1', '2'], ['1', 'Số lao động', 100, 95], ['2', 'Tuyển mới', 10, 12], ['3', 'Nghỉ việc', 3, 5]]);
  const wb = XLSX2.utils.book_new(); XLSX2.utils.book_append_sheet(wb, ws, 'NS'); const file = XLSX2.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
  const pv = (await api('ad', 'POST', '/fin-reports/upload/preview', { file, file_name: 'ns.xlsx' })).body;
  assert.equal(pv.sheets[0].template_id, null);
  const body = { file, file_name: 'ns.xlsx', company_id: c1, sheets: [{ index: 0, code: 'TEST-NS', name: 'Test nhân sự', freq: 'month', period_key: '2025-10' }] };
  assert.equal((await api('tp', 'POST', '/fin-reports/upload/new-template', body)).status, 403);
  const r = await api('tgd', 'POST', '/fin-reports/upload/new-template', body);
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.saved[0].created, true);
  const d = (await api('tgd', 'GET', `/fin-reports/data?template_id=${r.body.saved[0].template_id}&company=${c1}`)).body;
  assert.equal(d.period, '2025-10'); assert.equal(d.values['1']['2'], 95);
  assert.equal((await api('tgd', 'POST', '/fin-reports/upload/new-template', body)).status, 409);
});

test('Tự tạo công ty khi nộp, khối công ty, lọc nhóm đơn vị', async () => {
  const b02t = (await api('ad', 'GET', '/fin-reports/templates')).body.find((x) => x.code === 'B02-DN');
  const body = { file: b02(500, 300), file_name: 'x.xlsx', company_name: 'Chi nhánh Test Tự Tạo', items: [{ index: 0, template_id: b02t.id, period_key: '2025-10' }] };
  assert.equal((await api('tp', 'POST', '/fin-reports/upload/commit', body)).status, 403);
  let r = await api('tgd', 'POST', '/fin-reports/upload/commit', body);
  assert.equal(r.status, 201, JSON.stringify(r.body)); const cid = r.body.company_id;
  assert.ok((await pool.query("SELECT 1 FROM companies WHERE id = $1 AND name = 'Chi nhánh Test Tự Tạo'", [cid])).rowCount);
  assert.equal((await api('tp', 'PUT', '/fin-reports/company-blocks', { items: [{ id: cid, block: 'X' }] })).status, 403);
  assert.equal((await api('tgd', 'PUT', '/fin-reports/company-blocks', { items: [{ id: cid, block: 'Khối Test' }] })).status, 200);
  const meta = (await api('tgd', 'GET', '/fin-reports/meta')).body;
  assert.equal(meta.companies.find((c) => c.id === cid).block, 'Khối Test');
  const d = (await api('tgd', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=all&period=2025-10&only=${cid}`)).body;
  assert.equal(d.companies.length, 1); assert.equal(d.values.c01.cur, 500);
  await pool.query(`DELETE FROM fin_submissions WHERE company_id = $1`, [cid]);
  await pool.query(`DELETE FROM companies WHERE id = $1`, [cid]);
});

test('Dữ liệu tương tác: khoảng thời gian, so sánh 2 kỳ, nhiều đơn vị, mã bản nộp', async () => {
  const b02t = (await api('ad', 'GET', '/fin-reports/templates')).body.find((x) => x.code === 'B02-DN');
  for (const [pk, rev] of [['2025-07', 100], ['2025-08', 200], ['2025-09', 300]]) {
    for (const cid of [c1, c2]) {
      const r = await api('ad', 'POST', '/fin-reports/upload/commit', { file: b02(rev, rev / 2), file_name: 'x.xlsx', company_id: cid, items: [{ index: 0, template_id: b02t.id, period_key: pk, basis: 'period' }] });
      assert.equal(r.status, 201);
    }
  }
  const q = `/fin-reports/data?template_id=${b02t.id}&company=all&view=period&only=${c1},${c2}`;
  let d = (await api('ad', 'GET', `${q}&from=2025-08-01&to=2025-09-30&cmp=prev`)).body;
  assert.equal(d.period, '2025-09'); assert.deepEqual(d.trend.map((x) => x.period), ['2025-08', '2025-09']);
  assert.equal(d.values.c01.cur, 600); assert.equal(d.cmp.period, '2025-08'); assert.equal(d.cmp.values.c01.cur, 400);
  assert.ok(d.sub_ids[c1] && d.sub_ids[c2]);
  d = (await api('ad', 'GET', `${q}&to=2025-08-31&cmp=2025-07`)).body;
  assert.equal(d.period, '2025-08'); assert.equal(d.cmp.values.c01.cur, 200);
  d = (await api('ad', 'GET', `/fin-reports/data?template_id=${b02t.id}&company=all&view=period&only=${c1}&period=2025-09`)).body;
  assert.equal(d.values.c01.cur, 300);
  await pool.query(`DELETE FROM fin_submissions WHERE period_key IN ('2025-07', '2025-08', '2025-09')`);
});
