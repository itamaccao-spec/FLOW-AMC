/** Khen thưởng / kỷ luật */
const {
  ah, guard, httpError, loadEmp, moneyOpt, notify, query, str, validate, z,
} = require('./_shared');

/* ===================== KHEN THƯỞNG / KỶ LUẬT ===================== */
const rewardSchema = z.object({ kind: z.enum(['reward', 'discipline']), decision_no: str(60), decision_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), title: z.string().trim().min(1).max(500), amount: moneyOpt, note: str(5000) });

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.post('/employees/:id(\\d+)/rewards', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    guard(req.user, 'reward', 'create', e);
    const b = validate(rewardSchema, req.body);
    const r = await query(`INSERT INTO employee_rewards(user_id, kind, decision_no, decision_date, title, amount, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [e.id, b.kind, b.decision_no, b.decision_date, b.title, b.amount, b.note, req.user.id]);
    await notify([e.id], `${b.kind === 'reward' ? '🏆 Bạn được khen thưởng' : '⚠ Quyết định kỷ luật'}: ${b.title}`, `/hrm/employees/${e.id}`);
    res.status(201).json({ id: r.rows[0].id });
  }));
  router.delete('/rewards/:rid(\\d+)', ah(async (req, res) => {
    const r = (await query('SELECT user_id FROM employee_rewards WHERE id=$1', [req.params.rid])).rows[0];
    if (!r) throw httpError(404, 'Không tìm thấy');
    guard(req.user, 'reward', 'delete', await loadEmp(r.user_id));
    await query('DELETE FROM employee_rewards WHERE id=$1', [req.params.rid]);
    res.json({ ok: true });
  }));
};
