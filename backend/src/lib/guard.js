/**
 * Chống tấn công dồn dập (flood / DDoS tầng ứng dụng) – bộ đếm trong bộ nhớ theo IP.
 * Lưu ý: DDoS băng thông lớn phải chặn ở tường lửa (FortiGate DoS policy), ứng dụng chỉ chặn được phần lọt vào.
 */
const N = (k, d) => Number(process.env[k]) || d;
const API_PER_MIN = N('RATE_API_PER_MIN', 1200);       // mọi request /api mỗi IP / phút
const LOGIN_PER_10MIN = N('RATE_LOGIN_PER_10MIN', 20); // lần thử đăng nhập mỗi IP / 10 phút
const BAN_MIN = N('RATE_BAN_MIN', 15);                 // vượt ngưỡng nặng (x3) → chặn IP x phút
// Mặc định không giới hạn mạng nội bộ (LAN, NAT hairpin của FortiGate dồn cả công ty về 1 IP). Thêm IP/dải bằng RATE_WHITELIST.
const WHITELIST = ('127.0.0.0/8,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,' + (process.env.RATE_WHITELIST || '')).split(/[\s,]+/).filter(Boolean);
const toNum = (ip) => ip.split('.').reduce((a, o) => a * 256 + Number(o), 0);
function whitelisted(ip) {
  return WHITELIST.some((w) => {
    if (!w.includes('/')) return w === ip;
    const [net, bits] = w.split('/');
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(net)) return false;
    const mask = bits === '0' ? 0 : 2 ** 32 - 2 ** (32 - Number(bits));
    return (toNum(ip) & mask) >>> 0 === (toNum(net) & mask) >>> 0;
  });
}

const buckets = new Map(); // key -> { n, start }
const banned = new Map();  // ip -> until
const ipOf = (req) => String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');

function hit(key, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now - b.start > windowMs) { b = { n: 0, start: now }; buckets.set(key, b); }
  return ++b.n;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now - b.start > 11 * 60_000) buckets.delete(k);
  for (const [ip, t] of banned) if (t < now) banned.delete(ip);
}, 60_000).unref();

function ban(ip, why) {
  if (!banned.has(ip)) console.warn(`[guard] chặn IP ${ip} ${BAN_MIN} phút: ${why}`);
  banned.set(ip, Date.now() + BAN_MIN * 60_000);
  require('../db').query('INSERT INTO error_log(method, path, status, message) VALUES ($1,$2,$3,$4)',
    ['GUARD', ip, 429, `Chặn IP ${ip} ${BAN_MIN} phút: ${why}`]).catch(() => {});
}
const tooMany = (res, msg, sec) => { res.set('Retry-After', String(sec)); res.status(429).json({ error: msg }); };

/** Giới hạn chung cho /api */
function apiLimiter(req, res, next) {
  const ip = ipOf(req);
  if (whitelisted(ip)) return next();
  const until = banned.get(ip);
  if (until > Date.now()) return tooMany(res, 'Địa chỉ IP của bạn đang bị tạm chặn do gửi quá nhiều yêu cầu', Math.ceil((until - Date.now()) / 1000));
  if (req.path.startsWith('/chat/stream')) return next(); // kết nối SSE giữ lâu
  const n = hit(`api:${ip}`, 60_000);
  if (n > API_PER_MIN * 3) { ban(ip, `${n} yêu cầu/phút`); return tooMany(res, 'Quá nhiều yêu cầu', BAN_MIN * 60); }
  if (n > API_PER_MIN) return tooMany(res, 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây', 30);
  next();
}
/** Giới hạn riêng cho đăng nhập / xác thực 2 lớp */
function loginLimiter(req, res, next) {
  const ip = ipOf(req);
  if (whitelisted(ip)) return next();
  const n = hit(`login:${ip}`, 10 * 60_000);
  if (n > LOGIN_PER_10MIN * 3) { ban(ip, `dò đăng nhập ${n} lần/10 phút`); return tooMany(res, 'Quá nhiều lần đăng nhập', BAN_MIN * 60); }
  if (n > LOGIN_PER_10MIN) return tooMany(res, 'Thử đăng nhập quá nhiều lần từ địa chỉ này, vui lòng chờ 10 phút', 600);
  next();
}
const status = () => ({ banned: [...banned].map(([ip, t]) => ({ ip, until: new Date(t) })), limits: { API_PER_MIN, LOGIN_PER_10MIN, BAN_MIN } });
const unban = (ip) => banned.delete(ip);
module.exports = { whitelisted, apiLimiter, loginLimiter, ipOf, status, unban };
