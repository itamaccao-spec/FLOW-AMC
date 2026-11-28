-- Số liệu lũy kế từ đầu năm (YTD) hay số trong kỳ: tự quy đổi qua lại
ALTER TABLE fin_templates ADD COLUMN IF NOT EXISTS accumulate VARCHAR(6) NOT NULL DEFAULT 'none';   -- none | flow (chỉ tiêu phát sinh: doanh thu, chi phí, lợi nhuận…)
ALTER TABLE fin_templates ADD COLUMN IF NOT EXISTS default_basis VARCHAR(6) NOT NULL DEFAULT 'period'; -- ytd | period: cách nộp thường gặp của mẫu
ALTER TABLE fin_submissions ADD COLUMN IF NOT EXISTS basis VARCHAR(6) NOT NULL DEFAULT 'period';   -- ytd | period: số trong file là lũy kế hay trong kỳ
ALTER TABLE fin_submissions ADD COLUMN IF NOT EXISTS period_start DATE;                            -- "Từ ngày…" đọc được trong file
UPDATE fin_templates SET accumulate = 'flow', default_basis = 'ytd' WHERE code IN ('B02-DN', 'B03-DN', 'KQKD_TH1') AND accumulate = 'none';
UPDATE fin_submissions s SET basis = 'ytd' FROM fin_templates t WHERE t.id = s.template_id AND t.code IN ('B02-DN', 'B03-DN', 'KQKD_TH1') AND s.basis = 'period';
