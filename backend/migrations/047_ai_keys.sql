-- Nhiều khóa API AI (Gemini, OpenAI, Claude, DeepSeek, tùy chỉnh) – dùng theo thứ tự ưu tiên, hết lượt / lỗi thì chuyển khóa kế tiếp
CREATE TABLE IF NOT EXISTS ai_keys (
  id          SERIAL PRIMARY KEY,
  provider    VARCHAR(20) NOT NULL,          -- gemini | openai | anthropic | deepseek | custom
  name        VARCHAR(80) NOT NULL,
  api_key     TEXT NOT NULL,                 -- không bao giờ trả về trình duyệt
  base_url    VARCHAR(300),
  model       VARCHAR(100),
  vision      BOOLEAN NOT NULL DEFAULT TRUE, -- đọc được ảnh
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  priority    INT NOT NULL DEFAULT 100,
  limit_day   INT,                           -- hạn mức tự đặt / ngày (app tự dừng khi đạt)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Trạng thái theo khóa + model: hạn mức Google báo, tạm khóa khi hết lượt
CREATE TABLE IF NOT EXISTS ai_key_state (
  key_id       INT NOT NULL REFERENCES ai_keys(id) ON DELETE CASCADE,
  model        VARCHAR(100) NOT NULL,
  limit_day    INT,
  limit_min    INT,
  limit_manual INT,
  block_until  TIMESTAMPTZ,
  PRIMARY KEY (key_id, model)
);
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS key_id INT REFERENCES ai_keys(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ai_usage_key ON ai_usage(key_id, at);

-- Chuyển khóa Gemini cũ (bảng settings) sang ai_keys
INSERT INTO ai_keys(provider, name, api_key, model, priority)
SELECT 'gemini', 'Gemini', s.value, NULLIF((SELECT value FROM settings WHERE key = 'gemini_model'), ''), 1
FROM settings s WHERE s.key = 'secret_gemini_api_key' AND s.value <> ''
  AND NOT EXISTS (SELECT 1 FROM ai_keys);
INSERT INTO ai_key_state(key_id, model, limit_day, limit_min, limit_manual, block_until)
SELECT k.id, m.model,
  (SELECT value::int FROM settings WHERE key = 'gemini_limit_day:' || m.model),
  (SELECT value::int FROM settings WHERE key = 'gemini_limit_min:' || m.model),
  (SELECT value::int FROM settings WHERE key = 'gemini_limit_day_manual:' || m.model),
  (SELECT value::timestamptz FROM settings WHERE key = 'gemini_block_until:' || m.model)
FROM (SELECT DISTINCT split_part(key, ':', 2) AS model FROM settings WHERE key LIKE 'gemini\_limit%:%' OR key LIKE 'gemini\_block\_until:%') m
CROSS JOIN (SELECT id FROM ai_keys WHERE provider = 'gemini' ORDER BY id LIMIT 1) k
ON CONFLICT DO NOTHING;
UPDATE ai_usage SET key_id = (SELECT id FROM ai_keys WHERE provider = 'gemini' ORDER BY id LIMIT 1) WHERE key_id IS NULL AND provider = 'gemini';
DELETE FROM settings WHERE key IN ('secret_gemini_api_key', 'gemini_model') OR key LIKE 'gemini\_limit%' OR key LIKE 'gemini\_block\_until:%';
