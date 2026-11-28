const { Pool, types } = require('pg');

// Trả kiểu DATE về dạng chuỗi 'YYYY-MM-DD' để tránh lệch múi giờ
types.setTypeParser(1082, (v) => v);
// NUMERIC -> number
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
// COUNT(*) (bigint) -> number
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

pool.on('error', (err) => console.error('[db] lỗi kết nối:', err.message));

const query = (text, params) => pool.query(text, params);

/** Chạy nhiều lệnh trong một transaction */
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, tx };
