-- Ai đang online (Quản trị → Người dùng): IP, thiết bị, trang đang xem của lần hoạt động cuối
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ip VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ua VARCHAR(300);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_page VARCHAR(200);
