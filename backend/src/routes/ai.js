/** Cấu hình kết nối AI nhiều hãng (Gemini, OpenAI, Claude, DeepSeek, tùy chỉnh) – quản trị hệ thống */
const router = require('express').Router();
const { z } = require('zod');
const { requireAuth, requireRole } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const A = require('../lib/ai');

router.use(requireAuth);
router.get('/status', ah(async (req, res) => res.json(await A.status())));
/** Lượt dùng / hạn mức còn lại theo từng khóa (ước tính theo nhật ký của app + hạn mức hãng báo) */
router.get('/usage', ah(async (req, res) => res.json(await A.usage())));

const admin = requireRole('admin');
const url = z.string().trim().max(300).regex(/^https?:\/\/[^\s]+$/i, 'Địa chỉ API phải bắt đầu bằng http:// hoặc https://');
const base = {
  name: z.string().trim().min(1).max(80),
  base_url: z.union([url, z.literal(''), z.null()]).optional(),
  model: z.string().trim().max(100).optional().nullable(),
  vision: z.boolean().optional(),
  enabled: z.boolean().optional(),
  limit_day: z.union([z.coerce.number().int().min(1).max(10000000), z.literal(''), z.null()]).optional(),
};
router.get('/keys', admin, ah(async (req, res) => res.json({ keys: (await A.listKeys()).map(A.pub), providers: A.PROVIDERS })));
router.post('/keys', admin, ah(async (req, res) => {
  const b = validate(z.object({ provider: z.enum(Object.keys(A.PROVIDERS)), api_key: z.string().trim().min(6, 'Khóa API quá ngắn').max(400), ...base, name: base.name.optional() }), req.body);
  if (b.provider === 'custom' && !b.base_url) throw httpError(400, 'Hãng tùy chỉnh cần nhập địa chỉ API (VD https://openrouter.ai/api/v1)');
  if (b.provider === 'custom' && !b.model) throw httpError(400, 'Hãng tùy chỉnh cần nhập tên model');
  res.json(A.pub(await A.createKey(b)));
}));
router.put('/keys/:id', admin, ah(async (req, res) => {
  const b = validate(z.object({ api_key: z.string().trim().max(400).optional(), ...base, name: base.name.optional() }), req.body);
  if (!(await A.updateKey(+req.params.id, b)) && Object.keys(b).length) throw httpError(404, 'Không tìm thấy khóa');
  res.json({ ok: true });
}));
router.delete('/keys/:id', admin, ah(async (req, res) => { await A.deleteKey(+req.params.id); res.json({ ok: true }); }));
router.post('/keys/order', admin, ah(async (req, res) => {
  const { ids } = validate(z.object({ ids: z.array(z.coerce.number().int()).min(1) }), req.body);
  await A.reorder(ids); res.json({ ok: true });
}));
router.put('/limit', admin, ah(async (req, res) => {
  const b = validate(z.object({ key_id: z.coerce.number().int(), model: z.string().trim().min(2).max(100), limit_day: z.union([z.coerce.number().int().min(1).max(10000000), z.literal(''), z.null()]).optional() }), req.body);
  await A.setManualLimit(b.key_id, b.model, b.limit_day || null);
  res.json({ ok: true });
}));
/** Thử kết nối: hỏi AI 1 câu ngắn (1 khóa cụ thể, hoặc theo thứ tự ưu tiên) */
router.post('/test', admin, ah(async (req, res) => {
  const t0 = Date.now();
  const r = await A.generate([{ text: 'Trả lời đúng một từ: OK' }], { json: false, timeoutMs: 20000, purpose: 'test', userId: req.user.id, keyId: req.body?.key_id ? +req.body.key_id : null });
  res.json({ ok: true, model: r.model, key_name: r.key_name, reply: r.text.trim().slice(0, 40), ms: Date.now() - t0 });
}));
module.exports = router;
