-- Nhà cung cấp & Theo dõi tài khoản AI riêng từng người (giống công nợ – migration 052). Mẫu ĐNTT vẫn dùng chung.
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS owner_id INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS created_by INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ai_accounts ADD COLUMN IF NOT EXISTS owner_id INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ai_invoices ADD COLUMN IF NOT EXISTS owner_id INT REFERENCES users(id) ON DELETE SET NULL;

-- mã NCC / MST: duy nhất trong phạm vi 1 người (2 người cùng mua 1 NCC → mỗi người 1 bản)
ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_code_key;
DROP INDEX IF EXISTS uq_suppliers_tax_code;

-- Chia NCC hiện có: thuộc người có công nợ với NCC; nhiều người → mỗi người 1 bản (chuyển công nợ của họ sang bản đó)
DO $$
DECLARE
  s RECORD; o INT; first BOOLEAN; nid INT; adm INT;
  seq TEXT := pg_get_serial_sequence('suppliers', 'id');
BEGIN
  SELECT id INTO adm FROM users WHERE role = 'admin' ORDER BY id LIMIT 1;
  FOR s IN SELECT id, created_by FROM suppliers WHERE owner_id IS NULL ORDER BY id LOOP
    first := TRUE;
    FOR o IN SELECT DISTINCT p.owner_id FROM payables p WHERE p.supplier_id = s.id AND p.owner_id IS NOT NULL
             ORDER BY 1 LOOP
      IF first THEN
        UPDATE suppliers SET owner_id = o WHERE id = s.id;
        first := FALSE;
      ELSE
        nid := nextval(seq);
        CREATE TEMP TABLE IF NOT EXISTS _sup_copy AS SELECT * FROM suppliers WITH NO DATA;
        DELETE FROM _sup_copy;
        INSERT INTO _sup_copy SELECT * FROM suppliers WHERE id = s.id;
        UPDATE _sup_copy SET id = nid, owner_id = o;
        INSERT INTO suppliers SELECT * FROM _sup_copy;
        UPDATE payables SET supplier_id = nid WHERE supplier_id = s.id AND owner_id = o;
      END IF;
    END LOOP;
    IF first THEN UPDATE suppliers SET owner_id = COALESCE(s.created_by, adm) WHERE id = s.id; END IF;
  END LOOP;
END $$;
UPDATE ai_accounts SET owner_id = COALESCE(created_by, (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1)) WHERE owner_id IS NULL;
UPDATE ai_invoices i SET owner_id = COALESCE(i.created_by, (SELECT a.owner_id FROM ai_accounts a WHERE a.id = i.account_id), (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1)) WHERE owner_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_owner_code ON suppliers(COALESCE(owner_id, 0), lower(code));
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_owner_tax ON suppliers(COALESCE(owner_id, 0), tax_code) WHERE tax_code IS NOT NULL AND tax_code <> '';
CREATE INDEX IF NOT EXISTS idx_suppliers_owner ON suppliers(owner_id);
CREATE INDEX IF NOT EXISTS idx_ai_accounts_owner ON ai_accounts(owner_id);
CREATE INDEX IF NOT EXISTS idx_ai_invoices_owner ON ai_invoices(owner_id);
DROP INDEX IF EXISTS ux_ai_invoices_ref;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ai_invoices_ref ON ai_invoices(COALESCE(owner_id, 0), source_ref) WHERE source_ref IS NOT NULL;

-- bản ghi mới: người sở hữu = người tạo (khi câu lệnh không ghi owner_id)
CREATE OR REPLACE FUNCTION set_owner_from_creator() RETURNS trigger AS $$
BEGIN
  IF NEW.owner_id IS NULL THEN NEW.owner_id := NEW.created_by; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_suppliers_owner ON suppliers;
CREATE TRIGGER trg_suppliers_owner BEFORE INSERT ON suppliers FOR EACH ROW EXECUTE FUNCTION set_owner_from_creator();
DROP TRIGGER IF EXISTS trg_ai_accounts_owner ON ai_accounts;
CREATE TRIGGER trg_ai_accounts_owner BEFORE INSERT ON ai_accounts FOR EACH ROW EXECUTE FUNCTION set_owner_from_creator();
DROP TRIGGER IF EXISTS trg_ai_invoices_owner ON ai_invoices;
CREATE TRIGGER trg_ai_invoices_owner BEFORE INSERT ON ai_invoices FOR EACH ROW EXECUTE FUNCTION set_owner_from_creator();
