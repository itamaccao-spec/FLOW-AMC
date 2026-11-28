-- Work+: hộp tin WhatsApp (tin giao việc / nhắc đến tôi) để chuyển thành công việc
CREATE TABLE IF NOT EXISTS wa_messages (
  id          SERIAL PRIMARY KEY,
  owner_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- hộp tin của ai
  source      VARCHAR(10) NOT NULL CHECK (source IN ('import','cloud')),
  dedup       VARCHAR(64) NOT NULL,
  chat_name   VARCHAR(200),
  sender_name VARCHAR(200),
  sender_phone VARCHAR(30),
  body        TEXT NOT NULL,
  sent_at     TIMESTAMPTZ,
  reason      VARCHAR(20) NOT NULL DEFAULT 'mention' CHECK (reason IN ('mention','assign','direct')),
  status      VARCHAR(10) NOT NULL DEFAULT 'new' CHECK (status IN ('new','task','ignored')),
  task_id     INT REFERENCES tasks(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, dedup)
);
CREATE INDEX IF NOT EXISTS idx_wa_messages_owner ON wa_messages(owner_id, status, sent_at DESC);
