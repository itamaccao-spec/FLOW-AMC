-- Work+: soạn hợp đồng mua / bán, review nhiều người, duyệt nhiều cấp (tuỳ biến)
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bank_account VARCHAR(60), ADD COLUMN IF NOT EXISTS bank_name VARCHAR(255);

CREATE TABLE IF NOT EXISTS biz_contract_templates (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(200) NOT NULL,
  kind        VARCHAR(10) NOT NULL DEFAULT 'all' CHECK (kind IN ('buy','sell','all')),
  format      VARCHAR(10) NOT NULL CHECK (format IN ('text','docx')),
  content     TEXT,                 -- mẫu dạng chữ (dán vào), có {{truong}}
  file        BYTEA,                -- mẫu Word
  file_name   VARCHAR(255),
  fields      JSONB NOT NULL DEFAULT '[]',
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS biz_approval_flows (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(200) NOT NULL,
  kind       VARCHAR(10) NOT NULL DEFAULT 'all' CHECK (kind IN ('buy','sell','all')),
  min_value  NUMERIC(18,0),
  steps      JSONB NOT NULL DEFAULT '[]',   -- [{name, approver_ids:[...]}]
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS biz_contracts (
  id             SERIAL PRIMARY KEY,
  code           VARCHAR(60),
  kind           VARCHAR(10) NOT NULL CHECK (kind IN ('buy','sell')),
  title          VARCHAR(300) NOT NULL,
  company_id     INT REFERENCES companies(id),
  department_id  INT REFERENCES departments(id),
  supplier_id    INT REFERENCES suppliers(id) ON DELETE SET NULL,
  partner        JSONB NOT NULL DEFAULT '{}',   -- name, tax_code, address, representative, title, phone, email, bank_account, bank_name
  value          NUMERIC(18,0),
  vat_rate       NUMERIC(5,2) DEFAULT 10,
  sign_date      DATE,
  start_date     DATE,
  end_date       DATE,
  terms          JSONB NOT NULL DEFAULT '{}',   -- noi_dung, thanh_toan, giao_hang, bao_hanh, khac...
  template_id    INT REFERENCES biz_contract_templates(id) ON DELETE SET NULL,
  body           TEXT,
  file           BYTEA,
  file_name      VARCHAR(255),
  status         VARCHAR(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','approving','approved','rejected','signed','cancelled')),
  flow_id        INT REFERENCES biz_approval_flows(id) ON DELETE SET NULL,
  flow_steps     JSONB,                         -- chụp lại các bước lúc gửi duyệt
  current_step   INT NOT NULL DEFAULT 0,
  created_by     INT REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_biz_contracts_status ON biz_contracts(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS biz_contract_members (
  contract_id INT NOT NULL REFERENCES biz_contracts(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        VARCHAR(10) NOT NULL DEFAULT 'reviewer' CHECK (role IN ('viewer','reviewer','editor')),
  PRIMARY KEY (contract_id, user_id)
);
CREATE TABLE IF NOT EXISTS biz_contract_comments (
  id          SERIAL PRIMARY KEY,
  contract_id INT NOT NULL REFERENCES biz_contracts(id) ON DELETE CASCADE,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  quote       TEXT,
  body        TEXT NOT NULL,
  resolved    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS biz_contract_events (
  id          SERIAL PRIMARY KEY,
  contract_id INT NOT NULL REFERENCES biz_contracts(id) ON DELETE CASCADE,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(20) NOT NULL,      -- create, edit, review, submit, approve, reject, sign, cancel, upload
  step_index  INT,
  step_name   VARCHAR(200),
  note        TEXT,
  body        TEXT,                      -- bản nội dung tại thời điểm sửa (lịch sử phiên bản)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_biz_contract_events ON biz_contract_events(contract_id, id);
