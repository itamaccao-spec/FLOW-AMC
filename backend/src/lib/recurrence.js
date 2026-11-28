/** Sinh công việc lặp lại (chạy mỗi lần bộ nhắc việc chạy + khi khởi động) */
const { query, tx } = require('../db');
const { notify } = require('./util');

function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function matches(r, d) {
  const wd = d.getDay() === 0 ? 7 : d.getDay();
  if (r.frequency === 'monthly') {
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() === Math.min(r.month_day || 1, last);
  }
  return (r.weekdays || []).includes(wd);
}

async function createFromRecurrence(r, dateStr) {
  const a = (await query('SELECT id, company_id, department_id FROM users WHERE id=$1 AND is_active', [r.assignee_id])).rows[0];
  if (!a) return null;
  const due = new Date(dateStr + 'T00:00:00'); due.setDate(due.getDate() + (r.due_days || 0));
  return tx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO tasks(title, description, company_id, department_id, assigner_id, assignee_id, priority, start_date, due_date,
                         project_id, group_id, progress_mode, recurrence_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [r.title, r.description, a.company_id, a.department_id, r.assigner_id, a.id, r.priority, dateStr, ymd(due),
       r.project_id, r.group_id, r.checklist?.length ? 'checklist' : 'manual', r.id]);
    const tid = rows[0].id;
    let i = 0;
    for (const item of r.checklist || []) await c.query('INSERT INTO task_checklist(task_id, content, sort_order) VALUES ($1,$2,$3)', [tid, item, i++]);
    await c.query(`INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,0,'todo','Tạo tự động từ công việc lặp lại')`, [tid, r.assigner_id]);
    await c.query('UPDATE task_recurrences SET last_run = $1 WHERE id = $2', [dateStr, r.id]);
    await notify([a.id], `Công việc định kỳ: ${r.title}`, `/tasks/${tid}`, c);
    return tid;
  });
}

async function runRecurrences(now = new Date()) {
  const today = ymd(now);
  const { rows } = await query(
    `SELECT * FROM task_recurrences WHERE is_active AND start_date <= $1::date AND (end_date IS NULL OR end_date >= $1::date)
       AND (last_run IS NULL OR last_run < $1::date)`, [today]);
  let n = 0;
  for (const r of rows) if (matches(r, now)) { if (await createFromRecurrence(r, today)) n++; }
  return n;
}

module.exports = { runRecurrences, createFromRecurrence, matches };
