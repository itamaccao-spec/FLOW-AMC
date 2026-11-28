-- Email nhận hóa đơn: ngoài Gmail cho phép mail công ty qua IMAP (HostVN, SmarterMail, cPanel…)
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'gmail'; -- gmail | imap
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS imap_host VARCHAR(255);
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS imap_port INT;
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS imap_secure BOOLEAN NOT NULL DEFAULT TRUE;   -- 993 SSL; false = 143 STARTTLS
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS imap_folders TEXT;                           -- thư mục quét, cách nhau dấu phẩy (mặc định INBOX)
ALTER TABLE user_mail_accounts ADD COLUMN IF NOT EXISTS tls_insecure BOOLEAN NOT NULL DEFAULT FALSE; -- chấp nhận chứng chỉ không khớp tên máy chủ
