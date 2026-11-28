/**
 * Xóa hẳn nhân sự kèm dữ liệu của họ (dùng để dọn nhân sự ảo / dữ liệu mẫu).
 *  - Dữ liệu "của người đó" (báo cáo, công việc được giao/đã giao, bình luận, cập nhật tiến độ) bị xóa
 *  - Cột "người tạo / người duyệt" ở chứng từ khác: để trống nếu được, không thì chuyển sang người thực hiện xóa
 */
const OWN = new Set(['reports.user_id', 'report_comments.user_id', 'tasks.assignee_id', 'tasks.assigner_id', 'task_updates.user_id', 'task_comments.user_id']);

async function purgeUsers(c, ids, actorId) {
  if (!ids.length) return 0;
  const { rows: fks } = await c.query(
    `SELECT kcu.table_name AS t, kcu.column_name AS col, rc.delete_rule AS rule, col.is_nullable = 'YES' AS nullable
       FROM information_schema.referential_constraints rc
       JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = rc.constraint_name AND kcu.table_schema = 'public'
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = rc.unique_constraint_name
       JOIN information_schema.columns col ON col.table_name = kcu.table_name AND col.column_name = kcu.column_name AND col.table_schema = 'public'
      WHERE ccu.table_name = 'users' AND rc.delete_rule NOT IN ('CASCADE', 'SET NULL')`);
  // xóa trước dữ liệu thuộc về họ (đầu việc trước để kéo theo dữ liệu con)
  const order = [...fks].sort((a, b) => (OWN.has(`${b.t}.${b.col}`) - OWN.has(`${a.t}.${a.col}`)) || (a.t === 'tasks' ? -1 : b.t === 'tasks' ? 1 : 0));
  for (const f of order) {
    const key = `${f.t}.${f.col}`;
    if (OWN.has(key)) {
      if (f.t === 'tasks') {
        // việc con của các việc sắp xóa
        await c.query(`DELETE FROM tasks WHERE parent_id IN (SELECT id FROM tasks WHERE ${f.col} = ANY($1::int[]))`, [ids]).catch(() => {});
      }
      await c.query(`DELETE FROM ${f.t} WHERE ${f.col} = ANY($1::int[])`, [ids]);
    }
  }
  for (const f of order) {
    if (OWN.has(`${f.t}.${f.col}`)) continue;
    if (f.nullable) await c.query(`UPDATE ${f.t} SET ${f.col} = NULL WHERE ${f.col} = ANY($1::int[])`, [ids]);
    else await c.query(`UPDATE ${f.t} SET ${f.col} = $2 WHERE ${f.col} = ANY($1::int[])`, [ids, actorId]);
  }
  const r = await c.query('DELETE FROM users WHERE id = ANY($1::int[])', [ids]);
  return r.rowCount;
}

module.exports = { purgeUsers };
