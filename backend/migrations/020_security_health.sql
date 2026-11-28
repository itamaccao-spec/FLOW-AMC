-- 020: Nhật ký lỗi máy chủ + lịch sử kiểm tra bảo mật / sức khoẻ hệ thống
CREATE TABLE error_log (
  id         SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  method     VARCHAR(10),
  path       VARCHAR(500),
  status     INT,
  message    TEXT,
  stack      TEXT,
  user_id    INT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_error_log_time ON error_log(created_at DESC);
CREATE TABLE security_scans (
  id         SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  score      INT,
  grade      VARCHAR(2),
  counts     JSONB NOT NULL DEFAULT '{}',
  result     JSONB NOT NULL DEFAULT '{}'
);
