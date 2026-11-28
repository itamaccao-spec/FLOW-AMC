-- 043: Quản lý tài sản / thiết bị văn phòng, cho mượn – trả, bảo trì, kiểm kê
INSERT INTO apps(code, name, description, icon, default_all, sort_order)
VALUES ('asset', 'Tài sản', 'Tài sản, thiết bị văn phòng, cho mượn – trả, bảo trì, kiểm kê', 'laptop', TRUE, 6)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS asset_categories (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL UNIQUE,
  prefix      VARCHAR(10) NOT NULL DEFAULT 'TS',        -- tiền tố mã tự sinh: LT-0001
  kind        VARCHAR(10) NOT NULL DEFAULT 'unit' CHECK (kind IN ('unit','qty')), -- unit: từng chiếc; qty: theo số lượng
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO asset_categories(name, prefix, kind, sort_order) VALUES
  ('Laptop', 'LT', 'unit', 1), ('Máy tính để bàn', 'PC', 'unit', 2), ('Màn hình', 'MH', 'unit', 3),
  ('Máy chiếu', 'MC', 'unit', 4), ('Máy in / photo', 'MI', 'unit', 5), ('Điện thoại / máy tính bảng', 'DT', 'unit', 6),
  ('Bút chiếu', 'BC', 'qty', 7), ('Dụng cụ (tô vít, kìm…)', 'DC', 'qty', 8), ('Phụ kiện (chuột, cáp, sạc…)', 'PK', 'qty', 9),
  ('Bàn ghế, nội thất', 'NT', 'unit', 10)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS assets (
  id             SERIAL PRIMARY KEY,
  code           VARCHAR(40) NOT NULL UNIQUE,
  name           VARCHAR(255) NOT NULL,
  category_id    INT REFERENCES asset_categories(id) ON DELETE SET NULL,
  kind           VARCHAR(10) NOT NULL DEFAULT 'unit' CHECK (kind IN ('unit','qty')),
  qty_total      INT NOT NULL DEFAULT 1 CHECK (qty_total >= 0),
  unit           VARCHAR(20) NOT NULL DEFAULT 'cái',
  company_id     INT REFERENCES companies(id),
  department_id  INT REFERENCES departments(id),
  location       VARCHAR(255),
  holder_id      INT REFERENCES users(id) ON DELETE SET NULL,  -- người được giao sử dụng thường xuyên
  serial         VARCHAR(120),
  model          VARCHAR(160),
  supplier       VARCHAR(200),
  purchase_date  DATE,
  price          NUMERIC(16,0),
  warranty_until DATE,
  status         VARCHAR(12) NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','in_use','lent','repair','broken','lost','disposed')),
  note           TEXT,
  photo          BYTEA,
  photo_mime     VARCHAR(60),
  created_by     INT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_assets_company ON assets(company_id);
CREATE INDEX IF NOT EXISTS idx_assets_holder ON assets(holder_id);

CREATE TABLE IF NOT EXISTS asset_loans (
  id            SERIAL PRIMARY KEY,
  asset_id      INT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  borrower_id   INT REFERENCES users(id) ON DELETE SET NULL,
  borrower_name VARCHAR(200),                      -- người ngoài / khi không có tài khoản
  qty           INT NOT NULL DEFAULT 1 CHECK (qty > 0),
  lent_at       DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date      DATE,
  purpose       VARCHAR(500),
  cond_out      VARCHAR(500),
  returned_at   DATE,
  cond_in       VARCHAR(500),
  return_note   VARCHAR(500),
  lent_by       INT REFERENCES users(id),
  returned_by   INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_asset_loans_open ON asset_loans(asset_id) WHERE returned_at IS NULL;

CREATE TABLE IF NOT EXISTS asset_maintenance (
  id          SERIAL PRIMARY KEY,
  asset_id    INT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  work_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  kind        VARCHAR(12) NOT NULL DEFAULT 'repair' CHECK (kind IN ('repair','maintain','upgrade')),
  description TEXT NOT NULL,
  cost        NUMERIC(16,0),
  vendor      VARCHAR(200),
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS asset_audits (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(200) NOT NULL,
  company_id  INT REFERENCES companies(id),
  status      VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at   TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS asset_audit_items (
  audit_id    INT NOT NULL REFERENCES asset_audits(id) ON DELETE CASCADE,
  asset_id    INT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  result      VARCHAR(10) NOT NULL CHECK (result IN ('ok','missing','broken')),
  qty_found   INT,
  note        VARCHAR(500),
  checked_by  INT REFERENCES users(id),
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (audit_id, asset_id)
);
