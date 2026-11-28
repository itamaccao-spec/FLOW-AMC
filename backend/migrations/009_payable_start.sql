-- Chỉ tính công nợ từ ngày bắt đầu dùng phần mềm (hoá đơn trước ngày này bị bỏ qua khi nhập / đồng bộ Gmail)
INSERT INTO settings(key, value) VALUES ('payable_start_date', '2026-11-15') ON CONFLICT DO NOTHING;
ALTER TABLE payables DROP CONSTRAINT IF EXISTS payables_source_check;
ALTER TABLE payables ADD CONSTRAINT payables_source_check CHECK (source IN ('manual','xml','gmail','pdf','gmail_pdf'));
