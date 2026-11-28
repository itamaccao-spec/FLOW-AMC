-- Bảng màu cho dashboard tài chính
ALTER TABLE fin_dashboards ADD COLUMN IF NOT EXISTS theme VARCHAR(20) NOT NULL DEFAULT 'amaccao';
