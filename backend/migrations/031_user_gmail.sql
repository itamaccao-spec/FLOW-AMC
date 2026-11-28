-- Mỗi người dùng tự kết nối Gmail (Mật khẩu ứng dụng, mã hóa AES-256-GCM) để đồng bộ hóa đơn
CREATE TABLE IF NOT EXISTS user_mail_accounts (
  user_id      INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email        VARCHAR(255) NOT NULL,
  secret_enc   TEXT NOT NULL,
  verified_at  TIMESTAMPTZ,
  last_sync_at TIMESTAMPTZ,
  last_error   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE gmail_sync_log ADD COLUMN IF NOT EXISTS mailbox VARCHAR(255);
ALTER TABLE gmail_sync_log ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL;
