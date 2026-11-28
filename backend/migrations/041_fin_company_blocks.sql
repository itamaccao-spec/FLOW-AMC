-- Khối công ty (Môi trường, Xây dựng, Cơ điện…) để hợp nhất theo khối; dashboard chọn nhóm công ty hiển thị
ALTER TABLE companies ADD COLUMN IF NOT EXISTS block VARCHAR(80);
ALTER TABLE fin_dashboards ADD COLUMN IF NOT EXISTS company_ids INT[] NOT NULL DEFAULT '{}';
