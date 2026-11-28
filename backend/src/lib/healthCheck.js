/**
 * Kiểm tra "sức khỏe" phần mềm: cơ sở dữ liệu, cập nhật CSDL còn thiếu, lỗi máy chủ gần đây,
 * bộ nhớ / ổ đĩa, file giao diện, dữ liệu OCR, và chạy thử nhanh các API chính (chỉ đọc).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { query } = require('../db');

const ROOT = path.resolve(__dirname, '..', '..');
const fmtMB = (b) => `${Math.round(b / 1024 / 1024)} MB`;

async function healthCheck(req) {
  const out = [];
  const add = (sev, title, detail, fix, items) => out.push({ group: 'Hoạt động phần mềm', sev, owasp: 'Vận hành', title, detail, fix, items });
  // CSDL
  const t0 = Date.now();
  try {
    const v = (await query('SELECT version() AS v, pg_database_size(current_database()) AS size')).rows[0];
    const ms = Date.now() - t0;
    add(ms > 500 ? 'medium' : 'info', `Cơ sở dữ liệu hoạt động (${ms} ms)`, `${String(v.v).split(',')[0]} · dung lượng ${fmtMB(Number(v.size))}`, ms > 500 ? 'CSDL phản hồi chậm: kiểm tra máy chủ / ổ đĩa.' : '');
  } catch (e) { add('critical', 'Không kết nối được cơ sở dữ liệu', e.message, 'Kiểm tra dịch vụ PostgreSQL đang chạy và DATABASE_URL.'); return out; }
  // migration
  const dir = path.join(ROOT, 'migrations');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')) : [];
  const done = new Set((await query('SELECT name FROM schema_migrations').catch(() => ({ rows: [] }))).rows.map((r) => r.name));
  const pending = files.filter((f) => !done.has(f));
  if (pending.length) add('high', `${pending.length} bản cập nhật CSDL chưa chạy`, '', 'Chạy lại CHAY-APP.bat (tự chạy migrate).', pending);
  else add('info', `CSDL đã cập nhật đủ ${files.length} bản`, '', '');
  // lỗi máy chủ
  const e24 = (await query(`SELECT COUNT(*)::int n FROM error_log WHERE created_at > NOW() - INTERVAL '24 hours'`)).rows[0].n;
  const top = (await query(`SELECT method || ' ' || path AS p, COUNT(*)::int n, MAX(created_at) AS last, (array_agg(message ORDER BY created_at DESC))[1] AS msg
      FROM error_log WHERE created_at > NOW() - INTERVAL '7 days' GROUP BY 1 ORDER BY n DESC LIMIT 15`)).rows;
  if (top.length) add(e24 > 20 ? 'high' : 'medium', `${top.reduce((s, r) => s + r.n, 0)} lỗi máy chủ trong 7 ngày (${e24} trong 24h)`, 'Xem tab "Nhật ký lỗi" để biết chi tiết từng lỗi.', 'Gửi nội dung lỗi cho bộ phận phát triển để sửa.',
    top.map((r) => `${r.n}× ${r.p} — ${String(r.msg || '').slice(0, 140)}`));
  else add('info', 'Không có lỗi máy chủ trong 7 ngày', '', '');
  // bộ nhớ, ổ đĩa
  const mem = process.memoryUsage();
  add(mem.rss > 1.5 * 1024 ** 3 ? 'medium' : 'info', `Bộ nhớ phần mềm đang dùng ${fmtMB(mem.rss)}`, `Máy chủ còn trống ${fmtMB(os.freemem())} / ${fmtMB(os.totalmem())} · chạy liên tục ${Math.round(process.uptime() / 3600)} giờ · Node ${process.version}`, '');
  try {
    const st = fs.statfsSync(ROOT);
    const free = st.bavail * st.bsize; const total = st.blocks * st.bsize;
    add(free / total < 0.1 ? 'high' : 'info', `Ổ đĩa còn trống ${fmtMB(free)} (${Math.round((free / total) * 100)}%)`, '', free / total < 0.1 ? 'Dọn ổ đĩa / mở rộng dung lượng – thiếu chỗ sẽ làm hỏng CSDL.' : '');
  } catch { /* hệ điều hành cũ */ }
  // giao diện, OCR
  if (!fs.existsSync(path.join(ROOT, 'public', 'index.html'))) add('high', 'Chưa có giao diện đã build', '', 'Chạy lại CHAY-APP.bat.');
  const tess = path.join(ROOT, 'data', 'tessdata', 'vie.traineddata');
  add(fs.existsSync(tess) ? 'info' : 'medium', fs.existsSync(tess) ? 'Dữ liệu đọc chữ (OCR) tiếng Việt sẵn sàng' : 'Thiếu dữ liệu OCR tiếng Việt', '', fs.existsSync(tess) ? '' : 'Chức năng scan hồ sơ / hóa đơn sẽ không chạy.');
  // chạy thử nhanh API (chỉ đọc)
  if (req) {
    const base = `http://127.0.0.1:${req.socket.localPort}/api`;
    const auth = req.headers.authorization;
    const eps = ['/auth/me', '/dashboard', '/companies', '/departments', '/users', '/tasks?mine=1', '/projects', '/reports?type=daily', '/hrm/employees?work_status=active',
      '/hrm/contracts', '/hrm/leave', '/payables?limit=5', '/office/docs?year=2026', '/office/stats?group=month', '/work/reports', '/account/members', '/notifications'];
    const bad = []; let slow = 0; let ok = 0;
    for (const e of eps) {
      const t = Date.now();
      try {
        const r = await fetch(base + e, { headers: { Authorization: auth } });
        const ms = Date.now() - t;
        if (r.status >= 500) bad.push(`${e} → lỗi ${r.status}`); else { ok++; if (ms > 3000) { slow++; bad.push(`${e} → chậm ${ms} ms`); } }
      } catch (er) { bad.push(`${e} → ${er.message}`); }
    }
    if (bad.length) add(bad.some((b) => /lỗi|fetch/.test(b)) ? 'high' : 'medium', `Chạy thử ${eps.length} chức năng chính: ${ok} chạy được, ${bad.length} có vấn đề`, '', 'Xem chi tiết lỗi ở Nhật ký lỗi.', bad);
    else add('info', `Chạy thử ${eps.length} chức năng chính: tất cả hoạt động bình thường`, '', '');
  }
  return out;
}
module.exports = { healthCheck };
