-- Người dùng gõ tay / chọn trực tiếp trên hóa đơn AI (ưu tiên hơn người dùng của tài khoản khi chia chi phí)
ALTER TABLE ai_invoices ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ai_invoices ADD COLUMN IF NOT EXISTS user_name VARCHAR(160);
