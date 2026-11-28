-- 019: Tạo hợp đồng lao động hàng loạt từ mẫu Word / Excel
CREATE TABLE contract_doc_templates (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  format      VARCHAR(5) NOT NULL CHECK (format IN ('docx','xlsx')),
  file_name   VARCHAR(255) NOT NULL,
  data        BYTEA NOT NULL,          -- mẫu đã chèn trường {{...}}
  original    BYTEA,                   -- file gốc anh tải lên
  fields      TEXT[] NOT NULL DEFAULT '{}',
  samples     JSONB NOT NULL DEFAULT '{}',   -- giá trị mẫu đọc được (để anh đối chiếu)
  doc_prefix  VARCHAR(20),             -- HĐLĐ / HĐTV … trong số hợp đồng
  type_id     INT REFERENCES contract_types(id) ON DELETE SET NULL,
  company_id  INT REFERENCES companies(id) ON DELETE SET NULL,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- thông tin người đại diện ký HĐ theo công ty
ALTER TABLE companies ADD COLUMN representative VARCHAR(255), ADD COLUMN representative_title VARCHAR(255), ADD COLUMN phone VARCHAR(60),
  ADD COLUMN contract_symbol VARCHAR(40);
