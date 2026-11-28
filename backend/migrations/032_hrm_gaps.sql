-- Bổ sung so với Base HRM: nhật ký hoạt động nhân sự, loại giấy tờ "Hồ sơ xin việc"
CREATE TABLE IF NOT EXISTS hrm_activity (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  method      VARCHAR(10) NOT NULL,
  path        VARCHAR(500) NOT NULL,
  area        VARCHAR(80),
  target_user INT REFERENCES users(id) ON DELETE SET NULL,
  summary     VARCHAR(500),
  ip          VARCHAR(60),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hrm_activity_time ON hrm_activity(created_at DESC);
INSERT INTO hr_catalogs(kind, code, name, data, sort_order)
SELECT 'doc_type', 'HSXV', 'Hồ sơ xin việc (CV, đơn xin việc)', '{"required": 0}', 0
WHERE NOT EXISTS (SELECT 1 FROM hr_catalogs WHERE kind = 'doc_type' AND (code = 'HSXV' OR name ILIKE 'Hồ sơ xin việc%'));
