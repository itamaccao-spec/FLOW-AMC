const router = require('express').Router();
const { query } = require('../db');
const { requireAuth } = require('../lib/auth');
const { ah } = require('../lib/util');

router.use(requireAuth);

router.get('/', ah(async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50',
    [req.user.id]
  );
  const unread = (await query('SELECT COUNT(*) AS n FROM notifications WHERE user_id=$1 AND NOT is_read', [req.user.id])).rows[0].n;
  res.json({ unread, items: rows });
}));

router.post('/read-all', ah(async (req, res) => {
  await query('UPDATE notifications SET is_read=TRUE WHERE user_id=$1 AND NOT is_read', [req.user.id]);
  res.json({ ok: true });
}));

router.post('/:id(\\d+)/read', ah(async (req, res) => {
  await query('UPDATE notifications SET is_read=TRUE WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  res.json({ ok: true });
}));

module.exports = router;
