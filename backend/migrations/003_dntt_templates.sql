-- =============================================================
-- Migration 003: Mẫu ĐNTT riêng của từng công ty (file Excel gốc)
-- =============================================================
CREATE TABLE dntt_templates (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  company_id  INT REFERENCES companies(id) ON DELETE SET NULL,  -- NULL = dùng chung
  file_name   VARCHAR(255),
  file        BYTEA NOT NULL,          -- file Excel gốc, giữ nguyên
  sheet_name  VARCHAR(100) NOT NULL,   -- sheet giấy đề nghị chuyển khoản
  fields      JSONB NOT NULL,          -- các ô nhận diện được
  is_default  BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_dntt_templates_company ON dntt_templates(company_id);

ALTER TABLE payment_requests ADD COLUMN template_id INT REFERENCES dntt_templates(id) ON DELETE SET NULL;
