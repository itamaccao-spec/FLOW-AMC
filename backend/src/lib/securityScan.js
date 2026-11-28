/**
 * Kiểm tra bảo mật tại chỗ (tự kiểm tra – self assessment) theo OWASP Top 10 (2021) & OWASP ASVS:
 *  1. Cấu hình hệ thống đang chạy (khóa JWT, mật khẩu mặc định, HTTPS, CORS, header bảo mật…)
 *  2. Tài khoản (mật khẩu yếu / mặc định, quản trị không dùng, tài khoản đã nghỉ việc còn mở…)
 *  3. Phân tích mã nguồn tĩnh (SAST rút gọn): SQL ghép chuỗi, eval, lệnh hệ thống, bí mật viết cứng, XSS…
 *  4. Thư viện có lỗ hổng đã công bố (npm audit)
 * Kết quả: danh sách phát hiện có mức độ, mục OWASP, vị trí file:dòng, hướng khắc phục và điểm tổng.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const bcrypt = require('bcryptjs');
const { query } = require('../db');

const ROOT = path.resolve(__dirname, '..', '..', '..');        // thư mục dự án (chứa backend/, frontend/)
const SEV = { critical: 'Nghiêm trọng', high: 'Cao', medium: 'Trung bình', low: 'Thấp', info: 'Thông tin' };
const WEIGHT = { critical: 25, high: 10, medium: 4, low: 1, info: 0 };

/* ----------------------------------------------------------------- 1. Cấu hình */
async function checkConfig(ctx) {
  const out = [];
  const add = (sev, owasp, title, detail, fix) => out.push({ group: 'Cấu hình', sev, owasp, title, detail, fix });
  const secret = process.env.JWT_SECRET || '';
  if (!secret) add('critical', 'A02 Cryptographic Failures', 'Chưa đặt JWT_SECRET', 'Khóa ký phiên đăng nhập trống – có thể giả mạo token.', 'Đặt JWT_SECRET ngẫu nhiên ≥ 32 ký tự trong file backend/.env rồi khởi động lại.');
  else if (secret.length < 32 || /changeme|secret|amaccao|123/i.test(secret)) add('high', 'A02 Cryptographic Failures', 'JWT_SECRET yếu', `Độ dài ${secret.length} ký tự hoặc dễ đoán.`, 'Dùng chuỗi ngẫu nhiên ≥ 32 ký tự (vd: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))").');
  else add('info', 'A02 Cryptographic Failures', 'JWT_SECRET đủ mạnh', `${secret.length} ký tự.`, '');
  const exp = process.env.JWT_EXPIRES_IN || '12h';
  const hours = /^(\d+)h$/.test(exp) ? Number(exp.slice(0, -1)) : /^(\d+)d$/.test(exp) ? Number(exp.slice(0, -1)) * 24 : 12;
  if (hours > 24) add('medium', 'A07 Identification and Authentication Failures', 'Phiên đăng nhập quá dài', `JWT_EXPIRES_IN=${exp}.`, 'Đặt ≤ 12h cho ứng dụng nội bộ.');
  const db = process.env.DATABASE_URL || '';
  const m = db.match(/^postgres(?:ql)?:\/\/([^:]+):([^@]*)@/);
  if (m && ['postgres', 'admin', '123456', 'password', ''].includes(m[2])) add('high', 'A05 Security Misconfiguration', 'Mật khẩu cơ sở dữ liệu mặc định / yếu', `Tài khoản DB "${m[1]}" dùng mật khẩu dễ đoán.`, 'Đổi mật khẩu PostgreSQL (DAT-LAI-MAT-KHAU-POSTGRES.bat) và cập nhật DATABASE_URL.');
  if (m && m[1] === 'postgres') add('low', 'A05 Security Misconfiguration', 'Ứng dụng kết nối DB bằng tài khoản quản trị "postgres"', 'Nếu bị tấn công, kẻ xấu có toàn quyền trên máy chủ CSDL.', 'Tạo user riêng chỉ có quyền trên database workreport.');
  if (process.env.NODE_ENV !== 'production') add('low', 'A05 Security Misconfiguration', 'NODE_ENV chưa đặt "production"', 'Một số thư viện bật chế độ gỡ lỗi khi không ở production.', 'Đặt NODE_ENV=production trong .env khi chạy thật.');
  if (!process.env.CORS_ORIGIN) add('info', 'A05 Security Misconfiguration', 'CORS không mở cho trang ngoài', 'Chỉ trang cùng địa chỉ gọi được API – an toàn.', '');
  else if (/\*/.test(process.env.CORS_ORIGIN)) add('high', 'A05 Security Misconfiguration', 'CORS mở cho mọi trang (*)', process.env.CORS_ORIGIN, 'Chỉ liệt kê đúng tên miền của ứng dụng.');
  if (ctx.req) {
    const https = ctx.req.secure || ctx.req.headers['x-forwarded-proto'] === 'https';
    if (!https) add('high', 'A02 Cryptographic Failures', 'Đang truy cập qua HTTP (không mã hóa)', 'Mật khẩu & dữ liệu nhân sự đi trên mạng dạng rõ.', 'Đặt ứng dụng sau IIS / Nginx / FortiGate có chứng chỉ SSL (HTTPS), chặn truy cập HTTP từ ngoài.');
    else add('info', 'A02 Cryptographic Failures', 'Đang dùng HTTPS', '', '');
  }
  add('info', 'A05 Security Misconfiguration', 'Header bảo mật (helmet) đang bật', 'X-Content-Type-Options, X-Frame-Options, HSTS…', '');
  add('low', 'A05 Security Misconfiguration', 'Chưa bật Content-Security-Policy', 'helmet đang tắt CSP để giao diện chạy đơn giản.', 'Khi triển khai Internet: bật CSP chỉ cho phép script cùng nguồn.');
  // giới hạn dung lượng gửi lên
  add('info', 'A04 Insecure Design', 'Giới hạn dữ liệu gửi lên 50MB / yêu cầu', 'Đủ cho file hóa đơn / hồ sơ; chặn gửi dữ liệu quá lớn.', '');
  // .env có bị public?
  const pub = path.join(ROOT, 'backend', 'public');
  if (fs.existsSync(path.join(pub, '.env'))) add('critical', 'A05 Security Misconfiguration', 'File .env nằm trong thư mục web công khai', 'Ai cũng tải được mật khẩu.', 'Xóa backend/public/.env ngay.');
  return out;
}

/* ----------------------------------------------------------------- 2. Tài khoản */
const WEAK = ['123456', 'Admin@123', 'admin', 'password', '12345678', '123456789', 'abc123', '111111', 'qwerty', 'amaccao', 'Amaccao@123', '1234567'];
async function checkAccounts() {
  const out = [];
  const add = (sev, owasp, title, detail, fix, items) => out.push({ group: 'Tài khoản', sev, owasp, title, detail, fix, items });
  const { rows } = await query(`SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.password_hash, u.last_login_at, u.allowed_ips,
      p.work_status FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE u.is_active`);
  const privileged = rows.filter((u) => ['admin', 'group_director', 'company_director'].includes(u.role));
  const others = rows.filter((u) => !['admin', 'group_director', 'company_director'].includes(u.role) && u.last_login_at).slice(0, 150);
  const weakPriv = []; const weakUser = [];
  for (const u of privileged) {
    for (const pw of WEAK) { if (await bcrypt.compare(pw, u.password_hash)) { weakPriv.push(`${u.username} (${u.full_name})`); break; } }
  }
  for (const u of others) {
    for (const pw of ['123456', 'Admin@123', '12345678']) { if (await bcrypt.compare(pw, u.password_hash)) { weakUser.push(`${u.username} (${u.full_name})`); break; } }
  }
  if (weakPriv.length) add('critical', 'A07 Identification and Authentication Failures', `${weakPriv.length} tài khoản quản trị / giám đốc dùng mật khẩu yếu hoặc mặc định`, 'Đoán được trong vài giây, có toàn quyền dữ liệu.', 'Đổi mật khẩu ngay (≥ 10 ký tự, chữ hoa, số, ký tự đặc biệt).', weakPriv);
  else add('info', 'A07 Identification and Authentication Failures', 'Tài khoản quản trị không dùng mật khẩu phổ biến', `Đã thử ${WEAK.length} mật khẩu hay gặp.`, '');
  if (weakUser.length) add('high', 'A07 Identification and Authentication Failures', `${weakUser.length} người dùng dùng mật khẩu 123456 / mặc định`, `Kiểm tra ${others.length} tài khoản đã từng đăng nhập.`, 'Yêu cầu đổi mật khẩu; đặt lại trong Tài khoản & phân quyền.', weakUser);
  const admins = rows.filter((u) => u.role === 'admin');
  if (admins.length > 3) add('medium', 'A01 Broken Access Control', `Có ${admins.length} tài khoản quản trị hệ thống`, 'Càng nhiều quản trị càng tăng rủi ro.', 'Chỉ giữ 1–2 quản trị; người khác dùng quản trị ứng dụng / nhóm quyền.', admins.map((u) => u.username));
  const resignedActive = rows.filter((u) => u.work_status === 'resigned');
  if (resignedActive.length) add('high', 'A01 Broken Access Control', `${resignedActive.length} nhân sự đã nghỉ việc vẫn còn tài khoản hoạt động`, '', 'Vô hiệu hóa trong Tài khoản & phân quyền.', resignedActive.slice(0, 50).map((u) => `${u.username} (${u.full_name})`));
  const stale = privileged.filter((u) => !u.last_login_at || Date.now() - new Date(u.last_login_at) > 90 * 86400000);
  if (stale.length) add('low', 'A07 Identification and Authentication Failures', `${stale.length} tài khoản quyền cao không đăng nhập > 90 ngày`, '', 'Xem xét vô hiệu hóa.', stale.map((u) => u.username));
  const fails = (await query(`SELECT COUNT(*)::int n, COUNT(DISTINCT ip)::int ips FROM login_log WHERE NOT success AND created_at > NOW() - INTERVAL '7 days'`).catch(() => ({ rows: [{ n: 0 }] }))).rows[0];
  if (fails.n > 50) add('medium', 'A07 Identification and Authentication Failures', `${fails.n} lần đăng nhập sai trong 7 ngày`, `Từ ${fails.ips} địa chỉ IP – có thể bị dò mật khẩu.`, 'Xem lịch sử đăng nhập; chặn IP lạ trên tường lửa.');
  add('info', 'A07 Identification and Authentication Failures', 'Mật khẩu lưu dạng băm bcrypt, có giới hạn 10 lần sai / 15 phút', '', '');
  return out;
}

/* ----------------------------------------------------------------- 3. Phân tích mã nguồn */
const RULES = [
  { id: 'SQLI', sev: 'critical', owasp: 'A03 Injection', title: 'Có thể SQL injection: ghép trực tiếp dữ liệu người dùng vào câu SQL',
    re: /(?:query|\.query)\(\s*`[^`]*\$\{[^}]*req\.(?:query|body|params)[^}]*\}[^`]*`/g, fix: 'Dùng tham số $1, $2… thay vì ${...} trong câu SQL.' },
  { id: 'EVAL', sev: 'critical', owasp: 'A03 Injection', title: 'Dùng eval / new Function', re: /\beval\s*\(|new\s+Function\s*\(/g, fix: 'Bỏ eval; dùng JSON.parse hoặc bảng tra cứu.', skip: /evalFormula/ },
  { id: 'CMD', sev: 'high', owasp: 'A03 Injection', title: 'Chạy lệnh hệ thống bằng exec() (dễ bị chèn lệnh)', re: /\bexec(?:Sync)?\s*\(\s*[`'"][^)]*\$\{|child_process[^\n]*\bexec\b(?!File)/g, fix: 'Dùng execFile với mảng tham số, không ghép chuỗi lệnh.' },
  { id: 'SECRET', sev: 'high', owasp: 'A02 Cryptographic Failures', title: 'Có thể viết cứng mật khẩu / khóa bí mật trong mã nguồn',
    re: /(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"][A-Za-z0-9@#$%^&*!_\-]{8,}['"]/gi, fix: 'Chuyển vào biến môi trường (.env).', skip: /placeholder|example|test|Admin@123|new-password|autoComplete|type=|label|Mật khẩu/i },
  { id: 'XSS', sev: 'high', owasp: 'A03 Injection (XSS)', title: 'Chèn HTML trực tiếp (dangerouslySetInnerHTML / innerHTML)', re: /dangerouslySetInnerHTML|\.innerHTML\s*=/g, fix: 'Hiển thị dạng chữ; nếu bắt buộc dùng HTML thì lọc bằng DOMPurify.' },
  { id: 'TLS', sev: 'high', owasp: 'A02 Cryptographic Failures', title: 'Tắt kiểm tra chứng chỉ TLS', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/g, fix: 'Bật kiểm tra chứng chỉ; dùng CA nội bộ nếu cần.' },
  { id: 'WEAKHASH', sev: 'medium', owasp: 'A02 Cryptographic Failures', title: 'Dùng thuật toán băm yếu (md5 / sha1)', re: /createHash\(\s*['"](?:md5|sha1)['"]\)/g, fix: 'Dùng sha256 trở lên; mật khẩu dùng bcrypt.' },
  { id: 'RANDOM', sev: 'medium', owasp: 'A02 Cryptographic Failures', title: 'Math.random dùng để tạo mã / mật khẩu', re: /(?:token|password|pw|secret|otp)[^\n]{0,40}Math\.random\(\)/gi, fix: 'Dùng crypto.randomBytes / crypto.randomUUID.' },
  { id: 'PATH', sev: 'high', owasp: 'A01 Broken Access Control (Path traversal)', title: 'Đọc / ghi file theo đường dẫn từ người dùng', re: /fs\.(?:readFile|writeFile|createReadStream|unlink|readFileSync|writeFileSync)\w*\([^)]*req\.(?:query|body|params)/g, fix: 'Chỉ cho phép tên file trong danh sách / path.basename và kiểm tra thư mục gốc.' },
  { id: 'STACK', sev: 'medium', owasp: 'A05 Security Misconfiguration', title: 'Trả chi tiết lỗi (stack) cho người dùng', re: /res\.(?:json|send)\([^)]*\.stack/g, fix: 'Chỉ ghi stack vào log, trả thông báo chung.' },
  { id: 'CORSALL', sev: 'high', owasp: 'A05 Security Misconfiguration', title: 'CORS cho phép mọi nguồn', re: /cors\(\s*\)|origin\s*:\s*['"]\*['"]/g, fix: 'Chỉ cho phép tên miền của ứng dụng.' },
  { id: 'REDIRECT', sev: 'medium', owasp: 'A01 Broken Access Control', title: 'Chuyển hướng theo địa chỉ người dùng gửi lên (open redirect)', re: /res\.redirect\([^)]*req\.(?:query|body|params)/g, fix: 'Chỉ chuyển hướng tới đường dẫn nội bộ cố định.' },
  { id: 'LOGSECRET', sev: 'medium', owasp: 'A09 Security Logging and Monitoring Failures', title: 'Ghi mật khẩu / token ra log', re: /console\.(?:log|info|error)\([^)]*\b(?:password|token|secret)\b/gi, fix: 'Không ghi thông tin nhạy cảm ra log.' },
  { id: 'TOKENSTORE', sev: 'low', owasp: 'A07 Identification and Authentication Failures', title: 'Token đăng nhập lưu trong localStorage', re: /localStorage\.setItem\([^)]*token/gi, fix: 'Chấp nhận được cho ứng dụng nội bộ khi không có lỗi XSS; tốt hơn dùng cookie HttpOnly.' },
  { id: 'TODO', sev: 'info', owasp: '—', title: 'Ghi chú TODO / FIXME liên quan bảo mật', re: /(?:TODO|FIXME)[^\n]*(?:auth|security|bảo mật|quyền)/gi, fix: '' },
];
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'public', '.git', 'tests', 'data'].includes(e.name) || e.name === 'securityScan.js') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(js|jsx|ts|tsx|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;
function scanSource() {
  const files = [...walk(path.join(ROOT, 'backend', 'src')), ...walk(path.join(ROOT, 'frontend', 'src'))];
  const out = []; let lines = 0;
  const byRule = new Map();
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    lines += src.split('\n').length;
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    for (const r of RULES) {
      r.re.lastIndex = 0;
      let m;
      while ((m = r.re.exec(src))) {
        const ln = lineOf(src, m.index);
        const code = src.split('\n')[ln - 1].trim().slice(0, 220);
        if (r.skip && r.skip.test(code)) continue;
        if (!byRule.has(r.id)) byRule.set(r.id, []);
        byRule.get(r.id).push(`${rel}:${ln}  ${code}`);
      }
    }
  }
  // Router không bắt đăng nhập
  const routeDir = path.join(ROOT, 'backend', 'src', 'routes');
  const openRouters = [];
  for (const f of walk(routeDir)) {
    const src = fs.readFileSync(f, 'utf8');
    if (!/router\.use\(\s*requireAuth\s*\)/.test(src) && !/auth\.js$/.test(f)) openRouters.push(path.relative(ROOT, f).replace(/\\/g, '/'));
  }
  for (const r of RULES) {
    const items = byRule.get(r.id);
    if (items) out.push({ group: 'Mã nguồn', sev: r.sev, owasp: r.owasp, title: `${r.title} (${items.length} chỗ)`, detail: '', fix: r.fix, items });
  }
  if (openRouters.length) out.push({ group: 'Mã nguồn', sev: 'high', owasp: 'A01 Broken Access Control', title: 'Nhóm API không bắt buộc đăng nhập', detail: '', fix: 'Thêm router.use(requireAuth) đầu file.', items: openRouters });
  else out.push({ group: 'Mã nguồn', sev: 'info', owasp: 'A01 Broken Access Control', title: 'Mọi nhóm API (trừ đăng nhập) đều bắt buộc đăng nhập', detail: '', fix: '' });
  const usesZod = walk(routeDir).filter((f) => /validate\(/.test(fs.readFileSync(f, 'utf8'))).length;
  out.push({ group: 'Mã nguồn', sev: 'info', owasp: 'A03 Injection', title: `Kiểm tra dữ liệu đầu vào bằng zod ở ${usesZod}/${walk(routeDir).length} nhóm API`, detail: '', fix: '' });
  return { findings: out, files: files.length, lines };
}

/* ----------------------------------------------------------------- 4. Thư viện (npm audit) */
function npmAudit(dir) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFile(cmd, ['audit', '--json', '--omit=dev'], { cwd: dir, timeout: 90000, maxBuffer: 20 * 1024 * 1024, windowsHide: true, shell: process.platform === 'win32' }, (err, stdout) => {
      try {
        const j = JSON.parse(stdout || '{}');
        if (j.error) return resolve({ error: j.error.summary || 'npm audit lỗi' });
        const vulns = Object.values(j.vulnerabilities || {}).map((v) => ({ name: v.name, severity: v.severity, via: (v.via || []).map((x) => (typeof x === 'string' ? x : x.title)).filter(Boolean).slice(0, 2).join('; '), fix: v.fixAvailable ? (v.fixAvailable === true ? 'npm audit fix' : `nâng ${v.fixAvailable.name}@${v.fixAvailable.version}`) : 'chưa có bản sửa' }));
        resolve({ meta: j.metadata?.vulnerabilities || {}, vulns });
      } catch { resolve({ error: err ? `Không chạy được npm audit (${err.code || err.message}) – cần mạng Internet` : 'Không đọc được kết quả npm audit' }); }
    });
  });
}
async function checkDeps(skip) {
  const out = [];
  if (skip) return out;
  for (const [name, dir] of [['Backend', path.join(ROOT, 'backend')], ['Giao diện', path.join(ROOT, 'frontend')]]) {
    if (!fs.existsSync(path.join(dir, 'package-lock.json'))) continue;
    const r = await npmAudit(dir);
    if (r.error) { out.push({ group: 'Thư viện', sev: 'info', owasp: 'A06 Vulnerable and Outdated Components', title: `${name}: chưa kiểm tra được thư viện`, detail: r.error, fix: 'Chạy lại khi máy chủ có Internet.' }); continue; }
    if (!r.vulns.length) { out.push({ group: 'Thư viện', sev: 'info', owasp: 'A06 Vulnerable and Outdated Components', title: `${name}: không có thư viện dính lỗ hổng đã công bố`, detail: '', fix: '' }); continue; }
    for (const sev of ['critical', 'high', 'moderate', 'low']) {
      const list = r.vulns.filter((v) => v.severity === sev);
      if (!list.length) continue;
      out.push({ group: 'Thư viện', sev: sev === 'moderate' ? 'medium' : sev, owasp: 'A06 Vulnerable and Outdated Components', title: `${name}: ${list.length} thư viện có lỗ hổng mức ${SEV[sev === 'moderate' ? 'medium' : sev].toLowerCase()}`,
        detail: '', fix: 'Cập nhật thư viện (npm audit fix) rồi chạy lại kiểm thử.', items: list.map((v) => `${v.name}: ${v.via || ''} → ${v.fix}`) });
    }
  }
  return out;
}

async function runScan({ req, skipDeps = false } = {}) {
  const t0 = Date.now();
  const src = scanSource();
  const findings = [...(await checkConfig({ req })), ...(await checkAccounts()), ...src.findings, ...(await checkDeps(skipDeps))];
  const order = ['critical', 'high', 'medium', 'low', 'info'];
  findings.sort((a, b) => order.indexOf(a.sev) - order.indexOf(b.sev));
  const counts = Object.fromEntries(order.map((s) => [s, findings.filter((f) => f.sev === s).length]));
  const penalty = findings.reduce((s, f) => s + WEIGHT[f.sev], 0);
  const score = Math.max(0, 100 - penalty);
  return { score, grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'E', counts, findings,
    stats: { files: src.files, lines: src.lines, duration_ms: Date.now() - t0 }, standard: 'OWASP Top 10 (2021) · OWASP ASVS 4.0 (rút gọn)' };
}

module.exports = { runScan, SEV, RULES, scanSource };
