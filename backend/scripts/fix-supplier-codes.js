/** Đổi mã NCC cũ (đang là MST / NCCxxxx) sang tên công ty rút gọn. Chạy 1 lần, an toàn chạy lại. */
require('dotenv').config();
const { pool } = require('../src/db');
const { uniqueSupplierCode } = require('../src/lib/supplierCode');
(async () => {
  const q = pool.query.bind(pool);
  const { rows } = await q(`SELECT id, code, name, tax_code FROM suppliers WHERE code = tax_code OR code ~ '^[0-9-]{8,}$' OR code ~ '^NCC[0-9]+$'`);
  let n = 0;
  for (const s of rows) {
    const code = await uniqueSupplierCode(q, s.name, s.id);
    if (code && code !== s.code) { await q('UPDATE suppliers SET code=$1 WHERE id=$2', [code, s.id]); n++; }
  }
  console.log(`✓ Đổi mã ${n} nhà cung cấp sang tên công ty`);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
