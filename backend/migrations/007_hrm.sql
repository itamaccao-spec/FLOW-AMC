-- =====================================================================
-- 007: Quản lý nhân sự (HRM) kiểu Base.vn + phân quyền chi tiết theo nhóm quyền
-- =====================================================================

-- ---------- Nhóm quyền (vai trò tuỳ chỉnh) ----------
-- permissions: { "hrm_profile": ["view","create","edit","delete","export"], "leave": ["view","approve"], ... }
-- scope: own (chỉ của mình) | department | company | group (toàn tập đoàn)
CREATE TABLE roles (
  id           SERIAL PRIMARY KEY,
  name         VARCHAR(120) NOT NULL UNIQUE,
  description  TEXT,
  scope        VARCHAR(12) NOT NULL DEFAULT 'company' CHECK (scope IN ('own','department','company','group')),
  permissions  JSONB NOT NULL DEFAULT '{}',
  is_system    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE user_roles (
  user_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id  INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

INSERT INTO roles(name, description, scope, permissions, is_system) VALUES
 ('Nhân sự tập đoàn', 'Phòng HCNS tập đoàn: quản lý toàn bộ hồ sơ, hợp đồng, chấm công, nghỉ phép, tài khoản', 'group',
  '{"hrm_profile":["view","create","edit","delete","export"],"hrm_contract":["view","create","edit","delete","export"],"leave":["view","approve","edit"],"attendance":["view","edit","import","export"],"reward":["view","create","edit","delete"],"account":["view","create","edit"]}', TRUE),
 ('Nhân sự công ty', 'Cán bộ HCNS tại công ty thành viên', 'company',
  '{"hrm_profile":["view","create","edit","export"],"hrm_contract":["view","create","edit","export"],"leave":["view","approve"],"attendance":["view","edit","import","export"],"reward":["view","create","edit"],"account":["view","create","edit"]}', TRUE),
 ('Chấm công', 'Chỉ nhập / import chấm công', 'company',
  '{"attendance":["view","edit","import","export"],"hrm_profile":["view"]}', TRUE),
 ('Kế toán công nợ', 'Xem & xử lý công nợ phải trả, lập ĐNTT', 'company',
  '{"payables":["view","create","edit","delete","export"]}', TRUE)
ON CONFLICT DO NOTHING;

-- ---------- Hồ sơ nhân sự ----------
CREATE TABLE employee_profiles (
  user_id             INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  gender              VARCHAR(10) CHECK (gender IN ('male','female','other')),
  birth_date          DATE,
  birth_place         VARCHAR(255),
  id_number           VARCHAR(20),          -- CCCD
  id_issue_date       DATE,
  id_issue_place      VARCHAR(255),
  permanent_address   TEXT,
  current_address     TEXT,
  personal_email      VARCHAR(255),
  marital_status      VARCHAR(20),
  education_level     VARCHAR(60),          -- Trung cấp / Cao đẳng / Đại học / Thạc sĩ ...
  major               VARCHAR(255),
  school              VARCHAR(255),
  personal_tax_code   VARCHAR(20),
  social_insurance_no VARCHAR(20),
  health_insurance_no VARCHAR(20),
  bank_account        VARCHAR(50),
  bank_name           VARCHAR(255),
  hire_date           DATE,
  probation_end       DATE,
  employment_type     VARCHAR(20) DEFAULT 'fulltime' CHECK (employment_type IN ('fulltime','parttime','probation','intern','seasonal','collaborator')),
  job_level           VARCHAR(60),
  direct_manager_id   INT REFERENCES users(id) ON DELETE SET NULL,
  work_location       VARCHAR(255),
  work_status         VARCHAR(20) NOT NULL DEFAULT 'working' CHECK (work_status IN ('probation','working','maternity','suspended','resigned')),
  resign_date         DATE,
  resign_reason       TEXT,
  emergency_name      VARCHAR(255),
  emergency_phone     VARCHAR(30),
  emergency_relation  VARCHAR(60),
  note                TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- Hợp đồng lao động ----------
CREATE TABLE employee_contracts (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contract_no   VARCHAR(60),
  contract_type VARCHAR(20) NOT NULL CHECK (contract_type IN ('probation','definite','indefinite','seasonal','service','intern')),
  sign_date     DATE,
  start_date    DATE NOT NULL,
  end_date      DATE,
  position      VARCHAR(120),
  base_salary   NUMERIC(15,0),
  insurance_salary NUMERIC(15,0),
  allowance     NUMERIC(15,0),
  status        VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','expired','terminated')),
  note          TEXT,
  file_name     VARCHAR(255),
  file_data     BYTEA,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_contract_user ON employee_contracts(user_id);

-- ---------- Khen thưởng / kỷ luật ----------
CREATE TABLE employee_rewards (
  id          SERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        VARCHAR(12) NOT NULL CHECK (kind IN ('reward','discipline')),
  decision_no VARCHAR(60),
  decision_date DATE NOT NULL,
  title       VARCHAR(500) NOT NULL,
  amount      NUMERIC(15,0),
  note        TEXT,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- Nghỉ phép ----------
CREATE TABLE leave_requests (
  id           SERIAL PRIMARY KEY,
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id   INT REFERENCES companies(id),
  department_id INT REFERENCES departments(id),
  leave_type   VARCHAR(20) NOT NULL CHECK (leave_type IN ('annual','sick','unpaid','maternity','wedding','funeral','business','remote','other')),
  from_date    DATE NOT NULL,
  to_date      DATE NOT NULL,
  half         VARCHAR(10) NOT NULL DEFAULT 'full' CHECK (half IN ('full','morning','afternoon')),
  days         NUMERIC(5,1) NOT NULL,
  reason       TEXT,
  handover_to  INT REFERENCES users(id),
  status       VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  approver_id  INT REFERENCES users(id),
  approved_at  TIMESTAMPTZ,
  approver_note TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_leave_user ON leave_requests(user_id, from_date);

-- ---------- Chấm công ----------
CREATE TABLE attendance (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  DATE NOT NULL,
  check_in   TIME,
  check_out  TIME,
  -- x: đi làm | late: đi muộn | half: nửa ngày | leave: nghỉ phép | unpaid: nghỉ không lương | absent: vắng | business: công tác | remote: làm từ xa | holiday: lễ
  code       VARCHAR(10) NOT NULL DEFAULT 'x' CHECK (code IN ('x','late','half','leave','unpaid','absent','business','remote','holiday','off')),
  work_value NUMERIC(3,1) NOT NULL DEFAULT 1,
  late_minutes INT NOT NULL DEFAULT 0,
  note       VARCHAR(500),
  source     VARCHAR(10) NOT NULL DEFAULT 'manual',
  updated_by INT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, work_date)
);

INSERT INTO settings(key, value) VALUES
  ('leave_annual_days', '12'),
  ('work_start_time', '08:00'),
  ('work_end_time', '17:30'),
  ('work_saturday', '0.5')     -- công thứ 7: 0 (nghỉ) / 0.5 / 1
ON CONFLICT DO NOTHING;

-- Tạo hồ sơ trống cho người dùng hiện có
INSERT INTO employee_profiles(user_id) SELECT id FROM users ON CONFLICT DO NOTHING;
