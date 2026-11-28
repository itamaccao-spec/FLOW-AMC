-- =============================================================
-- Work+ bổ sung theo Base Wework + Base Workflow
-- =============================================================
-- ---------- Công việc nâng cao ----------
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS result TEXT;                       -- kết quả công việc
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS estimate_hours NUMERIC(8,2);       -- thời lượng dự kiến (giờ)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS important BOOLEAN NOT NULL DEFAULT FALSE; -- ma trận Eisenhower: quan trọng
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS custom JSONB NOT NULL DEFAULT '{}';  -- trường tùy chỉnh của dự án
ALTER TABLE task_attachments ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'file'; -- file | result
CREATE TABLE IF NOT EXISTS task_deps (
  task_id    INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on INT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on),
  CHECK (task_id <> depends_on)
);
CREATE INDEX IF NOT EXISTS idx_task_deps_on ON task_deps(depends_on);

-- ---------- Mục tiêu (Plan) ----------
CREATE TABLE IF NOT EXISTS project_goals (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       VARCHAR(500) NOT NULL,
  description TEXT,
  owner_id    INT REFERENCES users(id) ON DELETE SET NULL,
  start_date  DATE,
  due_date    DATE,
  status      VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  sort_order  INT NOT NULL DEFAULT 0,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS goal_id INT REFERENCES project_goals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_goal ON tasks(goal_id);

-- ---------- Cài đặt dự án ----------
ALTER TABLE projects ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS color VARCHAR(10);

-- ---------- Quy trình (Base Workflow) ----------
CREATE TABLE IF NOT EXISTS wf_processes (
  id           SERIAL PRIMARY KEY,
  name         VARCHAR(255) NOT NULL,
  description  TEXT,
  group_name   VARCHAR(120),                    -- nhóm hiển thị: Sản xuất, Tài chính…
  company_id   INT REFERENCES companies(id) ON DELETE SET NULL,
  fields       JSONB NOT NULL DEFAULT '[]',     -- biểu mẫu khi tạo nhiệm vụ
  manager_ids  INT[] NOT NULL DEFAULT '{}',     -- quản trị quy trình
  member_ids   INT[] NOT NULL DEFAULT '{}',     -- được tạo nhiệm vụ (rỗng = mọi người)
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_by   INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS wf_stages (
  id             SERIAL PRIMARY KEY,
  process_id     INT NOT NULL REFERENCES wf_processes(id) ON DELETE CASCADE,
  name           VARCHAR(255) NOT NULL,
  sort_order     INT NOT NULL DEFAULT 0,
  assignee_ids   INT[] NOT NULL DEFAULT '{}',   -- người phụ trách bước
  assign_mode    VARCHAR(12) NOT NULL DEFAULT 'pick' CHECK (assign_mode IN ('pick','first','creator')),
  duration_hours INT,                           -- thời hạn của bước
  fields         JSONB NOT NULL DEFAULT '[]',   -- trường cần nhập ở bước này
  require_note   BOOLEAN NOT NULL DEFAULT FALSE,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS wf_jobs (
  id            SERIAL PRIMARY KEY,
  process_id    INT NOT NULL REFERENCES wf_processes(id) ON DELETE CASCADE,
  code          VARCHAR(40),
  title         VARCHAR(500) NOT NULL,
  data          JSONB NOT NULL DEFAULT '{}',
  stage_id      INT REFERENCES wf_stages(id) ON DELETE SET NULL,
  status        VARCHAR(12) NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed','cancelled')),
  assignee_id   INT REFERENCES users(id) ON DELETE SET NULL,
  follower_ids  INT[] NOT NULL DEFAULT '{}',
  stage_due_at  TIMESTAMPTZ,
  due_date      DATE,
  created_by    INT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_wf_jobs_proc ON wf_jobs(process_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_jobs_assignee ON wf_jobs(assignee_id) WHERE status = 'running';
CREATE TABLE IF NOT EXISTS wf_events (
  id          BIGSERIAL PRIMARY KEY,
  job_id      INT NOT NULL REFERENCES wf_jobs(id) ON DELETE CASCADE,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(16) NOT NULL,             -- create | next | back | move | done | fail | cancel | reopen | assign | comment | update
  from_stage  INT, to_stage INT,
  note        TEXT,
  data        JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wf_events_job ON wf_events(job_id, id);
