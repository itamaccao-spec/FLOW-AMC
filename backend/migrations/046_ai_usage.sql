-- Nhật ký gọi AI (đếm lượt dùng / ước tính hạn mức miễn phí còn lại)
CREATE TABLE IF NOT EXISTS ai_usage (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider    VARCHAR(20) NOT NULL DEFAULT 'gemini',
  model       VARCHAR(80) NOT NULL,
  purpose     VARCHAR(40),
  status      INT NOT NULL,             -- 200 thành công, 429 hết lượt, khác: lỗi
  in_tokens   INT,
  out_tokens  INT,
  user_id     INT REFERENCES users(id) ON DELETE SET NULL,
  error       VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_at ON ai_usage(at);
