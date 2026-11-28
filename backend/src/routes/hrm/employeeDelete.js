/** Xoá hồ sơ nhân sự (đơn lẻ và hàng loạt) */
const {
  ah, can, guard, httpError, loadEmp, query, today, tx, validate, z,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /**
   * Xóa nhiều nhân sự: scope = selected (theo danh sách tích chọn) | not_synced (không nhập từ Fastwork = dữ liệu ảo cũ) | all
   *  dry_run = true: chỉ đếm. Không bao giờ xóa quản trị hệ thống và chính mình.
   */
  router.post('/employees/bulk-delete', ah(async (req, res) => {
    if (req.user.role !== 'admin' && can(req.user, 'hrm_profile', 'delete') !== 'group') throw httpError(403, 'Chỉ quản trị hệ thống được xóa hàng loạt');
    const b = validate(z.object({ scope: z.enum(['selected', 'not_synced', 'all']), ids: z.array(z.coerce.number().int()).max(20000).default([]),
      dry_run: z.boolean().default(false), confirm: z.string().optional() }), req.body);
    const params = [req.user.id];
    const where = [`u.id <> $1`, `u.role <> 'admin'`];
    if (b.scope === 'selected') { params.push(b.ids); where.push(`u.id = ANY($${params.length}::int[])`); }
    if (b.scope === 'not_synced') where.push(`COALESCE(p.synced_from, '') <> 'fastwork'`);
    const { rows } = await query(`SELECT u.id, u.full_name FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE ${where.join(' AND ')} ORDER BY u.full_name`, params);
    if (b.dry_run) return res.json({ count: rows.length, sample: rows.slice(0, 15).map((r) => r.full_name) });
    if (b.confirm !== 'XOA') throw httpError(400, 'Gõ XOA để xác nhận xóa');
    const n = await tx((c) => require('../../lib/purgeUsers').purgeUsers(c, rows.map((r) => r.id), req.user.id));
    res.json({ deleted: n });
  }));
  router.delete('/employees/:id(\\d+)', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    guard(req.user, 'hrm_profile', 'delete', e);
    if (e.id === req.user.id) throw httpError(400, 'Không thể xóa chính mình');
    try {
      await query('DELETE FROM users WHERE id=$1', [e.id]);
      res.json({ ok: true });
    } catch (er) {
      if (er.code !== '23503') throw er;
      // đã có dữ liệu báo cáo / công việc -> chỉ cho nghỉ việc + khóa tài khoản
      await query(`UPDATE users SET is_active = FALSE WHERE id=$1`, [e.id]);
      await query(`UPDATE employee_profiles SET work_status='resigned', resign_date=COALESCE(resign_date, $2::date) WHERE user_id=$1`, [e.id, today()]);
      res.json({ ok: true, deactivated: true, message: 'Nhân sự đã có dữ liệu công việc/báo cáo nên chuyển sang "Đã nghỉ việc" và khóa tài khoản (không xóa)' });
    }
  }));
};
