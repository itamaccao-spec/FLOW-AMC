-- =====================================================================
-- 011: Hồ sơ & Hợp đồng nhân sự kiểu Base HRM
-- =====================================================================
ALTER TABLE employee_profiles
  ADD COLUMN official_date  DATE,            -- ngày chính thức
  ADD COLUMN office         VARCHAR(255),    -- văn phòng (vd Nhà máy Seraphin)
  ADD COLUMN work_schedule  VARCHAR(255),    -- lịch làm việc (vd Khối vận hành (Ca HC))
  ADD COLUMN salary_policy  VARCHAR(255),    -- chính sách lương (vd Lương Seraphin)
  ADD COLUMN specialty      VARCHAR(255);    -- khu vực / chuyên môn

-- Phân loại hợp đồng
CREATE TABLE contract_types (
  id            SERIAL PRIMARY KEY,
  code          VARCHAR(30) NOT NULL UNIQUE,
  name          VARCHAR(255) NOT NULL,
  base_type     VARCHAR(20) NOT NULL DEFAULT 'definite' CHECK (base_type IN ('probation','definite','indefinite','seasonal','service','intern','appendix')),
  default_months INT,                         -- thời hạn mặc định (tháng), NULL = không thời hạn
  description   TEXT,
  sort_order    INT NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO contract_types(code, name, base_type, default_months, sort_order) VALUES
  ('HĐLĐ', 'Hợp đồng lao động', 'definite', 12, 1),
  ('HĐLĐ-KXĐ', 'Hợp đồng lao động không xác định thời hạn', 'indefinite', NULL, 2),
  ('HĐTV', 'Hợp đồng thử việc', 'probation', 2, 3),
  ('HĐHV', 'Hợp đồng học việc / thực tập', 'intern', 3, 4),
  ('HĐTVu', 'Hợp đồng thời vụ', 'seasonal', 6, 5),
  ('HĐDV', 'Hợp đồng dịch vụ / khoán việc', 'service', NULL, 6),
  ('PLHĐ', 'Phụ lục hợp đồng', 'appendix', NULL, 7)
ON CONFLICT DO NOTHING;

ALTER TABLE employee_contracts DROP CONSTRAINT IF EXISTS employee_contracts_contract_type_check;
ALTER TABLE employee_contracts ADD CONSTRAINT employee_contracts_contract_type_check
  CHECK (contract_type IN ('probation','definite','indefinite','seasonal','service','intern','appendix'));
ALTER TABLE employee_contracts
  ADD COLUMN type_id       INT REFERENCES contract_types(id) ON DELETE SET NULL,
  ADD COLUMN sign_status   VARCHAR(12) NOT NULL DEFAULT 'signed' CHECK (sign_status IN ('unsigned','pending','signed')),
  ADD COLUMN office        VARCHAR(255),
  ADD COLUMN work_schedule VARCHAR(255),
  ADD COLUMN specialty     VARCHAR(255),
  ADD COLUMN salary_total  NUMERIC(15,0),
  ADD COLUMN components    JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN extra_info    TEXT,
  ADD COLUMN updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW();
UPDATE employee_contracts k SET type_id = t.id FROM contract_types t
 WHERE k.type_id IS NULL AND t.base_type = k.contract_type AND t.code IN ('HĐLĐ','HĐLĐ-KXĐ','HĐTV','HĐHV','HĐTVu','HĐDV');

-- Nhiều file đính kèm cho 1 hợp đồng
CREATE TABLE contract_files (
  id          SERIAL PRIMARY KEY,
  contract_id INT NOT NULL REFERENCES employee_contracts(id) ON DELETE CASCADE,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(120),
  size        INT,
  data        BYTEA NOT NULL,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO contract_files(contract_id, file_name, mime, size, data, created_by)
SELECT id, file_name, CASE WHEN file_name ILIKE '%.pdf' THEN 'application/pdf' ELSE 'application/octet-stream' END, length(file_data), file_data, created_by
  FROM employee_contracts WHERE file_data IS NOT NULL;
