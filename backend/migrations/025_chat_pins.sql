-- Ghim ứng dụng / mục menu theo tài khoản
ALTER TABLE users ADD COLUMN IF NOT EXISTS ui_pins JSONB NOT NULL DEFAULT '[]';

-- Chat nội bộ (kiểu Messenger)
CREATE TABLE IF NOT EXISTS chat_conversations (
  id              SERIAL PRIMARY KEY,
  is_group        BOOLEAN NOT NULL DEFAULT FALSE,
  title           VARCHAR(150),
  direct_key      VARCHAR(40) UNIQUE,            -- 'a:b' cho chat 1-1 (a<b) để không tạo trùng
  created_by      INT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS chat_members (
  conversation_id INT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_admin        BOOLEAN NOT NULL DEFAULT FALSE,
  last_read_id    BIGINT NOT NULL DEFAULT 0,
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);
CREATE TABLE IF NOT EXISTS chat_messages (
  id              BIGSERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender_id       INT REFERENCES users(id) ON DELETE SET NULL,
  kind            VARCHAR(10) NOT NULL DEFAULT 'text' CHECK (kind IN ('text','image','video','file','system')),
  body            TEXT,
  file_name       VARCHAR(255),
  mime            VARCHAR(100),
  size            BIGINT,
  stored          VARCHAR(80),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages(conversation_id, id DESC);
