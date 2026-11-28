-- Chia hộp tin WhatsApp: 'me' = nhắc đến tôi / nhắn cho tôi; 'group' = thông báo từ các nhóm
ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS category VARCHAR(10) NOT NULL DEFAULT 'me';
ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS wa_messages_category_check;
ALTER TABLE wa_messages ADD CONSTRAINT wa_messages_category_check CHECK (category IN ('me','group'));
ALTER TABLE wa_messages DROP CONSTRAINT IF EXISTS wa_messages_reason_check;
ALTER TABLE wa_messages ADD CONSTRAINT wa_messages_reason_check CHECK (reason IN ('mention','assign','direct','notice'));
CREATE INDEX IF NOT EXISTS idx_wa_messages_cat ON wa_messages(owner_id, category, status);
