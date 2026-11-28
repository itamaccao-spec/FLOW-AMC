/**
 * Chuẩn bị CSDL riêng cho test (TEST_DATABASE_URL): tạo database nếu chưa có, chạy migrate + tạo admin.
 *   npm run test:setup
 */
require('dotenv').config();
const { execFileSync } = require('child_process');
const path = require('path');
const { Client } = require('pg');

(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { console.error('✗ Thiếu TEST_DATABASE_URL trong backend/.env'); process.exit(1); }
  if (url === process.env.DATABASE_URL) console.warn('! TEST_DATABASE_URL trùng DATABASE_URL - test sẽ ghi vào CSDL đang dùng');
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.slice(1));
  const admin = new URL(url); admin.pathname = '/postgres';
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  const has = (await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount;
  if (!has) { await c.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`); console.log(`✓ Đã tạo database ${name}`); }
  await c.end();
  const env = { ...process.env, DATABASE_URL: url };
  for (const s of ['migrate.js', 'seed.js']) execFileSync(process.execPath, [path.join(__dirname, s)], { env, stdio: 'inherit' });
  console.log('✓ CSDL test sẵn sàng: npm test');
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
