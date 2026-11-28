-- Bảng tin nội bộ AMACCAO (kiểu mạng xã hội): thông báo, quyết định, tin tức + ảnh/video/tệp
INSERT INTO apps(code, name, description, icon, default_all, sort_order)
VALUES ('feed', 'Bảng tin nội bộ', 'Đăng thông báo, quyết định, tin tức truyền thông (ảnh, video, tệp)', 'news', TRUE, 0)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS feed_posts (
  id          SERIAL PRIMARY KEY,
  author_id   INT NOT NULL REFERENCES users(id),
  kind        VARCHAR(20) NOT NULL DEFAULT 'news' CHECK (kind IN ('news','announcement','decision','event','celebrate')),
  title       VARCHAR(300),
  body        TEXT NOT NULL DEFAULT '',
  audience    JSONB NOT NULL DEFAULT '{"all": true}',   -- {all, company_ids[], department_ids[]}
  pinned      BOOLEAN NOT NULL DEFAULT FALSE,
  require_ack BOOLEAN NOT NULL DEFAULT FALSE,           -- yêu cầu xác nhận đã đọc
  allow_comments BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_feed_posts_time ON feed_posts(pinned DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS feed_media (
  id          SERIAL PRIMARY KEY,
  post_id     INT REFERENCES feed_posts(id) ON DELETE CASCADE,
  uploader_id INT NOT NULL REFERENCES users(id),
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('image','video','file')),
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(100) NOT NULL,
  size        BIGINT NOT NULL,
  stored      VARCHAR(80) NOT NULL,       -- tên file trên đĩa (thư mục uploads/feed)
  sort        INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feed_media_post ON feed_media(post_id);

CREATE TABLE IF NOT EXISTS feed_reactions (
  post_id INT NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type    VARCHAR(10) NOT NULL CHECK (type IN ('like','love','haha','wow','sad','clap')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS feed_comments (
  id         SERIAL PRIMARY KEY,
  post_id    INT NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feed_comments_post ON feed_comments(post_id, id);

CREATE TABLE IF NOT EXISTS feed_reads (
  post_id  INT NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
  user_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acked_at TIMESTAMPTZ,
  PRIMARY KEY (post_id, user_id)
);

-- icon ứng dụng dùng bộ icon mới (tên lucide)
UPDATE apps SET icon = CASE code WHEN 'report' THEN 'report-pen' WHEN 'work' THEN 'tasks' WHEN 'payables' THEN 'money'
  WHEN 'office' THEN 'mail' WHEN 'hrm' THEN 'users' WHEN 'feed' THEN 'news' ELSE icon END;
