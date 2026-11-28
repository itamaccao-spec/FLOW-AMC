// Kết nối Gemini (giả lập máy chủ Google): lưu khóa an toàn, tự đổi model khi hết lượt, nhận diện ảnh thiết bị
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');

let fake; const calls = [];
let mode = 'ok';
test.before(async () => {
  fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      const isImg0 = /inline_data|image_url|"type":"image"/.test(b);
      const reply = /kế toán công nợ ở Việt Nam/.test(b) ? JSON.stringify({ doc_type: 'de_nghi_thanh_toan', seller_name: 'CÔNG TY TNHH TEST AI ĐỌC', seller_tax_code: '0109999888', seller_phone: '0912 345 678',
          bank_account: '1220 4132 17', bank_name: 'BIDV CN Hà Thành', invoice_no: '0033689', invoice_date: '11/08/2026', amount: '6.890.000', content: 'Thanh toán tiền vật tư văn phòng' })
        : /trợ lý tài chính – kế toán/.test(b) ? `**Đã nhận dữ liệu** ${/DỮ LIỆU \(([^)]+)\)/.exec(b)?.[1]}\n- ${/Tổng còn phải trả: [^\n]+|Doanh thu thuần \| [^\n]+|TỔNG: [^\\]+/.exec(b)?.[0] || 'không thấy'}`
        : /biên lai mua công cụ AI/.test(b) ? JSON.stringify({ tool: 'Claude', vendor: 'Anthropic, PBC', plan: 'Claude Pro', invoice_no: 'ZPD0NKA0-0001', receipt_no: '2347-8430', pay_date: '2026-11-04', currency: 'USD', qty: 1, unit_price: 20, tax_rate: 0.1, tax: 2.22, total: 22.22, account_email: 'it@amaccao.vn' })
        : isImg0 ? JSON.stringify({ name: 'Tô vít dẹt Stanley 6x150mm', brand: 'Stanley', model: null, serial: null, category: 'Dụng cụ (tô vít, kìm…)', kind: 'qty', unit: 'cái', count: 3, note: null }) : 'OK';
      if (req.url.endsWith('/chat/completions')) { // OpenAI / DeepSeek / tùy chỉnh
        calls.push({ m: JSON.parse(b).model, key: req.headers.authorization, p: 'openai', img: isImg0 });
        if (req.headers.authorization !== 'Bearer sk-TEST') { res.statusCode = 401; return res.end(JSON.stringify({ error: { message: 'Incorrect API key' } })); }
        if (mode === 'oaquota') { res.statusCode = 429; return res.end(JSON.stringify({ error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } })); }
        return res.end(JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }));
      }
      if (req.url.endsWith('/v1/messages')) { // Claude
        calls.push({ m: JSON.parse(b).model, key: req.headers['x-api-key'], p: 'anthropic', img: isImg0 });
        return res.end(JSON.stringify({ content: [{ type: 'text', text: 'Kết quả: ' + reply }], usage: { input_tokens: 12, output_tokens: 3 } }));
      }
      const m = /models\/([^:]+):/.exec(req.url)[1]; calls.push({ m, key: req.headers['x-goog-api-key'], p: 'gemini' });
      if (req.headers['x-goog-api-key'] !== 'AIzaTEST') { res.statusCode = 400; return res.end(JSON.stringify({ error: { message: 'API key not valid' } })); }
      if (mode === 'quota' || m === 'gemini-2.5-flash' && mode === 'first429') {
        res.statusCode = 429;
        return res.end(JSON.stringify({ error: { message: 'quota', details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: mode === 'quota' ? 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' : 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: mode === 'quota' ? '10' : '250' }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '30s' }] } }));
      }
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] }));
    });
  }).listen(0);
  process.env.GEMINI_BASE = `http://127.0.0.1:${fake.address().port}`;
});
const app = () => require('../src/index');
const { pool } = require('../src/db');
let server; let base; let tok;
async function api(method, p, body, t = tok) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const cleanAi = () => pool.query(`DELETE FROM ai_usage WHERE key_id IN (SELECT id FROM ai_keys WHERE name LIKE 'TEST%')`).then(() => pool.query(`DELETE FROM ai_keys WHERE name LIKE 'TEST%'`));
let saved = [];
test.after(async () => {
  await require('../src/lib/textExtract').terminateOcr(); await cleanAi();
  for (const k of saved) await pool.query('UPDATE ai_keys SET enabled = $2 WHERE id = $1', [k.id, k.enabled]);
  server.close(); fake.close(); await pool.end();
});

test('AI nhiều hãng: thêm/sửa/xóa khóa, không lộ khóa, ưu tiên + tự chuyển khóa, đo lượt, nhận diện ảnh', async () => {
  server = app().listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const fb = process.env.GEMINI_BASE;
  tok = (await api('POST', '/auth/login', { username: 'admin', password: 'Admin@123' }, null)).body.token;
  const nv = (await api('POST', '/auth/login', { username: 'nv.cntt1', password: '123456' }, null)).body.token;
  await cleanAi();
  saved = (await pool.query('SELECT id, enabled FROM ai_keys')).rows; // tạm tắt khóa thật trong lúc test
  await pool.query('UPDATE ai_keys SET enabled = false');
  assert.equal((await api('GET', '/ai/status')).body.enabled, false);
  assert.equal((await api('POST', '/ai/keys', { provider: 'gemini', name: 'TEST Gemini', api_key: 'AIzaTEST' }, nv)).status, 403);
  const g = await api('POST', '/ai/keys', { provider: 'gemini', name: 'TEST Gemini', api_key: 'AIzaTEST' });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.equal((await api('POST', '/ai/keys', { provider: 'custom', name: 'TEST x', api_key: 'sk-TESTxxxx' })).status, 400, 'tùy chỉnh phải có địa chỉ API');
  const ks = (await api('GET', '/ai/keys')).body;
  assert.ok(!JSON.stringify(ks).includes('AIzaTEST')); assert.ok(ks.providers.anthropic);
  assert.ok(!JSON.stringify((await api('GET', '/ai/usage')).body).includes('AIzaTEST'));
  assert.equal((await api('GET', '/ai/status')).body.vision, true);
  // thử kết nối; model đầu hết lượt ngày -> tự chuyển model khác
  mode = 'first429';
  const t = await api('POST', '/ai/test', { key_id: g.body.id });
  assert.equal(t.status, 200, JSON.stringify(t.body)); assert.equal(t.body.reply, 'OK'); assert.notEqual(t.body.model, 'gemini-2.5-flash');
  let u = (await api('GET', '/ai/usage')).body.keys.find((k) => k.id === g.body.id);
  const f25 = u.models.find((x) => x.model === 'gemini-2.5-flash');
  assert.equal(f25.limit_day, 250); assert.equal(f25.limit_day_source, 'google'); assert.ok(f25.blocked_until); assert.equal(f25.remaining, 0);
  assert.equal(u.models.find((x) => x.model === t.body.model).used, 1); assert.ok(new Date(u.reset_at) > new Date());
  let n = calls.length; await api('POST', '/ai/test');
  assert.equal(calls.slice(n).some((c) => c.m === 'gemini-2.5-flash'), false, 'không gọi lại model đang hết lượt ngày');
  assert.equal((await api('PUT', '/ai/limit', { key_id: g.body.id, model: t.body.model, limit_day: 20 })).status, 200);
  u = (await api('GET', '/ai/usage')).body.keys.find((k) => k.id === g.body.id);
  assert.equal(u.models.find((x) => x.model === t.body.model).remaining, 18);
  // khóa OpenAI (ưu tiên 2) + DeepSeek (không đọc ảnh) + Claude
  const o = (await api('POST', '/ai/keys', { provider: 'openai', name: 'TEST OpenAI', api_key: 'sk-TEST', base_url: fb, limit_day: 5 })).body;
  const d = (await api('POST', '/ai/keys', { provider: 'deepseek', name: 'TEST DeepSeek', api_key: 'sk-TEST', base_url: fb })).body;
  const c = (await api('POST', '/ai/keys', { provider: 'anthropic', name: 'TEST Claude', api_key: 'sk-ant-TEST', base_url: fb })).body;
  assert.equal(d.vision, false, JSON.stringify([o, d, c])); assert.equal(c.model, null);
  // nhận diện ảnh: Gemini đứng đầu
  const img = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/tem-tovit.jpg')).toString('base64');
  let r = await api('POST', '/assets/photo-read', { content: img });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'ai'); assert.equal(r.body.ai_key_name, 'TEST Gemini'); assert.equal(r.body.name, 'Tô vít dẹt Stanley 6x150mm'); assert.equal(r.body.remaining, 17); assert.equal(r.body.kind, 'qty'); assert.ok(r.body.category_id);
  // Gemini hết lượt mọi model -> tự chuyển OpenAI
  mode = 'quota';
  r = await api('POST', '/assets/photo-read', { content: img });
  assert.equal(r.body.source, 'ai', JSON.stringify(r.body)); assert.equal(r.body.ai_key_name, 'TEST OpenAI'); assert.equal(r.body.ai_model, 'gpt-4o-mini'); assert.equal(r.body.remaining, 4);
  // OpenAI hết tiền -> bỏ qua DeepSeek (không đọc ảnh) -> Claude
  mode = 'oaquota'; n = calls.length;
  r = await api('POST', '/assets/photo-read', { content: img });
  assert.equal(r.body.ai_key_name, 'TEST Claude', JSON.stringify(r.body)); assert.equal(r.body.ai_model, 'claude-haiku-4-5'); assert.equal(r.body.name, 'Tô vít dẹt Stanley 6x150mm');
  assert.equal(calls.slice(n).some((x) => x.p === 'openai' && x.img && x.m === 'deepseek-chat'), false, 'không gửi ảnh cho DeepSeek');
  // chữ thường: DeepSeek dùng được; đổi thứ tự ưu tiên lên đầu
  const ids = (await api('GET', '/ai/keys')).body.keys.filter((k) => k.enabled).map((k) => k.id);
  assert.equal((await api('POST', '/ai/keys/order', { ids: [d.id, ...ids.filter((x) => x !== d.id)] })).status, 200);
  mode = 'ok';
  assert.equal((await api('POST', '/ai/test')).body.key_name, 'TEST DeepSeek');
  // hạn mức tự đặt: OpenAI đạt 1/1 -> tự dừng
  await api('PUT', `/ai/keys/${o.id}`, { limit_day: 1 });
  assert.match((await api('POST', '/ai/test', { key_id: o.id })).body.error, /hạn mức tự đặt/);
  u = (await api('GET', '/ai/usage')).body.keys.find((k) => k.id === o.id);
  assert.equal(u.exhausted, true); assert.equal(u.remaining, 0); assert.ok(u.tokens_today >= 12);
  // sửa: tắt khóa, đổi khóa sai -> báo không hợp lệ; xóa
  await api('PUT', `/ai/keys/${c.id}`, { enabled: false });
  assert.equal((await api('GET', '/ai/keys')).body.keys.find((k) => k.id === c.id).enabled, false);
  await api('PUT', `/ai/keys/${g.body.id}`, { api_key: 'SAIKHOA123' });
  assert.match((await api('POST', '/ai/test', { key_id: g.body.id })).body.error, /không hợp lệ/);
  assert.equal((await api('DELETE', `/ai/keys/${d.id}`)).status, 200);
  // đọc hóa đơn AI bằng AI: chữ (PDF/email) và ảnh
  const o2 = (await api('POST', '/ai/keys', { provider: 'openai', name: 'TEST OA2', api_key: 'sk-TEST', base_url: fb })).body;
  const all = (await api('GET', '/ai/keys')).body.keys.map((k) => k.id);
  await api('POST', '/ai/keys/order', { ids: [o2.id, ...all.filter((x) => x !== o2.id)] });
  const html = Buffer.from('<p>Receipt from Anthropic. Amount paid $22.22. Thank you for your purchase of Claude Pro</p>').toString('base64');
  let pv = await api('POST', '/ai-tools/invoices/parse', { files: [{ name: 'receipt.html', content: html }, { name: 'anh.jpg', content: img }] });
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  for (const it of pv.body) {
    assert.equal(it.ai, 'TEST OA2', JSON.stringify(it)); assert.equal(it.tool, 'Claude'); assert.equal(it.doc_no, 'HĐ ZPD0NKA0-0001\nBL 2347-8430');
    assert.equal(it.pay_date, '2026-11-04'); assert.equal(it.unit_price, 20); assert.equal(it.tax_mode, 'gross', 'khớp thuế 2.22 = 20/(1-10%)×10%'); assert.equal(it.confidence, 'high');
  }
  assert.equal(calls.filter((c) => c.p === 'openai' && c.img).length > 0, true, 'ảnh gửi thẳng cho AI');
  // Công nợ: đọc phiếu đề nghị (ảnh) bằng AI, thêm NCC từ nội dung dán, hóa đơn ảnh khi nhập file -> danh sách cần AI đọc
  let sr = await api('POST', '/payables/seller-request/parse', { files: [{ name: 'phieu.jpg', content: img }] });
  assert.equal(sr.status, 200, JSON.stringify(sr.body));
  assert.equal(sr.body.ai, 'TEST OA2'); assert.equal(sr.body.parsed.seller_tax_code, '0109999888'); assert.equal(sr.body.parsed.amount, 6890000);
  assert.equal(sr.body.parsed.bank_account, '1220413217'); assert.equal(sr.body.parsed.invoice_no, '33689'); assert.equal(sr.body.parsed.invoice_date, '2026-08-11');
  assert.match(sr.body.sources[0].type, /AI/);
  sr = await api('POST', '/payables/seller-request/parse', { text: 'Bên bán TEST đề nghị thanh toán hóa đơn 33689, số tiền 6.890.000đ' });
  assert.equal(sr.body.ai, 'TEST OA2'); assert.equal(sr.body.parsed.seller_name, 'CÔNG TY TNHH TEST AI ĐỌC');
  const sp = await api('POST', '/payables/suppliers/parse', { text: 'Cty Test AI, mst 0109999888, stk 1220413217 BIDV' });
  assert.equal(sp.status, 200); assert.equal(sp.body.ai, 'TEST OA2'); assert.equal(sp.body.fields.name, 'CÔNG TY TNHH TEST AI ĐỌC'); assert.equal(sp.body.fields.phone, '0912 345 678');
  const ix = await api('POST', '/payables/import-xml', { files: [{ name: 'hoa-don-chup.jpg', content: img }] });
  assert.equal(ix.body.review.length, 1); assert.equal(ix.body.created.length, 0);
  // Hỏi AI: công nợ (máy chủ tự lấy số liệu) và báo cáo tài chính (số liệu đang xem)
  const ak = await api('POST', '/payables/ai-ask', { question: 'Tóm tắt công nợ' });
  assert.equal(ak.status, 200, JSON.stringify(ak.body)); assert.match(ak.body.answer, /Công nợ phải trả/); assert.match(ak.body.answer, /Tổng còn phải trả: [\d.]+ đ/); assert.equal(ak.body.ai, 'TEST OA2');
  const fk = await api('POST', '/fin-reports/ai-ask', { question: 'Nhận xét', title: 'BCTC thử', context: 'Chỉ tiêu | Kỳ này\nDoanh thu thuần | 1.000.000' });
  assert.equal(fk.status, 200, JSON.stringify(fk.body)); assert.match(fk.body.answer, /BCTC thử/); assert.match(fk.body.answer, /Doanh thu thuần \| 1\.000\.000/);
  assert.equal((await api('POST', '/fin-reports/ai-ask', { question: 'x' }, nv)).status, 400);
  // Bán hàng: AI nhận số liệu đang lọc (khách, giá vốn theo quyền)
  const ExcelJS = require('exceljs'); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S');
  ws.addRow(['Bảng kê hóa đơn bán hàng']); ws.addRow(['Từ ngày 01/04/2030 đến ngày 30/04/2030']);
  ws.addRow(['Ngày ct', 'Số ct', 'Mã khách', 'Tên khách', 'Mã hàng', 'Tên mặt hàng', 'Số lượng', 'Giá bán', 'Doanh thu', 'Chiết khấu', 'Phải thu', 'Tiền vốn', 'Tỷ lệ chiết khấu', 'Tiền sau chiết khấu', 'Đơn hàng']);
  ws.addRow(['02/04/2030', 'BB1', 'KHAI1', 'Khách AI Một', 'H1', 'Hàng một', 10, 1000, 10000, 7000, 3000, 5000, 70, 3000, 'DHAI1']);
  const co1 = (await pool.query('SELECT id FROM companies ORDER BY id LIMIT 1')).rows[0].id;
  assert.equal((await api('POST', '/sales/import', { company_id: co1, name: 'TEST-ai.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') })).status, 200);
  const sa = await api('POST', '/sales/ai-ask', { question: 'Tóm tắt', filters: { company_id: co1, from: '2030-04-01', to: '2030-04-30', customer_code: 'KHAI1' } });
  assert.equal(sa.status, 200, JSON.stringify(sa.body)); assert.match(sa.body.answer, /Bán hàng/); assert.match(sa.body.answer, /TỔNG: 1 khách, 1 đơn hàng/); assert.match(sa.body.answer, /lãi gộp -2\.000/);
  await pool.query(`DELETE FROM sales_imports WHERE file_name = 'TEST-ai.xlsx'`);
  assert.equal((await api('GET', '/ai/keys')).body.keys.some((k) => k.id === d.id), false);
});
