-- Nhật ký công nợ: hoá đơn mới, NCC mới, đồng bộ Gmail, thanh toán, ĐNTT, xoá…
CREATE TABLE payable_log (
  id           SERIAL PRIMARY KEY,
  kind         VARCHAR(30) NOT NULL,      -- invoice_new | supplier_new | sync | import | paid | unpaid | payment | dntt | delete | purge | supplier_delete | supplier_update
  title        VARCHAR(1000) NOT NULL,
  amount       NUMERIC(18,0),
  source       VARCHAR(20),               -- gmail | xml | pdf | manual | seller
  payable_id   INT REFERENCES payables(id) ON DELETE SET NULL,
  supplier_id  INT REFERENCES suppliers(id) ON DELETE SET NULL,
  company_id   INT REFERENCES companies(id) ON DELETE SET NULL,
  detail       JSONB,
  created_by   INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payable_log_time ON payable_log(created_at DESC);
CREATE INDEX idx_payable_log_kind ON payable_log(kind);
-- Đánh dấu người dùng đã xem cảnh báo đến log id nào
CREATE TABLE payable_log_seen (
  user_id  INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_id  INT NOT NULL DEFAULT 0
);
