-- =============================================================
-- AMACCAO - Hệ thống Báo cáo công việc
-- Migration 001: Khởi tạo cấu trúc dữ liệu
-- Cơ cấu: Tập đoàn -> Công ty -> Phòng ban -> Nhân viên
-- =============================================================

-- Công ty thành viên (tập đoàn = toàn bộ hệ thống)
CREATE TABLE companies (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(20)  NOT NULL UNIQUE,
  name        VARCHAR(255) NOT NULL,
  address     VARCHAR(500),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Phòng ban thuộc công ty
CREATE TABLE departments (
  id          SERIAL PRIMARY KEY,
  company_id  INT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  code        VARCHAR(20)  NOT NULL,
  name        VARCHAR(255) NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code)
);

-- Vai trò:
--  admin            : Quản trị hệ thống (toàn quyền, quản lý danh mục)
--  group_director   : Ban Tổng giám đốc tập đoàn (xem toàn tập đoàn)
--  company_director : Giám đốc công ty thành viên (xem toàn công ty)
--  manager          : Trưởng phòng (duyệt báo cáo, giao việc trong phòng)
--  employee         : Nhân viên
CREATE TABLE users (
  id             SERIAL PRIMARY KEY,
  employee_code  VARCHAR(30)  NOT NULL UNIQUE,
  username       VARCHAR(60)  NOT NULL UNIQUE,
  password_hash  VARCHAR(255) NOT NULL,
  full_name      VARCHAR(255) NOT NULL,
  email          VARCHAR(255),
  phone          VARCHAR(30),
  position       VARCHAR(120),
  role           VARCHAR(20)  NOT NULL DEFAULT 'employee'
                 CHECK (role IN ('admin','group_director','company_director','manager','employee')),
  company_id     INT REFERENCES companies(id) ON DELETE SET NULL,
  department_id  INT REFERENCES departments(id) ON DELETE SET NULL,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_users_dept ON users(department_id);
CREATE INDEX idx_users_company ON users(company_id);

-- Đầu việc (giao việc / tự tạo)
CREATE TABLE tasks (
  id             SERIAL PRIMARY KEY,
  title          VARCHAR(500) NOT NULL,
  description    TEXT,
  company_id     INT REFERENCES companies(id),
  department_id  INT REFERENCES departments(id),
  assigner_id    INT NOT NULL REFERENCES users(id),
  assignee_id    INT NOT NULL REFERENCES users(id),
  priority       VARCHAR(10) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  start_date     DATE,
  due_date       DATE,
  progress       INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  -- todo: chưa làm | in_progress: đang làm | review: chờ nghiệm thu | done: hoàn thành | cancelled: huỷ
  status         VARCHAR(20) NOT NULL DEFAULT 'todo'
                 CHECK (status IN ('todo','in_progress','review','done','cancelled')),
  completed_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX idx_tasks_dept ON tasks(department_id);
CREATE INDEX idx_tasks_due ON tasks(due_date);

-- Nhật ký cập nhật tiến độ đầu việc
CREATE TABLE task_updates (
  id          SERIAL PRIMARY KEY,
  task_id     INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id),
  progress    INT,
  status      VARCHAR(20),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_updates_task ON task_updates(task_id);

-- Báo cáo cá nhân (ngày / tuần / tháng)
CREATE TABLE reports (
  id              SERIAL PRIMARY KEY,
  user_id         INT NOT NULL REFERENCES users(id),
  company_id      INT REFERENCES companies(id),
  department_id   INT REFERENCES departments(id),
  type            VARCHAR(10) NOT NULL CHECK (type IN ('daily','weekly','monthly')),
  period_start    DATE NOT NULL,
  period_end      DATE NOT NULL,
  summary         TEXT,           -- Tóm tắt kết quả
  issues          TEXT,           -- Khó khăn, vướng mắc
  proposals       TEXT,           -- Đề xuất, kiến nghị
  next_plan       TEXT,           -- Kế hoạch kỳ tới
  self_score      INT CHECK (self_score BETWEEN 1 AND 5),
  -- draft: nháp | submitted: đã nộp, chờ duyệt | approved: đã duyệt | rejected: trả lại
  status          VARCHAR(12) NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft','submitted','approved','rejected')),
  submitted_at    TIMESTAMPTZ,
  is_late         BOOLEAN NOT NULL DEFAULT FALSE,
  reviewer_id     INT REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  review_comment  TEXT,
  rating          INT CHECK (rating BETWEEN 1 AND 5),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, type, period_start)
);
CREATE INDEX idx_reports_dept_period ON reports(department_id, type, period_start);
CREATE INDEX idx_reports_status ON reports(status);

-- Chi tiết công việc trong báo cáo
CREATE TABLE report_items (
  id          SERIAL PRIMARY KEY,
  report_id   INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  task_id     INT REFERENCES tasks(id) ON DELETE SET NULL,
  content     TEXT NOT NULL,       -- Nội dung công việc
  result      TEXT,                -- Kết quả
  progress    INT CHECK (progress BETWEEN 0 AND 100),
  hours       NUMERIC(5,2),
  sort_order  INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_report_items_report ON report_items(report_id);

-- Trao đổi / bình luận trên báo cáo
CREATE TABLE report_comments (
  id          SERIAL PRIMARY KEY,
  report_id   INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id),
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Báo cáo tổng hợp phòng ban (Trưởng phòng gửi Ban Giám đốc)
CREATE TABLE department_reports (
  id               SERIAL PRIMARY KEY,
  department_id    INT NOT NULL REFERENCES departments(id),
  company_id       INT NOT NULL REFERENCES companies(id),
  type             VARCHAR(10) NOT NULL CHECK (type IN ('daily','weekly','monthly')),
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  summary          TEXT,
  achievements     TEXT,
  issues           TEXT,
  proposals        TEXT,
  next_plan        TEXT,
  stats            JSONB,          -- Số liệu tổng hợp tự động tại thời điểm nộp
  -- draft | submitted | acknowledged (Ban GĐ đã xem & chỉ đạo)
  status           VARCHAR(15) NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','submitted','acknowledged')),
  created_by       INT NOT NULL REFERENCES users(id),
  submitted_at     TIMESTAMPTZ,
  acknowledged_by  INT REFERENCES users(id),
  acknowledged_at  TIMESTAMPTZ,
  director_comment TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (department_id, type, period_start)
);

-- Thông báo trong ứng dụng
CREATE TABLE notifications (
  id          SERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(500) NOT NULL,
  link        VARCHAR(500),
  is_read     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, is_read);

-- Cấu hình hệ thống
CREATE TABLE settings (
  key    VARCHAR(100) PRIMARY KEY,
  value  TEXT
);
INSERT INTO settings(key, value) VALUES
  ('daily_deadline', '18:00'),     -- Hạn nộp báo cáo ngày (giờ trong ngày)
  ('weekly_deadline_day', '6'),    -- Hạn nộp báo cáo tuần: thứ 7 (1=T2..7=CN)
  ('monthly_deadline_day', '3');   -- Hạn nộp báo cáo tháng: ngày 3 tháng sau
