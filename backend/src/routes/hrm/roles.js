/** Nhóm quyền */
const {
  ACTION_LABEL, MODULES, ah, can, httpError, query, requireRole, str, tx, validate, z,
} = require('./_shared');

/* ===================== NHÓM QUYỀN ===================== */
const roleSchema = z.object({
  name: z.string().trim().min(1).max(120), description: str(2000), scope: z.enum(['own', 'department', 'company', 'group']),
  permissions: z.record(z.string(), z.array(z.string())).transform((p) => Object.fromEntries(Object.entries(p)
    .filter(([m]) => MODULES[m]).map(([m, acts]) => [m, acts.filter((a) => MODULES[m].actions.includes(a))]).filter(([, a]) => a.length))),
  user_ids: z.array(z.coerce.number().int()).optional(),
});
async function saveRole(req, id) {
  const b = validate(roleSchema, req.body);
  return tx(async (c) => {
    let rid = id;
    if (id) await c.query('UPDATE roles SET name=$1, description=$2, scope=$3, permissions=$4 WHERE id=$5', [b.name, b.description, b.scope, JSON.stringify(b.permissions), id]);
    else rid = (await c.query('INSERT INTO roles(name, description, scope, permissions) VALUES ($1,$2,$3,$4) RETURNING id', [b.name, b.description, b.scope, JSON.stringify(b.permissions)])).rows[0].id;
    if (b.user_ids) {
      await c.query('DELETE FROM user_roles WHERE role_id=$1', [rid]);
      for (const u of b.user_ids) await c.query('INSERT INTO user_roles(user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u, rid]);
    }
    return rid;
  });
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/roles', ah(async (req, res) => {
    if (req.user.role !== 'admin' && !can(req.user, 'account', 'view')) throw httpError(403, 'Không có quyền');
    const { rows } = await query(`SELECT r.*, COALESCE(json_agg(json_build_object('id', u.id, 'full_name', u.full_name)) FILTER (WHERE u.id IS NOT NULL), '[]') AS users
         FROM roles r LEFT JOIN user_roles ur ON ur.role_id = r.id LEFT JOIN users u ON u.id = ur.user_id GROUP BY r.id ORDER BY r.is_system DESC, r.name`);
    res.json({ items: rows, modules: MODULES, actions: ACTION_LABEL });
  }));
  router.post('/roles', requireRole('admin'), ah(async (req, res) => res.status(201).json({ id: await saveRole(req) })));
  router.put('/roles/:rid(\\d+)', requireRole('admin'), ah(async (req, res) => { await saveRole(req, Number(req.params.rid)); res.json({ ok: true }); }));
  router.delete('/roles/:rid(\\d+)', requireRole('admin'), ah(async (req, res) => { await query('DELETE FROM roles WHERE id=$1', [req.params.rid]); res.json({ ok: true }); }));
};
