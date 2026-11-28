/**
 * Nhắc việc tự động (chạy nền mỗi 15 phút, chống gửi trùng bằng bảng reminder_log)
 *  - Việc sắp đến hạn (hạn = ngày mai) -> nhắc người thực hiện
 *  - Việc đã quá hạn -> nhắc người thực hiện + người giao (1 lần / ngày)
 *  - Báo cáo ngày: trước hạn X phút chưa nộp -> nhắc nhân viên
 *  - Sau hạn báo cáo ngày -> gửi trưởng phòng danh sách người chưa nộp
 */
const { query } = require('../db');
const { notify, getSettings } = require('./util');
const { today, nowLocal, addDays, deadlineOf, fmt } = require('./period');

/** Ghi khóa; trả về true nếu chưa từng gửi */
async function once(key) {
  const { rowCount } = await query('INSERT INTO reminder_log(key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
  return rowCount > 0;
}

const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
const isWorkday = (d) => { const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); return dow !== 0; }; // nghỉ Chủ nhật

async function runReminders(opts = {}) {
  const settings = await getSettings();
  if (String(settings.reminders_enabled ?? '1') === '0' && !opts.force) return { skipped: true };
  const d = opts.date || today();
  const now = opts.time || nowLocal().time;
  const stats = { due_soon: 0, overdue: 0, report: 0, manager: 0 };
  const OPEN = `t.status IN ('todo','in_progress')`;
  const off = require('./features').effectiveOff(settings); // ứng dụng đang tắt thì không nhắc

  // 1. Việc đến hạn ngày mai
  const soon = off.includes('work') ? [] : (await query(
    `SELECT t.id, t.title, t.assignee_id, t.due_date FROM tasks t WHERE ${OPEN} AND t.due_date = $1::date`, [addDays(d, 1)]
  )).rows;
  for (const t of soon) {
    if (await once(`due:${t.id}:${d}`)) {
      await notify([t.assignee_id], `⏰ Việc "${t.title}" đến hạn ngày mai (${fmt(t.due_date)})`, `/tasks/${t.id}`);
      stats.due_soon++;
    }
  }

  // 2. Việc quá hạn (nhắc 1 lần mỗi ngày)
  const over = off.includes('work') ? [] : (await query(
    `SELECT t.id, t.title, t.assignee_id, t.assigner_id, t.due_date FROM tasks t WHERE ${OPEN} AND t.due_date < $1::date`, [d]
  )).rows;
  for (const t of over) {
    if (await once(`over:${t.id}:${d}`)) {
      const days = Math.round((new Date(d) - new Date(t.due_date)) / 86400000);
      await notify([t.assignee_id, t.assigner_id !== t.assignee_id ? t.assigner_id : null],
        `⚠️ Việc "${t.title}" đã quá hạn ${days} ngày`, `/tasks/${t.id}`);
      stats.overdue++;
    }
  }

  // 3 + 4. Báo cáo ngày
  if (isWorkday(d) && !off.includes('report')) {
    const dl = deadlineOf('daily', d, settings);
    const before = parseInt(settings.report_remind_before_min ?? '60', 10);
    const nowMin = toMin(now);
    const dlMin = toMin(dl.time);
    const missing = (await query(
      `SELECT u.id, u.department_id FROM users u
        WHERE u.is_active AND u.role IN ('employee','manager')
          AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.user_id = u.id AND r.type = 'daily' AND r.period_start = $1::date AND r.status <> 'draft')`,
      [d]
    )).rows;
    if (nowMin >= dlMin - before && nowMin < dlMin) {
      for (const u of missing) {
        if (await once(`rep:${u.id}:${d}`)) {
          await notify([u.id], `📝 Bạn chưa nộp báo cáo ngày ${fmt(d)} — hạn nộp ${dl.time}`, `/reports/new?type=daily`);
          stats.report++;
        }
      }
    }
    if (nowMin >= dlMin) {
      const byDept = {};
      missing.forEach((u) => { if (u.department_id) (byDept[u.department_id] ||= []).push(u.id); });
      for (const [deptId, ids] of Object.entries(byDept)) {
        const mgrs = (await query(`SELECT id FROM users WHERE department_id=$1 AND role='manager' AND is_active`, [deptId])).rows.map((r) => r.id);
        const notMe = ids.filter((id) => !mgrs.includes(id));
        if (!notMe.length || !mgrs.length) continue;
        if (await once(`mgr:${deptId}:${d}`)) {
          await notify(mgrs, `📋 ${notMe.length} nhân viên chưa nộp báo cáo ngày ${fmt(d)}`, `/submission?type=daily&date=${d}`);
          stats.manager++;
        }
      }
    }
  }
  // Thiết bị mượn: nhắc trước 1 ngày và khi quá hạn (mỗi ngày 1 lần, từ 8h)
  if (toMin(now) >= toMin('08:00') && !off.includes('asset')) {
    const loans = (await query(
      `SELECT l.id, l.borrower_id, l.lent_by, l.due_date, l.qty, a.id AS asset_id, a.code, a.name, a.unit, COALESCE(u.full_name, l.borrower_name) AS borrower
         FROM asset_loans l JOIN assets a ON a.id = l.asset_id LEFT JOIN users u ON u.id = l.borrower_id
        WHERE l.returned_at IS NULL AND l.due_date IS NOT NULL AND l.due_date <= $1::date`, [addDays(d, 1)])).rows;
    for (const l of loans) {
      const late = l.due_date < d;
      if (!(await once(`asset:${l.id}:${d}`))) continue;
      const what = `${l.qty > 1 ? `${l.qty} ${l.unit} ` : ''}${l.name} (${l.code})`;
      if (late) {
        await notify([l.borrower_id], `⏰ Quá hạn trả ${what} từ ${fmt(l.due_date)} – vui lòng trả thiết bị`, `/assets/${l.asset_id}`);
        await notify([l.lent_by], `⏰ ${l.borrower} chưa trả ${what} (hạn ${fmt(l.due_date)})`, '/assets?tab=loans&status=overdue');
      } else if (l.due_date > d) await notify([l.borrower_id], `🔔 Ngày mai đến hạn trả ${what}`, `/assets/${l.asset_id}`);
      stats.asset = (stats.asset || 0) + 1;
    }
  }
  // dọn log cũ > 60 ngày
  await query(`DELETE FROM reminder_log WHERE sent_at < NOW() - INTERVAL '60 days'`);
  return stats;
}

let timer = null;
function startReminderScheduler(intervalMs = 15 * 60 * 1000) {
  if (timer) return;
  const tick = () => {
    runReminders().catch((e) => console.error('[reminders]', e.message));
    require('./recurrence').runRecurrences().catch((e) => console.error('[recurrence]', e.message));
  };
  setTimeout(tick, 20000).unref();
  timer = setInterval(tick, intervalMs);
  timer.unref();
  console.log('[reminders] Đã bật nhắc việc tự động (15 phút/lần)');
}

module.exports = { runReminders, startReminderScheduler };
