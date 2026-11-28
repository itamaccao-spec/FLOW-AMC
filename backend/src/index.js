require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');

const app = express();
// Chỉ tin X-Forwarded-For do proxy CHẠY TRÊN CHÍNH MÁY CHỦ gửi (Cloudflare Tunnel / cloudflared ở 127.0.0.1) → lấy đúng IP người dùng;
// người ngoài gửi thẳng tới app không giả được IP. Ghi đè bằng TRUST_PROXY nếu cần.
app.set('trust proxy', process.env.TRUST_PROXY ? (Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY) : 'loopback');
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
if (process.env.CORS_ORIGIN) {
  app.use(cors({ origin: process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) }));
}
app.use('/api', require('./lib/guard').apiLimiter); // chống gửi yêu cầu dồn dập
app.use('/api/workplus/wa/webhook', express.raw({ type: '*/*', limit: '2mb' })); // giữ nguyên thân để kiểm chữ ký Meta
app.use(express.json({ limit: '50mb' })); // lớn để nhận file XML hóa đơn

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use('/api', require('./lib/features').featureGate); // chặn API của ứng dụng / tính năng đang tắt
app.use('/api/features', require('./routes/features'));
app.use('/api/feed', require('./routes/feed')); // trước router '/api' chung (link ảnh/video có chữ ký không cần đăng nhập)
app.use('/api/chat', require('./routes/chat')); // SSE thời gian thực + link tệp có chữ ký
app.use('/api/workplus', require('./routes/workplus')); // webhook WhatsApp không cần đăng nhập (kiểm chữ ký)
app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/org'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/projects', require('./routes/projects'));
app.use('/api/report-forms', require('./routes/reportForms'));
app.use('/api/workload', require('./routes/workload'));
app.use('/api/hrm', require('./lib/hrmActivity').hrmActivity); // nhật ký thao tác nhân sự
app.use('/api/hrm/contract-gen', require('./routes/contractGen'));
app.use('/api/hrm/dash', require('./routes/hrDash'));
app.use('/api/hrm', require('./routes/payroll'));
app.use('/api/hrm', require('./routes/hrx'));
app.use('/api/hrm', require('./routes/hrm'));
app.use('/api/dept-reports', require('./routes/deptReports'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/payables', require('./routes/payables'));
app.use('/api/ai-tools', require('./routes/aiTools'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/account', require('./routes/account'));
app.use('/api/work', require('./routes/workx'));
app.use('/api/workflows', require('./routes/workflows'));
app.use('/api/fin-reports', require('./routes/finReports'));
app.use('/api/biz-contracts', require('./routes/bizContracts'));
app.use('/api/office', require('./routes/office'));
app.use('/api/assets', require('./routes/assets'));
app.use('/api/sales', require('./routes/sales'));
app.use('/api/admin/security', require('./routes/security'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API' }));

// Phục vụ frontend đã build (nếu có) - tiện khi triển khai 1 cổng duy nhất
const webDir = path.resolve(process.env.WEB_DIR || path.join(__dirname, '..', 'public'));
if (fs.existsSync(path.join(webDir, 'index.html'))) {
  app.use(express.static(webDir, { setHeaders: (res, p) => { if (p.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); } }));
  app.get('*', (req, res) => res.sendFile(path.join(webDir, 'index.html')));
}

// Xử lý lỗi tập trung
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.code === '23505') { // nói rõ trùng giá trị nào
    const m = /Key \((.+?)\)=\((.+?)\) already exists/.exec(err.detail || '');
    const F = { username: 'Tên đăng nhập', employee_code: 'Mã nhân viên', code: 'Mã', name: 'Tên', handle: 'Tên định danh', 'company_id, code': 'Mã trong công ty' };
    return res.status(409).json({ error: m ? `Dữ liệu bị trùng: ${F[m[1]] || m[1]} "${m[2].split(', ').pop()}" đã tồn tại` : 'Dữ liệu bị trùng (đã tồn tại)' });
  }
  if (err.code === '23503') return res.status(409).json({ error: 'Dữ liệu đang được sử dụng hoặc tham chiếu không hợp lệ' });
  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
    // ghi nhật ký lỗi để quản trị xem ở mục Kiểm tra bảo mật & lỗi hệ thống
    require('./db').query('INSERT INTO error_log(method, path, status, message, stack, user_id) VALUES ($1,$2,$3,$4,$5,$6)',
      [req.method, String(req.originalUrl || '').split('?')[0].slice(0, 500), status, String(err.message || err).slice(0, 2000), String(err.stack || '').slice(0, 8000), req.user?.id || null]).catch(() => {});
  }
  res.status(status).json({ error: status >= 500 ? 'Lỗi máy chủ' : err.message, ...(err.extra || {}) });
});

const PORT = process.env.PORT || 4000;
if (require.main === module) {
  const server = app.listen(PORT, () => console.log(`[api] AMACCAO FLOW chạy tại cổng ${PORT}`));
  // chống Slowloris: kết nối gửi header/thân quá chậm sẽ bị cắt
  server.headersTimeout = 20_000;
  server.requestTimeout = 600_000; // đủ cho tải video lớn
  server.keepAliveTimeout = 10_000;
  server.maxHeadersCount = 100;
  if (process.env.REMINDERS !== 'off') require('./lib/reminders').startReminderScheduler();
}
module.exports = app;
