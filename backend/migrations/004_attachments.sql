-- =============================================================
-- Migration 004: Chứng từ đính kèm khoản công nợ (ảnh, PDF, Excel, XML...)
-- =============================================================
CREATE TABLE payable_attachments (
  id          SERIAL PRIMARY KEY,
  payable_id  INT NOT NULL REFERENCES payables(id) ON DELETE CASCADE,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(100),
  size        INT,
  data        BYTEA NOT NULL,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payable_attachments_payable ON payable_attachments(payable_id);
