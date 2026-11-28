/** TOTP (RFC 6238) – tương thích Google Authenticator / Microsoft Authenticator */
const crypto = require('crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function newSecret() {
  const buf = crypto.randomBytes(20);
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function decode(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('secret không hợp lệ');
    bits += v.toString(2).padStart(5, '0');
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function code(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const stepNow = () => Math.floor(Date.now() / 30000);
/** Trả về bước thời gian khớp (cho phép lệch ±1 bước = 30 giây), hoặc null */
function verify(secret, token, lastStep) {
  const t = String(token || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(t)) return null;
  const now = stepNow();
  for (const s of [now, now - 1, now + 1]) {
    if (lastStep != null && s <= Number(lastStep)) continue; // chống dùng lại mã
    const c = code(secret, s);
    if (crypto.timingSafeEqual(Buffer.from(c), Buffer.from(t))) return s;
  }
  return null;
}
const uri = (secret, account) =>
  `otpauth://totp/${encodeURIComponent('AMACCAO FLOW:' + account)}?secret=${secret}&issuer=${encodeURIComponent('AMACCAO FLOW')}&period=30&digits=6`;

module.exports = { newSecret, verify, uri, code, stepNow };
