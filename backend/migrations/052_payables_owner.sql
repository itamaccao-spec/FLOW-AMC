-- Công nợ riêng từng người: mỗi khoản thuộc người đã tạo / đồng bộ (owner_id). Admin có chế độ "Tất cả mọi người".
ALTER TABLE payables ADD COLUMN IF NOT EXISTS owner_id INT REFERENCES users(id) ON DELETE SET NULL;
UPDATE payables SET owner_id = COALESCE(created_by, (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1)) WHERE owner_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_payables_owner ON payables(owner_id);

-- khoản mới: owner = người tạo (mọi câu INSERT đều ghi created_by)
CREATE OR REPLACE FUNCTION payables_set_owner() RETURNS trigger AS $$
BEGIN
  IF NEW.owner_id IS NULL THEN NEW.owner_id := NEW.created_by; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_payables_owner ON payables;
CREATE TRIGGER trg_payables_owner BEFORE INSERT ON payables FOR EACH ROW EXECUTE FUNCTION payables_set_owner();

-- 1 hóa đơn được nhập 1 lần cho MỖI người (2 người cùng nhận hóa đơn thì mỗi người có bản riêng)
DROP INDEX IF EXISTS uq_payables_invoice;
CREATE UNIQUE INDEX uq_payables_invoice ON payables(COALESCE(owner_id, 0), supplier_id, invoice_series, invoice_no) WHERE invoice_no IS NOT NULL;

-- nhật ký đồng bộ email: theo từng người (cùng 1 email, người khác vẫn đồng bộ được)
ALTER TABLE gmail_sync_log DROP CONSTRAINT IF EXISTS gmail_sync_log_pkey;
ALTER TABLE gmail_sync_log ADD COLUMN IF NOT EXISTS id SERIAL;
ALTER TABLE gmail_sync_log ADD PRIMARY KEY (id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gmail_sync_log_user ON gmail_sync_log(message_id, (COALESCE(user_id, 0)));
