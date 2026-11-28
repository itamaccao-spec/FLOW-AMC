/**
 * Nạp danh sách công ty trong tập đoàn (tên, MST, địa chỉ) từ data/cong-ty-tap-doan.json
 *   npm run import-companies
 * Khớp theo MST -> mã -> tên; công ty đã có sẽ được bổ sung MST/địa chỉ nếu đang trống.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');
const { normName } = require('../src/lib/einvoice');

(async () => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'cong-ty-tap-doan.json'), 'utf8'));
  const existing = (await pool.query('SELECT id, code, name, tax_code FROM companies')).rows;
  let added = 0, updated = 0;
  for (const c of list) {
    const found = (c.tax_code && existing.find((e) => e.tax_code === c.tax_code))
      || existing.find((e) => e.code.toUpperCase() === c.code.toUpperCase())
      || existing.find((e) => normName(e.name) === normName(c.name));
    if (found) {
      await pool.query(
        `UPDATE companies SET tax_code = COALESCE(tax_code, $1), address = COALESCE(address, $2) WHERE id = $3`,
        [c.tax_code, c.address, found.id]
      );
      updated++;
    } else {
      await pool.query(
        `INSERT INTO companies(code, name, tax_code, address, sort_order) VALUES ($1,$2,$3,$4,$5)`,
        [c.code, c.name, c.tax_code, c.address, 10 + added]
      );
      added++;
    }
  }
  console.log(`✓ Thêm ${added} công ty, cập nhật ${updated} công ty`);
  await pool.end();
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
