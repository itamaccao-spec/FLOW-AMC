/** Cấu hình trường hồ sơ: ẩn trường có sẵn, thêm trường tùy chỉnh */
const {
  ah, fieldConfig, httpError, query, validate, z,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/field-config', ah(async (req, res) => res.json(await fieldConfig())));
  router.put('/field-config', ah(async (req, res) => {
    if (req.user.role !== 'admin' && !(req.user.app_admin || []).includes('hrm')) throw httpError(403, 'Chỉ quản trị hệ thống / quản trị ứng dụng Nhân sự được cấu hình trường');
    const b = validate(z.object({
      hidden: z.array(z.string().max(60)).max(200).default([]),
      custom: z.array(z.object({
        key: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, 'mã trường chỉ gồm chữ thường không dấu, số, _'),
        label: z.string().trim().min(1).max(120),
        section: z.string().trim().max(60).default('Khác'),
        type: z.enum(['text', 'textarea', 'number', 'integer', 'date', 'select']).default('text'),
        options: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
      })).max(100).default([]),
    }), req.body);
    const keys = new Set();
    for (const f of b.custom) { if (keys.has(f.key)) throw httpError(400, `Trùng mã trường "${f.key}"`); keys.add(f.key); }
    b.hidden = b.hidden.filter((k) => !['full_name', 'employee_code', 'id_number'].includes(k));
    await query(`INSERT INTO settings(key, value) VALUES ('hr_field_config', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(b)]);
    require('../../lib/util').clearSettingsCache();
    res.json(b);
  }));
};
