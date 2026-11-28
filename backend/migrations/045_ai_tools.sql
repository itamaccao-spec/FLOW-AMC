-- 045: Theo dõi tài khoản / gói AI (Công nợ): danh mục tài khoản, người dùng, hóa đơn, bảng kê thanh toán
CREATE TABLE IF NOT EXISTS ai_accounts (
  id            SERIAL PRIMARY KEY,
  tool          VARCHAR(60) NOT NULL,              -- Claude, ChatGPT, Gemini, DeepSeek…
  vendor        VARCHAR(160),                      -- Anthropic, PBC; OpenAI OpCo, LLC…
  plan          VARCHAR(200),                      -- Team – Standard, ChatGPT Plus…
  login_email   VARCHAR(200),
  seats         INT NOT NULL DEFAULT 1 CHECK (seats > 0),
  cycle         VARCHAR(10) NOT NULL DEFAULT 'month' CHECK (cycle IN ('month','year','prepaid')),
  currency      VARCHAR(3) NOT NULL DEFAULT 'USD',
  unit_price    NUMERIC(16,2),                     -- giá / chỗ / kỳ (chưa thuế)
  tax_rate      NUMERIC(5,4) NOT NULL DEFAULT 0.1,
  tax_mode      VARCHAR(5) NOT NULL DEFAULT 'net' CHECK (tax_mode IN ('net','gross')), -- gross: thuế = giá/(1-t)×t
  company_id    INT REFERENCES companies(id),      -- công ty đứng tên thanh toán
  card          VARCHAR(60),
  next_renewal  DATE,
  status        VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled')),
  note          TEXT,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ai_account_users (
  id           SERIAL PRIMARY KEY,
  account_id   INT NOT NULL REFERENCES ai_accounts(id) ON DELETE CASCADE,
  user_id      INT REFERENCES users(id) ON DELETE SET NULL,
  user_name    VARCHAR(160),                       -- người ngoài / chưa có tài khoản
  company_id   INT REFERENCES companies(id),       -- công ty của người dùng (tính chi phí)
  from_date    DATE,
  to_date      DATE,
  note         VARCHAR(300)
);
CREATE TABLE IF NOT EXISTS ai_invoices (
  id           SERIAL PRIMARY KEY,
  account_id   INT REFERENCES ai_accounts(id) ON DELETE SET NULL,
  company_id   INT REFERENCES companies(id),       -- công ty thanh toán
  tool         VARCHAR(60),
  vendor       VARCHAR(160),
  plan         VARCHAR(200),
  doc_no       VARCHAR(300),
  pay_date     DATE NOT NULL,
  period_from  DATE,
  period_to    DATE,
  currency     VARCHAR(3) NOT NULL DEFAULT 'USD',
  qty          NUMERIC(12,2) NOT NULL DEFAULT 1,
  unit_price   NUMERIC(16,2) NOT NULL DEFAULT 0,
  tax_rate     NUMERIC(5,4) NOT NULL DEFAULT 0,
  tax_mode     VARCHAR(5) NOT NULL DEFAULT 'net' CHECK (tax_mode IN ('net','gross')),
  tax          NUMERIC(16,2) NOT NULL DEFAULT 0,
  total        NUMERIC(16,2) NOT NULL DEFAULT 0,    -- tổng nguyên tệ
  rate         NUMERIC(12,2),                       -- tỷ giá ghi nhận (USD)
  account_email VARCHAR(200),
  note         TEXT,
  source       VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','pdf','gmail','excel')),
  source_ref   VARCHAR(500),
  file_name    VARCHAR(255),
  file_mime    VARCHAR(80),
  file_data    BYTEA,
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ai_invoices_ref ON ai_invoices(source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_invoices_date ON ai_invoices(pay_date);
