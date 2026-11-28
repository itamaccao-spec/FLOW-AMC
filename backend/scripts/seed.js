/**
 * Tạo dữ liệu ban đầu
 *   npm run seed            -> chỉ tạo tài khoản admin (admin / Admin@123)
 *   npm run seed -- --demo  -> thêm dữ liệu mẫu: 2 công ty, 6 phòng ban, nhân sự, báo cáo, đầu việc
 * Mật khẩu mặc định tài khoản mẫu: 123456
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');
const { getPeriod, addDays, today } = require('../src/lib/period');

const DEMO = process.argv.includes('--demo');

(async () => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const adminExists = (await c.query(`SELECT 1 FROM users WHERE username='admin'`)).rows[0];
    if (!adminExists) {
      await c.query(
        `INSERT INTO users(employee_code, username, password_hash, full_name, role, position)
         VALUES ('ADMIN','admin',$1,'Quản trị hệ thống','admin','Quản trị CNTT')`,
        [await bcrypt.hash('Admin@123', 10)]
      );
      console.log('✓ Tạo tài khoản admin / Admin@123 (hãy đổi mật khẩu ngay sau khi đăng nhập)');
    }

    if (DEMO) {
      if ((await c.query('SELECT 1 FROM companies LIMIT 1')).rows[0]) {
        console.log('! Đã có dữ liệu công ty, bỏ qua dữ liệu mẫu');
      } else {
        await seedDemo(c);
      }
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    console.error('✗ Lỗi seed:', e);
    process.exitCode = 1;
  } finally {
    c.release();
    await pool.end();
  }
})();

async function seedDemo(c) {
  const pw = await bcrypt.hash('123456', 10);
  const companies = [
    { code: 'VPTD', name: 'Văn phòng Tập đoàn AMACCAO', depts: [['HCNS', 'Phòng Hành chính – Nhân sự'], ['TCKT', 'Phòng Tài chính – Kế toán'], ['CNTT', 'Phòng Công nghệ thông tin']] },
    { code: 'NMDR', name: 'Công ty Năng lượng Môi trường (Nhà máy điện rác)', depts: [['VH', 'Phòng Vận hành'], ['KT', 'Phòng Kỹ thuật – Bảo trì'], ['MT', 'Phòng Môi trường – Quan trắc']] },
  ];
  const firstNames = ['An', 'Bình', 'Châu', 'Dũng', 'Hà', 'Hùng', 'Lan', 'Minh', 'Nam', 'Ngọc', 'Phương', 'Quân', 'Sơn', 'Thảo', 'Trang', 'Tuấn', 'Vy', 'Yến', 'Khánh', 'Long', 'Mai', 'Hải', 'Hoa', 'Đức'];
  const lastNames = ['Nguyễn Văn', 'Trần Thị', 'Lê Minh', 'Phạm Thu', 'Hoàng Đức', 'Vũ Thị', 'Đặng Quốc', 'Bùi Thanh'];
  let seq = 1;
  const nextName = () => `${lastNames[seq % lastNames.length]} ${firstNames[seq % firstNames.length]}`;
  const addUser = async (o) => {
    const code = `NV${String(seq).padStart(4, '0')}`;
    const { rows } = await c.query(
      `INSERT INTO users(employee_code, username, password_hash, full_name, role, position, company_id, department_id, email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, role, company_id, department_id, full_name`,
      [code, o.username || code.toLowerCase(), pw, o.name || nextName(), o.role, o.position, o.company_id || null, o.department_id || null, null]
    );
    seq++;
    return rows[0];
  };

  await addUser({ username: 'tgd', name: 'Nguyễn Hữu Tổng', role: 'group_director', position: 'Tổng Giám đốc Tập đoàn' });
  const staff = [];
  let ci = 0;
  for (const co of companies) {
    const { rows } = await c.query('INSERT INTO companies(code, name, sort_order) VALUES ($1,$2,$3) RETURNING id', [co.code, co.name, ci++]);
    const companyId = rows[0].id;
    await addUser({ username: `gd.${co.code.toLowerCase()}`, role: 'company_director', position: 'Giám đốc', company_id: companyId });
    let di = 0;
    for (const [code, name] of co.depts) {
      const d = await c.query('INSERT INTO departments(company_id, code, name, sort_order) VALUES ($1,$2,$3,$4) RETURNING id', [companyId, code, name, di++]);
      const deptId = d.rows[0].id;
      const mgr = await addUser({ username: `tp.${code.toLowerCase()}`, role: 'manager', position: 'Trưởng phòng', company_id: companyId, department_id: deptId });
      const members = [];
      for (let k = 1; k <= 3; k++) {
        members.push(await addUser({ username: `nv.${code.toLowerCase()}${k}`, role: 'employee', position: 'Chuyên viên', company_id: companyId, department_id: deptId }));
      }
      staff.push({ mgr, members, deptName: name });
    }
  }

  // Đầu việc mẫu
  const taskTitles = [
    'Rà soát quy trình nội bộ', 'Lập kế hoạch tháng', 'Kiểm tra thiết bị định kỳ', 'Tổng hợp số liệu tuần',
    'Chuẩn bị hồ sơ trình ký', 'Cập nhật cơ sở dữ liệu', 'Đào tạo nhân sự mới', 'Xử lý tồn đọng hồ sơ',
  ];
  const t0 = today();
  const taskIds = {};
  let ti = 0;
  for (const g of staff) {
    for (const m of g.members) {
      taskIds[m.id] = [];
      for (let k = 0; k < 2; k++) {
        const title = `${taskTitles[ti++ % taskTitles.length]} – ${g.deptName.replace('Phòng ', '')}`;
        const progress = [0, 30, 60, 100][ti % 4];
        const status = progress === 0 ? 'todo' : progress === 100 ? 'review' : 'in_progress';
        const due = addDays(t0, (ti % 5) - 2);
        const { rows } = await c.query(
          `INSERT INTO tasks(title, description, company_id, department_id, assigner_id, assignee_id, priority, start_date, due_date, progress, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [title, 'Đầu việc mẫu do hệ thống tạo.', m.company_id, m.department_id, g.mgr.id, m.id,
           ['normal', 'high', 'urgent', 'low'][ti % 4], addDays(t0, -10), due, progress, status]
        );
        taskIds[m.id].push(rows[0].id);
        await c.query(`INSERT INTO task_updates(task_id, user_id, progress, status, note) VALUES ($1,$2,0,'todo',$3)`,
          [rows[0].id, g.mgr.id, `Giao việc cho ${m.full_name}`]);
      }
    }
  }

  // Báo cáo ngày 10 ngày gần nhất (bỏ qua Chủ nhật), tỷ lệ nộp ~85%
  const works = ['Xử lý công văn đến/đi', 'Họp giao ban phòng', 'Làm việc với đối tác', 'Kiểm tra hiện trường',
    'Cập nhật hồ sơ', 'Soạn thảo báo cáo', 'Hỗ trợ phòng ban khác', 'Theo dõi tiến độ dự án'];
  let rnd = 7;
  const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };
  for (let back = 10; back >= 0; back--) {
    const date = addDays(t0, -back);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    if (dow === 0) continue;
    for (const g of staff) {
      for (const m of [...g.members, g.mgr]) {
        if (back === 0 && rand() < 0.4) continue; // hôm nay: một số người chưa nộp
        if (rand() < 0.12) continue;
        const status = back === 0 ? 'submitted' : back <= 2 && rand() < 0.5 ? 'submitted' : 'approved';
        const late = rand() < 0.1;
        const reviewer = m.role === 'employee' ? g.mgr.id : null;
        const { rows } = await c.query(
          `INSERT INTO reports(user_id, company_id, department_id, type, period_start, period_end, summary, issues, next_plan,
                               self_score, status, submitted_at, is_late, reviewer_id, reviewed_at, rating)
           VALUES ($1,$2,$3,'daily',$4,$4,$5,$6,$7,$8,$9,($4::date + time '17:30')::timestamptz,$10,$11,$12,$13) RETURNING id`,
          [m.id, m.company_id, m.department_id, date, 'Hoàn thành các công việc theo kế hoạch trong ngày.',
           rand() < 0.3 ? 'Chờ phản hồi từ phòng ban liên quan.' : null, 'Tiếp tục triển khai các đầu việc đang thực hiện.',
           3 + Math.floor(rand() * 3), status, late,
           status === 'approved' && reviewer ? reviewer : null, status === 'approved' && reviewer ? new Date() : null,
           status === 'approved' && reviewer ? 3 + Math.floor(rand() * 3) : null]
        );
        const n = 2 + Math.floor(rand() * 3);
        for (let k = 0; k < n; k++) {
          const tid = k === 0 && taskIds[m.id] ? taskIds[m.id][0] : null;
          await c.query(
            `INSERT INTO report_items(report_id, task_id, content, result, progress, hours, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [rows[0].id, tid, works[Math.floor(rand() * works.length)], 'Đã hoàn thành', [50, 80, 100][k % 3], 1 + Math.floor(rand() * 4), k]
          );
        }
      }
    }
  }

  // Báo cáo tuần trước của trưởng phòng gửi ban GĐ
  const lastWeek = getPeriod('weekly', addDays(t0, -7));
  for (const g of staff.slice(0, 4)) {
    await c.query(
      `INSERT INTO department_reports(department_id, company_id, type, period_start, period_end, summary, achievements, issues,
                                      proposals, next_plan, stats, status, created_by, submitted_at)
       VALUES ($1,$2,'weekly',$3,$4,$5,$6,$7,$8,$9,$10,'submitted',$11,NOW())`,
      [g.mgr.department_id, g.mgr.company_id, lastWeek.start, lastWeek.end,
       `${g.deptName} – ${lastWeek.label}: hoàn thành cơ bản kế hoạch tuần.`,
       'Hoàn thành 90% đầu việc theo kế hoạch.', 'Thiếu nhân sự hỗ trợ cao điểm.', 'Đề xuất bổ sung 01 nhân sự.',
       'Tiếp tục triển khai kế hoạch tháng.', JSON.stringify({ members: 4, submitted: 4, late: 0 }), g.mgr.id]
    );
  }
  // Công nợ mẫu
  const admin = (await c.query(`SELECT id FROM users WHERE username='admin'`)).rows[0];
  const comps = (await c.query('SELECT id FROM companies ORDER BY id')).rows;
  const sups = [];
  for (const [code, name, terms] of [['NCC001', 'Công ty TNHH Vật tư Mẫu A', 30], ['NCC002', 'Công ty CP Thiết bị Mẫu B', 45], ['NCC003', 'Công ty TNHH Dịch vụ Mẫu C', 15], ['NCC004', 'Công ty CP Hóa chất Mẫu D', 60]]) {
    sups.push((await c.query('INSERT INTO suppliers(code, name, payment_terms_days) VALUES ($1,$2,$3) RETURNING id', [code, name, terms])).rows[0].id);
  }
  const offsets = [-95, -70, -40, -20, -8, -2, 3, 6, 12, 25, 40, 55];
  for (let i = 0; i < offsets.length; i++) {
    const amount = (i + 2) * 7350000;
    const due = addDays(t0, offsets[i]);
    const p = (await c.query(
      `INSERT INTO payables(company_id, supplier_id, doc_no, description, invoice_date, due_date, amount, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [comps[i % comps.length].id, sups[i % sups.length], `HD-MAU-${100 + i}`, `Công nợ mẫu số ${i + 1}`, addDays(due, -30), due, amount, admin.id]
    )).rows[0].id;
    if (i % 3 === 1) {
      await c.query(`INSERT INTO payable_payments(payable_id, pay_date, amount, method, created_by) VALUES ($1,$2,$3,'bank',$4)`, [p, addDays(t0, -i * 9), Math.round(amount / 2), admin.id]);
      await c.query(`UPDATE payables SET paid_amount = $1, status = 'partial' WHERE id = $2`, [Math.round(amount / 2), p]);
    }
  }
  console.log(`✓ Đã tạo dữ liệu mẫu: ${companies.length} công ty, ${staff.length} phòng ban, ${seq - 1} người dùng`);
  console.log('  Tài khoản mẫu (mật khẩu 123456): tgd, gd.vptd, gd.nmdr, tp.cntt, nv.cntt1, tp.vh, nv.vh1 ...');
}
