const { query } = require('../db');

/** Bọc handler async để tự chuyển lỗi sang middleware lỗi */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Tạo lỗi HTTP */
const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Validate body bằng zod, trả về dữ liệu đã chuẩn hóa */
function validate(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.') || 'dữ liệu'}: ${i.message}`).join('; ');
    throw httpError(400, msg);
  }
  return r.data;
}

/** Gửi thông báo cho danh sách user */
async function notify(userIds, title, link, client) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  const q = client ? client.query.bind(client) : query;
  await q(
    `INSERT INTO notifications(user_id, title, link)
     SELECT unnest($1::int[]), $2, $3`,
    [ids, title, link]
  );
  if (process.env.NODE_ENV !== 'test' && !process.env.NO_MAIL) require('./mailer').emailNotify(ids, title, link);
}

/** Lấy danh sách id trưởng phòng của 1 phòng ban */
async function managersOf(departmentId) {
  if (!departmentId) return [];
  const { rows } = await query(
    `SELECT id FROM users WHERE department_id = $1 AND role = 'manager' AND is_active`,
    [departmentId]
  );
  return rows.map((r) => r.id);
}

/** Lấy danh sách id giám đốc công ty */
async function directorsOf(companyId) {
  if (!companyId) return [];
  const { rows } = await query(
    `SELECT id FROM users WHERE company_id = $1 AND role = 'company_director' AND is_active`,
    [companyId]
  );
  return rows.map((r) => r.id);
}

let settingsCache = null;
let settingsAt = 0;
async function getSettings() {
  if (settingsCache && Date.now() - settingsAt < 60000) return settingsCache;
  const { rows } = await query('SELECT key, value FROM settings');
  settingsCache = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  settingsAt = Date.now();
  return settingsCache;
}
function clearSettingsCache() {
  settingsCache = null;
}

const intOrNull = (v) => (v === undefined || v === null || v === '' ? null : parseInt(v, 10));

module.exports = { ah, httpError, validate, notify, managersOf, directorsOf, getSettings, clearSettingsCache, intOrNull };
