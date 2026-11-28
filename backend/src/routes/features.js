/** Bật / tắt ứng dụng & tính năng toàn hệ thống (chỉ admin sửa) */
const router = require('express').Router();
const { z } = require('zod');
const { query } = require('../db');
const { requireAuth, requireRole } = require('../lib/auth');
const { ah, validate, clearSettingsCache, getSettings } = require('../lib/util');
const F = require('../lib/features');

router.use(requireAuth);
router.get('/', ah(async (req, res) => {
  const s = await getSettings();
  res.json({ items: F.catalog(), off: F.offList(s), effective: F.effectiveOff(s) });
}));
router.put('/', requireRole('admin'), ah(async (req, res) => {
  const codes = new Set(F.FEATURES.map((f) => f.code));
  const { off } = validate(z.object({ off: z.array(z.string().max(40)).max(100) }), req.body);
  const clean = [...new Set(off.filter((c) => codes.has(c)))];
  await query(`INSERT INTO settings(key, value) VALUES ('features_off', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(clean)]);
  clearSettingsCache();
  const s = await getSettings();
  res.json({ items: F.catalog(), off: F.offList(s), effective: F.effectiveOff(s) });
}));
module.exports = router;
