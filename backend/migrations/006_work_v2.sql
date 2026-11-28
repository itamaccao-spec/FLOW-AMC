-- =============================================================
-- Migration 006: Công việc nâng cao (tham khảo 1Office 1Work)
--   Dự án, giai đoạn, thành viên; người theo dõi, check-list, việc con,
--   thảo luận, đính kèm; mẫu báo cáo tuỳ chỉnh; nhật ký nhắc việc
-- =============================================================

-- ---------- Dự án ----------
CREATE TABLE projects (
  id            SERIAL PRIMARY KEY,
  code          VARCHAR(30),
  name          VARCHAR(255) NOT NULL,
  description   TEXT,
  company_id    INT REFERENCES companies(id),
  department_id INT REFERENCES departments(id),
  manager_id    INT REFERENCES users(id),
  start_date    DATE,
  end_date      DATE,
  -- planning: lên kế hoạch | active: đang thực hiện | on_hold: tạm dừng | done: hoàn thành | cancelled: huỷ
  status        VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('planning','active','on_hold','done','cancelled')),
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE project_members (
  project_id INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       VARCHAR(10) NOT NULL DEFAULT 'member' CHECK (role IN ('manager','member','viewer')),
  PRIMARY KEY (project_id, user_id)
);

-- Giai đoạn / cột mốc
CREATE TABLE project_phases (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        VARCHAR(255) NOT NULL,
  start_date  DATE,
  end_date    DATE,
  sort_order  INT NOT NULL DEFAULT 0
);

-- ---------- Công việc nâng cao ----------
ALTER TABLE tasks
  ADD COLUMN project_id    INT REFERENCES projects(id) ON DELETE SET NULL,
  ADD COLUMN phase_id      INT REFERENCES project_phases(id) ON DELETE SET NULL,
  ADD COLUMN parent_id     INT REFERENCES tasks(id) ON DELETE CASCADE,
  -- Cách tính tiến độ: manual: tự nhập | checklist: theo check-list | subtasks: theo tỷ trọng việc con
  ADD COLUMN progress_mode VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (progress_mode IN ('manual','checklist','subtasks')),
  ADD COLUMN weight        INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100);  -- tỷ trọng khi là việc con
CREATE INDEX idx_tasks_project ON tasks(project_id);
CREATE INDEX idx_tasks_parent ON tasks(parent_id);

CREATE TABLE task_followers (
  task_id INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX idx_task_followers_user ON task_followers(user_id);

CREATE TABLE task_checklist (
  id          SERIAL PRIMARY KEY,
  task_id     INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  content     VARCHAR(500) NOT NULL,
  done        BOOLEAN NOT NULL DEFAULT FALSE,
  done_by     INT REFERENCES users(id),
  done_at     TIMESTAMPTZ,
  sort_order  INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_task_checklist_task ON task_checklist(task_id);

CREATE TABLE task_comments (
  id          SERIAL PRIMARY KEY,
  task_id     INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id),
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_comments_task ON task_comments(task_id);

CREATE TABLE task_attachments (
  id          SERIAL PRIMARY KEY,
  task_id     INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(100),
  size        INT,
  data        BYTEA NOT NULL,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_attachments_task ON task_attachments(task_id);

-- ---------- Mẫu báo cáo tuỳ chỉnh ----------
-- fields: [{ key, label, type: text|textarea|number|integer|date|time|select|multiselect|radio, options: [], required, summary }]
CREATE TABLE report_forms (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(255) NOT NULL,
  description   TEXT,
  company_id    INT REFERENCES companies(id) ON DELETE CASCADE,     -- NULL = toàn tập đoàn
  department_id INT REFERENCES departments(id) ON DELETE CASCADE,   -- NULL = mọi phòng của công ty
  types         TEXT[] NOT NULL DEFAULT ARRAY['daily','weekly','monthly'],
  fields        JSONB NOT NULL DEFAULT '[]',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE reports ADD COLUMN form_id INT REFERENCES report_forms(id) ON DELETE SET NULL,
                    ADD COLUMN custom  JSONB;

-- ---------- Nhắc việc tự động ----------
CREATE TABLE reminder_log (
  key      VARCHAR(200) PRIMARY KEY,   -- vd due:123:2026-11-18 / rep:45:2026-11-18
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO settings(key, value) VALUES
  ('workload_max_tasks', '10'),     -- số việc đang mở tối đa trước khi cảnh báo quá tải
  ('reminders_enabled', '1'),
  ('report_remind_before_min', '60') -- nhắc nộp báo cáo ngày trước hạn bao nhiêu phút
ON CONFLICT DO NOTHING;
