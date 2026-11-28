/**
 * Kết nối AI nhiều hãng: Google Gemini, OpenAI, Claude (Anthropic), DeepSeek, tùy chỉnh (tương thích OpenAI).
 * Khóa lưu ở bảng ai_keys (không bao giờ trả về trình duyệt), dùng theo thứ tự ưu tiên:
 * khóa đầu hết lượt / lỗi / đạt hạn mức tự đặt -> tự chuyển khóa kế tiếp.
 * Mọi lần gọi ghi vào ai_usage (đếm lượt + token theo khóa, model).
 */
const { query } = require('../db');

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-flash-lite-latest'];
const PROVIDERS = {
  gemini: { label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com', model: '', vision: true, tz: 'America/Los_Angeles', key_url: 'https://aistudio.google.com/apikey', placeholder: 'AIza…', free: true },
  openai: { label: 'OpenAI (ChatGPT)', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', vision: true, key_url: 'https://platform.openai.com/api-keys', placeholder: 'sk-…' },
  anthropic: { label: 'Claude (Anthropic)', base: 'https://api.anthropic.com', model: 'claude-haiku-4-5', vision: true, key_url: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…' },
  deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-chat', vision: false, key_url: 'https://platform.deepseek.com/api_keys', placeholder: 'sk-…' },
  custom: { label: 'Tùy chỉnh (tương thích OpenAI)', base: '', model: '', vision: true, placeholder: 'khóa API' },
};
const VN = 'Asia/Ho_Chi_Minh';

/* ---------- ngày tính hạn mức ---------- */
// Gemini làm mới lúc 0h giờ Thái Bình Dương (≈ 14h/15h VN); hãng khác tính theo ngày Việt Nam
function dayStart(tz = VN, next = false) {
  const now = new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const start = new Date(now.getTime() - (((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000 + now.getMilliseconds()));
  return next ? new Date(start.getTime() + 864e5) : start;
}
const ptMidnight = (next = false) => dayStart('America/Los_Angeles', next);
const tzOf = (k) => PROVIDERS[k.provider]?.tz || VN;
const fmt = (t) => `${t.toLocaleTimeString('vi-VN', { timeZone: VN, hour: '2-digit', minute: '2-digit' })} ${t.toLocaleDateString('vi-VN', { timeZone: VN })}`;
const mask = (k) => (k ? `${k.slice(0, 6)}…${k.slice(-4)}` : '');

/* ---------- khóa ---------- */
async function listKeys({ enabledOnly = false } = {}) {
  return (await query(`SELECT * FROM ai_keys ${enabledOnly ? 'WHERE enabled' : ''} ORDER BY priority, id`)).rows;
}
const pub = (k) => ({ id: k.id, provider: k.provider, provider_label: PROVIDERS[k.provider]?.label || k.provider, name: k.name, key_masked: mask(k.api_key),
  base_url: k.base_url, model: k.model, vision: k.vision, enabled: k.enabled, priority: k.priority, limit_day: k.limit_day });
async function createKey(b) {
  const p = PROVIDERS[b.provider];
  const pr = (await query('SELECT COALESCE(MAX(priority), 0) + 1 AS n FROM ai_keys')).rows[0].n;
  const { rows } = await query(`INSERT INTO ai_keys(provider, name, api_key, base_url, model, vision, enabled, priority, limit_day)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
  [b.provider, b.name || p.label, b.api_key.trim(), b.base_url || null, b.model || null, b.vision ?? p.vision, b.enabled ?? true, pr, b.limit_day || null]);
  return rows[0];
}
async function updateKey(id, b) {
  const f = []; const v = [];
  for (const c of ['name', 'base_url', 'model', 'vision', 'enabled', 'limit_day']) if (b[c] !== undefined) { v.push(b[c] === '' ? null : b[c]); f.push(`${c} = $${v.length}`); }
  if (b.api_key) { v.push(b.api_key.trim()); f.push(`api_key = $${v.length}`); }
  if (!f.length) return;
  v.push(id);
  const r = await query(`UPDATE ai_keys SET ${f.join(', ')}, updated_at = NOW() WHERE id = $${v.length} RETURNING id`, v);
  if (b.api_key) await query('UPDATE ai_key_state SET block_until = NULL WHERE key_id = $1', [id]); // khóa mới: hạn mức tính lại
  return r.rows[0];
}
const deleteKey = (id) => query('DELETE FROM ai_keys WHERE id = $1', [id]);
async function reorder(ids) { for (let i = 0; i < ids.length; i++) await query('UPDATE ai_keys SET priority = $1 WHERE id = $2', [i + 1, ids[i]]); }
async function status() {
  const ks = await listKeys({ enabledOnly: true });
  return { enabled: ks.length > 0, vision: ks.some((k) => k.vision) };
}
const config = status; // tương thích cũ

/* ---------- trạng thái / nhật ký ---------- */
async function setState(keyId, model, patch) {
  const cols = Object.keys(patch);
  await query(`INSERT INTO ai_key_state(key_id, model, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')})
    ON CONFLICT (key_id, model) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`, [keyId, model, ...cols.map((c) => patch[c])]);
}
const states = async (keyId) => Object.fromEntries((await query('SELECT * FROM ai_key_state WHERE key_id = $1', [keyId])).rows.map((r) => [r.model, r]));
async function logUse(r) {
  await query('INSERT INTO ai_usage(provider, key_id, model, purpose, status, in_tokens, out_tokens, user_id, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [r.provider, r.keyId, r.model, r.purpose || null, r.status, r.in || null, r.out || null, r.userId || null, r.error ? String(r.error).slice(0, 500) : null]).catch(() => {});
}
async function okCount(keyId, since, model = null) {
  return (await query(`SELECT COUNT(*)::int AS n FROM ai_usage WHERE key_id = $1 AND at >= $2 AND status = 200 ${model ? 'AND model = $3' : ''}`, model ? [keyId, since, model] : [keyId, since])).rows[0].n;
}
/** Đọc thông tin hạn mức trong lỗi 429 của Google: quotaId, quotaValue, retryDelay */
async function learn429(keyId, model, body) {
  const det = body?.error?.details || [];
  const qf = det.find((d) => /QuotaFailure/.test(d['@type'] || ''));
  const ri = det.find((d) => /RetryInfo/.test(d['@type'] || ''));
  let perDay = false; const patch = {};
  for (const v of qf?.violations || []) {
    const id = `${v.quotaId || ''} ${v.quotaMetric || ''}`;
    const val = Number(v.quotaValue);
    if (/PerDay/i.test(id)) { perDay = true; if (val > 0) patch.limit_day = val; } else if (/PerMinute/i.test(id) && /Request/i.test(id) && val > 0) patch.limit_min = val;
  }
  const delay = Number(String(ri?.retryDelay || '').replace(/s$/, '')) || 60;
  const until = perDay ? ptMidnight(true) : new Date(Date.now() + delay * 1000);
  await setState(keyId, model, { ...patch, block_until: until });
  return { perDay, until };
}

/* ---------- gọi từng hãng ---------- */
const imgOf = (p) => p.inline_data || p.inlineData;
async function callOnce(k, model, parts, json, signal) {
  const P = PROVIDERS[k.provider] || PROVIDERS.custom;
  const base = (k.base_url || (k.provider === 'gemini' && process.env.GEMINI_BASE) || P.base).replace(/\/+$/, '');
  let url; let headers = { 'Content-Type': 'application/json' }; let body;
  if (k.provider === 'gemini') {
    url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`; headers['x-goog-api-key'] = k.api_key;
    body = { contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2, ...(json ? { responseMimeType: 'application/json' } : {}) } };
  } else if (k.provider === 'anthropic') {
    url = `${base}/v1/messages`; headers = { ...headers, 'x-api-key': k.api_key, 'anthropic-version': '2023-06-01' };
    body = { model, max_tokens: 1024, temperature: 0.2, messages: [{ role: 'user', content: parts.map((p) => (imgOf(p) ? { type: /pdf/.test(imgOf(p).mime_type) ? 'document' : 'image', source: { type: 'base64', media_type: imgOf(p).mime_type, data: imgOf(p).data } } : { type: 'text', text: p.text })) }] };
  } else {
    url = `${base}/chat/completions`; headers.Authorization = `Bearer ${k.api_key}`;
    const hasImg = parts.some(imgOf);
    const content = hasImg ? parts.map((p) => (!imgOf(p) ? { type: 'text', text: p.text } : /pdf/.test(imgOf(p).mime_type)
      ? { type: 'file', file: { filename: 'hoa-don.pdf', file_data: `data:application/pdf;base64,${imgOf(p).data}` } }
      : { type: 'image_url', image_url: { url: `data:${imgOf(p).mime_type};base64,${imgOf(p).data}` } })) : parts.map((p) => p.text).join('\n');
    body = { model, temperature: 0.2, messages: [{ role: 'user', content }], ...(json && k.provider !== 'custom' ? { response_format: { type: 'json_object' } } : {}) };
  }
  const res = await fetch(url, { method: 'POST', signal, headers, body: JSON.stringify(body) });
  const b = await res.json().catch(() => ({}));
  let text = ''; let tin; let tout;
  if (k.provider === 'gemini') { text = (b.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''); tin = b.usageMetadata?.promptTokenCount; tout = b.usageMetadata?.candidatesTokenCount; }
  else if (k.provider === 'anthropic') { text = (b.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''); tin = b.usage?.input_tokens; tout = b.usage?.output_tokens; }
  else { text = b.choices?.[0]?.message?.content || ''; tin = b.usage?.prompt_tokens; tout = b.usage?.completion_tokens; }
  const err = res.ok ? null : (typeof b.error === 'string' ? b.error : b.error?.message) || b.message || `HTTP ${res.status}`;
  return { status: res.status, ok: res.ok, text, tin, tout, err, body: b, retryAfter: Number(res.headers.get('retry-after')) || null };
}

/**
 * Gọi AI theo thứ tự ưu tiên khóa. parts = [{text}|{inline_data:{mime_type,data}}].
 * Trả { text, model, key_id, key_name, provider }.
 */
async function generate(parts, { json = true, timeoutMs = 30000, purpose = null, userId = null, keyId = null } = {}) {
  const needImg = parts.some(imgOf);
  let keys = keyId ? (await query('SELECT * FROM ai_keys WHERE id = $1', [keyId])).rows : await listKeys({ enabledOnly: true });
  if (!keys.length) throw Object.assign(new Error('Chưa cấu hình khóa AI'), { status: 400, code: 'NO_KEY' });
  if (needImg) { keys = keys.filter((k) => k.vision); if (!keys.length) throw Object.assign(new Error('Chưa có khóa AI nào đọc được ảnh (DeepSeek chỉ đọc chữ)'), { status: 400, code: 'NO_KEY' }); }
  const errs = [];
  for (const k of keys) {
    const P = PROVIDERS[k.provider] || PROVIDERS.custom;
    const since = dayStart(tzOf(k));
    if (k.limit_day && await okCount(k.id, since) >= k.limit_day) { errs.push(Object.assign(new Error(`${k.name}: đã đạt hạn mức tự đặt ${k.limit_day} lượt/ngày`), { status: 429 })); continue; }
    const st = await states(k.id);
    const all = k.provider === 'gemini' ? [...new Set([k.model, ...GEMINI_MODELS].filter(Boolean))] : [k.model || P.model].filter(Boolean);
    if (!all.length) { errs.push(new Error(`${k.name}: chưa nhập model`)); continue; }
    const usable = [];
    for (const m of all) {
      if (st[m]?.block_until && new Date(st[m].block_until) > new Date()) continue;
      if (st[m]?.limit_manual && await okCount(k.id, since, m) >= st[m].limit_manual) continue;
      usable.push(m);
    }
    if (!usable.length) {
      const t = all.map((m) => st[m]?.block_until).filter((x) => x && new Date(x) > new Date()).sort()[0];
      errs.push(Object.assign(new Error(`${k.name}: hết lượt${t ? ` – mở lại lúc ${fmt(new Date(t))}` : ''}`), { status: 429 })); continue;
    }
    for (const m of usable) {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
      let r;
      try { r = await callOnce(k, m, parts, json, ctl.signal); } catch (e) {
        clearTimeout(tm);
        const net = /fetch failed|ENOTFOUND|ECONNREFUSED|certificate/i.test(`${e.message} ${e.cause?.code || ''} ${e.cause?.message || ''}`);
        await logUse({ provider: k.provider, keyId: k.id, model: m, purpose, userId, status: 0, error: e.message });
        errs.push(Object.assign(new Error(e.name === 'AbortError' ? `${k.name}: phản hồi quá lâu` : net ? `${k.name}: máy chủ không kết nối được ${new URL(k.base_url || P.base || 'http://x').host} (${e.cause?.message || e.message}) – kiểm tra Internet / firewall` : `${k.name}: ${e.message}`), { status: 502 }));
        break; // lỗi mạng -> sang khóa khác
      }
      clearTimeout(tm);
      await logUse({ provider: k.provider, keyId: k.id, model: m, purpose, userId, status: r.status, in: r.tin, out: r.tout, error: r.err });
      if (r.ok) {
        if (st[m]?.block_until) await setState(k.id, m, { block_until: null }).catch(() => {});
        if (!r.text) { errs.push(new Error(`${k.name}: không trả kết quả (ảnh bị chặn hoặc trống)`)); continue; }
        return { text: r.text, model: m, key_id: k.id, key_name: k.name, provider: k.provider };
      }
      if (r.status === 401 || r.status === 403 || (r.status === 400 && /api.?key/i.test(r.err))) {
        errs.push(Object.assign(new Error(`${k.name}: khóa API không hợp lệ hoặc bị từ chối (${r.err})`), { status: 400 })); break;
      }
      if (r.status === 429 || (r.status === 402) || /insufficient_quota|credit balance|billing/i.test(r.err)) {
        if (k.provider === 'gemini' && r.status === 429) {
          const q = await learn429(k.id, m, r.body);
          errs.push(Object.assign(new Error(q.perDay ? `${k.name}: hết lượt miễn phí trong ngày của ${m} – mở lại lúc ${fmt(q.until)}` : `${k.name}: gọi quá nhanh (${m}) – thử lại sau ít giây`), { status: 429 }));
        } else {
          const money = r.status === 402 || /insufficient_quota|credit balance|billing/i.test(r.err);
          const until = money ? dayStart(tzOf(k), true) : new Date(Date.now() + (r.retryAfter || 60) * 1000);
          await setState(k.id, m, { block_until: until });
          errs.push(Object.assign(new Error(money ? `${k.name}: hết tiền / hết hạn mức tài khoản (${r.err})` : `${k.name}: gọi quá nhanh – thử lại sau ít giây`), { status: 429 }));
        }
        continue;
      }
      errs.push(Object.assign(new Error(`${k.name} (${m}): ${r.err}`), { status: 400 }));
      // 404 (không có model) / 5xx -> thử model kế tiếp
    }
  }
  const e = new Error(errs.map((x) => x.message).join(' · ') || 'Không gọi được AI');
  e.status = errs.every((x) => x.status === 429) ? 429 : errs.some((x) => x.status === 502) && errs.every((x) => x.status !== 400) ? 502 : 400;
  throw e;
}

/* ---------- thống kê lượt dùng ---------- */
async function usage() {
  const keys = await listKeys();
  const out = [];
  for (const k of keys) {
    const start = dayStart(tzOf(k)); const reset = dayStart(tzOf(k), true);
    const { rows } = await query(`SELECT model, COUNT(*) FILTER (WHERE at >= $2)::int AS today, COUNT(*) FILTER (WHERE at >= $2 AND status = 200)::int AS ok_today,
        COUNT(*) FILTER (WHERE at >= NOW() - INTERVAL '1 minute')::int AS last_min, COUNT(*) FILTER (WHERE at >= $2 AND status = 429)::int AS limited_today,
        COALESCE(SUM(COALESCE(in_tokens, 0) + COALESCE(out_tokens, 0)) FILTER (WHERE at >= $2), 0)::int AS tokens_today, MAX(at) AS last_at
      FROM ai_usage WHERE key_id = $1 AND at >= NOW() - INTERVAL '8 days' GROUP BY model ORDER BY today DESC`, [k.id, start]);
    const st = await states(k.id);
    const P = PROVIDERS[k.provider] || PROVIDERS.custom;
    const cur = k.model || P.model || null;
    const names = [...new Set([cur, ...rows.map((r) => r.model), ...Object.keys(st).filter((m) => st[m].limit_manual || st[m].limit_day)].filter(Boolean))];
    const now = new Date();
    const models = names.map((m) => {
      const r = rows.find((x) => x.model === m) || { today: 0, ok_today: 0, last_min: 0, limited_today: 0, tokens_today: 0, last_at: null };
      const s = st[m] || {};
      const day = s.limit_manual || s.limit_day || null;
      const blocked = s.block_until && new Date(s.block_until) > now ? new Date(s.block_until).toISOString() : null;
      return { model: m, ...r, used: r.ok_today, limit_day: day, limit_day_source: s.limit_manual ? 'manual' : day ? 'google' : null, limit_min: s.limit_min || null,
        remaining: blocked && new Date(blocked) >= new Date(reset.getTime() - 60000) ? 0 : day ? Math.max(0, day - r.ok_today) : null, blocked_until: blocked };
    });
    const used = rows.reduce((s, r) => s + r.ok_today, 0);
    const days = (await query(`SELECT COUNT(*) FILTER (WHERE status = 200)::int AS ok FROM ai_usage WHERE key_id = $1 AND at >= NOW() - INTERVAL '7 days'`, [k.id])).rows[0].ok;
    out.push({ ...pub(k), reset_at: reset.toISOString(), current: cur, used, week: days,
      tokens_today: rows.reduce((s, r) => s + r.tokens_today, 0), remaining: k.limit_day ? Math.max(0, k.limit_day - used) : null,
      exhausted: k.limit_day ? used >= k.limit_day : false, models });
  }
  return { keys: out, providers: PROVIDERS };
}
async function setManualLimit(keyId, model, n) { await setState(keyId, model, { limit_manual: n || null }); }
/** Lượt còn lại ước tính cho khóa + model vừa dùng */
async function remainingFor(keyId, model) {
  const k = (await usage()).keys.find((x) => x.id === keyId);
  if (!k) return null;
  const m = k.models.find((x) => x.model === model);
  const vals = [m?.remaining, k.remaining].filter((x) => x != null);
  return vals.length ? Math.min(...vals) : null;
}

/** Nhận diện thiết bị trong ảnh -> { name, brand, model, serial, category, kind, unit, note } */
async function identifyAsset(base64, mime, categories, opts = {}) {
  const prompt = `Bạn là trợ lý quản lý tài sản văn phòng / công cụ dụng cụ của công ty Việt Nam.
Nhìn ảnh và nhận diện đồ vật chính (thiết bị CNTT, đồ điện tử, dụng cụ cầm tay, phụ kiện…). Đọc cả chữ trên tem/nhãn nếu có.
Trả về DUY NHẤT một JSON:
{"name": "tên ngắn gọn bằng tiếng Việt, có hãng + model nếu thấy (VD: Laptop Dell Latitude 5440, Tô vít dẹt Stanley 6x150mm, Bút trình chiếu Logitech R400)",
 "brand": "hãng hoặc null", "model": "model hoặc null", "serial": "số serial / service tag nếu đọc được, không đoán, hoặc null",
 "category": "một trong: ${categories.join(' | ')} (chọn gần nhất, hoặc null)",
 "kind": "unit nếu là thiết bị có giá trị quản lý từng chiếc (laptop, máy chiếu, màn hình, máy in, điện thoại…), qty nếu là dụng cụ/phụ kiện nhỏ quản lý theo số lượng (tô vít, kìm, bút chiếu, chuột, cáp…)",
 "unit": "đơn vị tính (cái, bộ, chiếc…)", "count": số lượng đồ vật giống nhau thấy trong ảnh (số nguyên),
 "note": "mô tả ngắn tình trạng / màu sắc nếu đáng chú ý, hoặc null"}`;
  const r = await generate([{ inline_data: { mime_type: mime || 'image/jpeg', data: base64 } }, { text: prompt }], { purpose: 'asset-photo', userId: opts.userId });
  let j;
  try { j = JSON.parse((r.text.match(/\{[\s\S]*\}|\[[\s\S]*\]/) || [r.text])[0]); } catch { throw new Error('AI trả kết quả không đọc được'); }
  if (Array.isArray(j)) j = j[0] || {};
  const s = (v) => (v == null || v === 'null' || v === '' ? null : String(v).trim());
  return { name: s(j.name), brand: s(j.brand), model: s(j.model), serial: s(j.serial), category: s(j.category), kind: j.kind === 'qty' || j.kind === 'unit' ? j.kind : null,
    unit: s(j.unit), count: Number(j.count) > 0 ? Math.round(Number(j.count)) : null, note: s(j.note), ai_model: r.model, ai_key_id: r.key_id, ai_key_name: r.key_name, ai_provider: r.provider };
}

module.exports = { PROVIDERS, GEMINI_MODELS, listKeys, pub, createKey, updateKey, deleteKey, reorder, status, config, generate, identifyAsset, usage, setManualLimit, remainingFor, ptMidnight, dayStart, mask };
