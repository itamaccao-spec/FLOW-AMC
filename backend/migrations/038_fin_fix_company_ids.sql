-- Sửa cho máy đã chạy bản 035 đầu tiên (chưa có cột đơn vị phải nộp)
ALTER TABLE fin_templates ADD COLUMN IF NOT EXISTS company_ids INT[] NOT NULL DEFAULT '{}';
