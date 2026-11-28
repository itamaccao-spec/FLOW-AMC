-- Cài đặt giao diện theo từng tài khoản
ALTER TABLE users ADD COLUMN IF NOT EXISTS ui_theme jsonb;
