/** Mã hóa bí mật lưu trong CSDL (AES-256-GCM). Khóa: MAIL_SECRET_KEY hoặc suy ra từ JWT_SECRET. */
const crypto = require('crypto');
const key = () => crypto.createHash('sha256').update(String(process.env.MAIL_SECRET_KEY || process.env.JWT_SECRET || '') + ':amaccao-mail').digest();
function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}
function open(box) {
  const [v, iv, tag, enc] = String(box).split(':');
  if (v !== 'v1') throw new Error('Định dạng bí mật không hợp lệ');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
module.exports = { seal, open };
