-- 050: Office – đề nghị ban hành Thông báo / Quyết định lên Bảng tin, lãnh đạo duyệt rồi mới đăng
ALTER TABLE office_docs
  ADD COLUMN IF NOT EXISTS publish_status       VARCHAR(12) CHECK (publish_status IN ('requested','published','rejected')),
  ADD COLUMN IF NOT EXISTS publish_opts         JSONB,          -- {audience:{all,company_ids,department_ids}, pinned, require_ack}
  ADD COLUMN IF NOT EXISTS publish_note         TEXT,           -- ghi chú người đề nghị / lý do trả lại
  ADD COLUMN IF NOT EXISTS publish_requested_by INT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS publish_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS publish_reviewed_by  INT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS publish_reviewed_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feed_post_id         INT REFERENCES feed_posts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_office_docs_publish ON office_docs(publish_status) WHERE publish_status = 'requested';
