-- Cho phép nguồn 'chrome' (Claude in Chrome đọc WhatsApp Web của chính người dùng rồi đẩy vào hộp tin)
ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS wa_messages_source_check;
ALTER TABLE wa_messages ADD CONSTRAINT wa_messages_source_check CHECK (source IN ('import','cloud','chrome'));
