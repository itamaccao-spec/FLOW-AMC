/**
 * Chạy các file migrations/*.sql chưa áp dụng (theo thứ tự tên file)
 *   npm run migrate
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');

(async () => {
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const dir = path.join(__dirname, '..', 'migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    let n = 0;
    for (const f of files) {
      if (done.has(f)) continue;
      console.log(`→ Áp dụng ${f}`);
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await client.query('COMMIT');
        n++;
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`${f}: ${e.message}`);
      }
    }
    console.log(n ? `✓ Đã áp dụng ${n} migration` : '✓ Cơ sở dữ liệu đã ở phiên bản mới nhất');
  } catch (e) {
    console.error('✗ Lỗi migrate:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
