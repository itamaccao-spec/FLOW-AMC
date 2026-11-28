-- =====================================================================
-- 013: Tài khoản & phân quyền ứng dụng (kiểu Base Account) + Base Work
-- =====================================================================
-- Ứng dụng (phân hệ) trong hệ thống
CREATE TABLE apps (
  code        VARCHAR(30) PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  description TEXT,
  icon        VARCHAR(10),
  default_all BOOLEAN NOT NULL DEFAULT TRUE,   -- mọi tài khoản được dùng (trừ khi bị chặn)
  sort_order  INT NOT NULL DEFAULT 0
);
INSERT INTO apps(code, name, description, icon, default_all, sort_order) VALUES
  ('report',   'Báo cáo công việc', 'Báo cáo ngày/tuần/tháng, báo cáo phòng ban, mẫu báo cáo', '✎', TRUE, 1),
  ('work',     'Công việc & dự án', 'Giao việc, dự án/phòng ban, Kanban, Gantt, workload', '☑', TRUE, 2),
  ('hrm',      'Nhân sự (HRM)', 'Hồ sơ, hợp đồng, nghỉ phép, chấm công, chính sách', '☺', TRUE, 3),
  ('payables', 'Công nợ phải trả', 'Công nợ nhà cung cấp, hoá đơn, ĐNTT', '₫', FALSE, 4)
ON CONFLICT DO NOTHING;

-- Thành viên / quản trị viên của từng ứng dụng.  access: allow | deny ; is_admin: quản trị ứng dụng
CREATE TABLE app_members (
  app_code  VARCHAR(30) NOT NULL REFERENCES apps(code) ON DELETE CASCADE,
  user_id   INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access    VARCHAR(5) NOT NULL DEFAULT 'allow' CHECK (access IN ('allow','deny')),
  is_admin  BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (app_code, user_id)
);

-- Nhóm người dùng
CREATE TABLE user_groups (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  handle      VARCHAR(60) UNIQUE,
  description TEXT,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE user_group_members (
  group_id INT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  user_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
-- Nhóm được cấp ứng dụng
CREATE TABLE app_groups (
  app_code VARCHAR(30) NOT NULL REFERENCES apps(code) ON DELETE CASCADE,
  group_id INT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (app_code, group_id)
);

-- Phạm vi dữ liệu mở rộng: thêm công ty / phòng ban ngoài đơn vị của mình
CREATE TABLE user_scopes (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id    INT REFERENCES companies(id) ON DELETE CASCADE,
  department_id INT REFERENCES departments(id) ON DELETE CASCADE,
  CHECK (company_id IS NOT NULL OR department_id IS NOT NULL)
);
CREATE INDEX idx_user_scopes_user ON user_scopes(user_id);

-- Lịch sử đăng nhập
CREATE TABLE login_log (
  id         SERIAL PRIMARY KEY,
  user_id    INT REFERENCES users(id) ON DELETE CASCADE,
  username   VARCHAR(60),
  success    BOOLEAN NOT NULL,
  ip         VARCHAR(60),
  user_agent VARCHAR(300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_login_log_time ON login_log(created_at DESC);
ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMPTZ, ADD COLUMN allowed_ips TEXT;

-- ---------- Base Work ----------
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('todo','in_progress','review','done','cancelled','failed'));
ALTER TABLE projects ADD COLUMN kind VARCHAR(12) NOT NULL DEFAULT 'project' CHECK (kind IN ('project','department')),
                     ADD COLUMN block VARCHAR(255);    -- "Department" của Base: khối gom nhiều dự án/phòng ban
-- Nhóm công việc trong dự án (cột/section)
CREATE TABLE task_groups (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        VARCHAR(255) NOT NULL,
  sort_order  INT NOT NULL DEFAULT 0
);
ALTER TABLE tasks ADD COLUMN group_id INT REFERENCES task_groups(id) ON DELETE SET NULL,
                  ADD COLUMN labels TEXT[] NOT NULL DEFAULT '{}',
                  ADD COLUMN recurrence_id INT;
-- Công việc lặp lại
CREATE TABLE task_recurrences (
  id           SERIAL PRIMARY KEY,
  title        VARCHAR(500) NOT NULL,
  description  TEXT,
  assigner_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignee_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id   INT REFERENCES projects(id) ON DELETE CASCADE,
  group_id     INT REFERENCES task_groups(id) ON DELETE SET NULL,
  priority     VARCHAR(10) NOT NULL DEFAULT 'normal',
  frequency    VARCHAR(10) NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  weekdays     INT[] NOT NULL DEFAULT '{1,2,3,4,5}',   -- cho daily/weekly: 1=T2..7=CN
  month_day    INT,                                   -- cho monthly
  due_days     INT NOT NULL DEFAULT 0,                -- hạn = ngày tạo + n ngày
  checklist    TEXT[] NOT NULL DEFAULT '{}',
  start_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date     DATE,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  last_run     DATE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Thảo luận & tài liệu của dự án
CREATE TABLE project_posts (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id   INT REFERENCES project_posts(id) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE project_files (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(120),
  size        INT,
  data        BYTEA NOT NULL,
  folder      VARCHAR(255),
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
