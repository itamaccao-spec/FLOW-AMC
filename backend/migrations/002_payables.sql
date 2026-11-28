-- =============================================================
-- Migration 002: Công nợ phải trả nhà cung cấp
-- =============================================================

-- Nhà cung cấp / nhà thầu
CREATE TABLE suppliers (
  id            SERIAL PRIMARY KEY,
  code          VARCHAR(30)  NOT NULL UNIQUE,
  name          VARCHAR(255) NOT NULL,
  tax_code      VARCHAR(30),
  contact_name  VARCHAR(120),
  phone         VARCHAR(30),
  email         VARCHAR(255),
  address       VARCHAR(500),
  bank_account  VARCHAR(50),
  bank_name     VARCHAR(255),
  note          TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Khoản phải trả (theo hoá đơn / hợp đồng / đợt nghiệm thu)
CREATE TABLE payables (
  id             SERIAL PRIMARY KEY,
  company_id     INT NOT NULL REFERENCES companies(id),       -- Công ty nợ
  supplier_id    INT NOT NULL REFERENCES suppliers(id),
  department_id  INT REFERENCES departments(id),              -- Phòng ban phát sinh (tuỳ chọn)
  doc_no         VARCHAR(100),                                -- Số hoá đơn / hợp đồng
  description    VARCHAR(1000) NOT NULL,                      -- Nội dung
  invoice_date   DATE,                                        -- Ngày hoá đơn / phát sinh
  due_date       DATE,                                        -- Hạn thanh toán
  amount         NUMERIC(18,0) NOT NULL CHECK (amount > 0),   -- Tổng phải trả (VNĐ)
  paid_amount    NUMERIC(18,0) NOT NULL DEFAULT 0,            -- Đã trả (tự cập nhật)
  -- unpaid: chưa trả | partial: trả một phần | paid: đã trả đủ | cancelled: huỷ
  status         VARCHAR(12) NOT NULL DEFAULT 'unpaid'
                 CHECK (status IN ('unpaid','partial','paid','cancelled')),
  note           TEXT,
  created_by     INT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payables_supplier ON payables(supplier_id);
CREATE INDEX idx_payables_company ON payables(company_id);
CREATE INDEX idx_payables_due ON payables(due_date) WHERE status IN ('unpaid','partial');

-- Các đợt thanh toán
CREATE TABLE payable_payments (
  id           SERIAL PRIMARY KEY,
  payable_id   INT NOT NULL REFERENCES payables(id) ON DELETE CASCADE,
  pay_date     DATE NOT NULL,
  amount       NUMERIC(18,0) NOT NULL CHECK (amount > 0),
  method       VARCHAR(20) NOT NULL DEFAULT 'bank' CHECK (method IN ('bank','cash','offset','other')),
  reference    VARCHAR(100),   -- Số UNC / phiếu chi
  note         TEXT,
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payable_payments_payable ON payable_payments(payable_id);

-- ---------- Liên kết hoá đơn điện tử ----------
-- Mã số thuế công ty (để khớp người mua trên hoá đơn)
ALTER TABLE companies ADD COLUMN tax_code VARCHAR(30);
CREATE UNIQUE INDEX uq_companies_tax_code ON companies(tax_code) WHERE tax_code IS NOT NULL;

-- Số ngày được nợ mặc định của từng NCC (để tự tính hạn thanh toán)
ALTER TABLE suppliers ADD COLUMN payment_terms_days INT CHECK (payment_terms_days BETWEEN 0 AND 365);
CREATE UNIQUE INDEX uq_suppliers_tax_code ON suppliers(tax_code) WHERE tax_code IS NOT NULL AND tax_code <> '';

ALTER TABLE payables
  ADD COLUMN invoice_series VARCHAR(20),          -- Ký hiệu, vd 1C26TAP
  ADD COLUMN invoice_no     VARCHAR(20),          -- Số hoá đơn, vd 48430
  ADD COLUMN lookup_code    VARCHAR(255),         -- Mã tra cứu / mã CQT
  ADD COLUMN vat_amount     NUMERIC(18,0),
  ADD COLUMN source         VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','xml','gmail')),
  ADD COLUMN source_ref     VARCHAR(500),         -- Message-ID email gốc
  ADD COLUMN items          JSONB;                -- Danh sách hàng hoá trên hoá đơn
-- Một hoá đơn (NCC + ký hiệu + số) chỉ nhập một lần
CREATE UNIQUE INDEX uq_payables_invoice ON payables(supplier_id, invoice_series, invoice_no)
  WHERE invoice_no IS NOT NULL;

-- Nhật ký các email đã xử lý khi đồng bộ Gmail (để lần sau bỏ qua)
CREATE TABLE gmail_sync_log (
  message_id   VARCHAR(500) PRIMARY KEY,
  subject      VARCHAR(1000),
  result       VARCHAR(20) NOT NULL,     -- created | duplicate | skipped | error
  detail       TEXT,
  payable_id   INT REFERENCES payables(id) ON DELETE SET NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO settings(key, value) VALUES ('payable_due_days', '30') ON CONFLICT DO NOTHING;

-- Lịch sử lập Giấy đề nghị chuyển khoản / thanh toán (ĐNTT)
CREATE TABLE payment_requests (
  id           SERIAL PRIMARY KEY,
  payable_id   INT NOT NULL REFERENCES payables(id) ON DELETE CASCADE,
  form         VARCHAR(10) NOT NULL DEFAULT '01A',   -- 01A: chuyển khoản, 02A: tiền mặt
  amount       NUMERIC(18,0) NOT NULL,
  content      VARCHAR(1000),
  requester    VARCHAR(120),
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payment_requests_payable ON payment_requests(payable_id);

-- Người đề nghị / bộ phận mặc định in trên ĐNTT
INSERT INTO settings(key, value) VALUES ('dntt_requester', ''), ('dntt_department', '') ON CONFLICT DO NOTHING;
