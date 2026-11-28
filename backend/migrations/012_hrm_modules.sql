-- =====================================================================
-- 012: Các phân hệ HRM kiểu Base (dùng chung 1 cấu trúc "bản ghi nhân sự")
--   Phát triển sự nghiệp, bàn giao nghiệp vụ, giấy tờ, đề xuất, bảo hiểm, thuế,
--   phúc lợi, vi phạm, tài sản, giải thưởng, chứng chỉ, cột mốc, ghi nhận,
--   học vấn, lịch sử làm việc, gia đình, đánh giá, thông báo
-- =====================================================================
CREATE TABLE hr_catalogs (
  id          SERIAL PRIMARY KEY,
  kind        VARCHAR(40) NOT NULL,          -- office | area | position | doc_type | ...
  code        VARCHAR(60),
  name        VARCHAR(255) NOT NULL,
  parent_id   INT REFERENCES hr_catalogs(id) ON DELETE SET NULL,
  data        JSONB NOT NULL DEFAULT '{}',
  sort_order  INT NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_hr_catalogs_kind ON hr_catalogs(kind, sort_order);
CREATE UNIQUE INDEX uq_hr_catalogs_code ON hr_catalogs(kind, code) WHERE code IS NOT NULL;

CREATE TABLE hr_records (
  id          SERIAL PRIMARY KEY,
  module      VARCHAR(40) NOT NULL,
  user_id     INT REFERENCES users(id) ON DELETE CASCADE,
  catalog_id  INT REFERENCES hr_catalogs(id) ON DELETE SET NULL,
  title       VARCHAR(500),
  record_date DATE,
  date_from   DATE,
  date_to     DATE,
  status      VARCHAR(30),
  amount      NUMERIC(15,0),
  data        JSONB NOT NULL DEFAULT '{}',
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  approved_by INT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_hr_records_mod ON hr_records(module, user_id);
CREATE INDEX idx_hr_records_dates ON hr_records(module, date_to);

CREATE TABLE hr_record_files (
  id          SERIAL PRIMARY KEY,
  record_id   INT NOT NULL REFERENCES hr_records(id) ON DELETE CASCADE,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(120),
  size        INT,
  data        BYTEA NOT NULL,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Thông tin bổ sung trong hồ sơ như Base
ALTER TABLE employee_profiles
  ADD COLUMN nationality       VARCHAR(60) DEFAULT 'Việt Nam',
  ADD COLUMN ethnicity         VARCHAR(60),
  ADD COLUMN other_phone       VARCHAR(30),
  ADD COLUMN nickname          VARCHAR(120),
  ADD COLUMN bank_holder       VARCHAR(255),
  ADD COLUMN bank_branch       VARCHAR(255),
  ADD COLUMN insurance_place   VARCHAR(255),   -- nơi đăng ký BHXH
  ADD COLUMN salary_zone       VARCHAR(20),    -- vùng lương tối thiểu I–IV
  ADD COLUMN dependents        INT NOT NULL DEFAULT 0,  -- số người phụ thuộc (giảm trừ gia cảnh)
  ADD COLUMN employee_type     VARCHAR(120),   -- phân loại nhân sự
  ADD COLUMN timesheet_code    VARCHAR(60);    -- mã chấm công

-- Danh mục mặc định
INSERT INTO hr_catalogs(kind, code, name, data, sort_order) VALUES
  ('termination_reason', 'TV', 'Tự nguyện nghỉ việc', '{}', 1),
  ('termination_reason', 'HĐ', 'Hết hạn hợp đồng', '{}', 2),
  ('termination_reason', 'KL', 'Kỷ luật sa thải', '{}', 3),
  ('termination_reason', 'NH', 'Nghỉ hưu', '{}', 4),
  ('termination_reason', 'KH', 'Lý do khác', '{}', 9),
  ('doc_type', 'CCCD', 'Căn cước công dân', '{}', 1),
  ('doc_type', 'SYLL', 'Sơ yếu lý lịch', '{}', 2),
  ('doc_type', 'BC', 'Bằng cấp', '{}', 3),
  ('doc_type', 'GKSK', 'Giấy khám sức khoẻ', '{}', 4),
  ('doc_type', 'HK', 'Sổ hộ khẩu / xác nhận cư trú', '{}', 5),
  ('doc_type', 'GKS', 'Giấy khai sinh', '{}', 6),
  ('insurance_policy', 'BHXH', 'BHXH – BHYT – BHTN bắt buộc', '{"employee_rate":10.5,"company_rate":21.5,"based_on":"Lương đóng BH"}', 1),
  ('tax_policy', 'LT', 'Biểu thuế luỹ tiến (HĐ ≥ 3 tháng)', '{"method":"progressive"}', 1),
  ('tax_policy', 'TP10', 'Khấu trừ 10% (HĐ < 3 tháng, ≥ 2 triệu)', '{"method":"flat","rate":10}', 2),
  ('employee_type', 'TTG', 'Toàn thời gian', '{}', 1),
  ('employee_type', 'BTG', 'Bán thời gian', '{}', 2),
  ('employee_type', 'TV', 'Thử việc', '{}', 3),
  ('employee_type', 'CTV', 'Cộng tác viên', '{}', 4),
  ('benefit_type', 'SN', 'Quà sinh nhật', '{}', 1),
  ('benefit_type', 'HIEU', 'Hiếu', '{}', 2),
  ('benefit_type', 'HY', 'Hỷ', '{}', 3),
  ('benefit_type', 'OD', 'Ốm đau, thai sản', '{}', 4),
  ('benefit_type', 'DL', 'Du lịch, nghỉ mát', '{}', 5),
  ('benefit_type', 'KSK', 'Khám sức khoẻ định kỳ', '{}', 6),
  ('milestone', '1N', 'Tròn 1 năm làm việc', '{}', 1),
  ('milestone', '5N', 'Tròn 5 năm làm việc', '{}', 2),
  ('milestone', 'CT', 'Lên chính thức', '{}', 3),
  ('appreciation_type', 'TK', 'Cảm ơn', '{"points":1}', 1),
  ('appreciation_type', 'XS', 'Làm việc xuất sắc', '{"points":3}', 2),
  ('appreciation_type', 'HT', 'Hỗ trợ đồng nghiệp', '{"points":2}', 3),
  ('award', 'NVXS', 'Nhân viên xuất sắc', '{"points":10}', 1),
  ('award', 'STKT', 'Sáng kiến kỹ thuật', '{"points":8}', 2),
  ('workrule', 'DM', 'Đi muộn, về sớm', '{"level":"Nhẹ"}', 1),
  ('workrule', 'ATLĐ', 'Vi phạm an toàn lao động', '{"level":"Nặng"}', 2),
  ('workrule', 'BM', 'Vi phạm bảo mật thông tin', '{"level":"Nặng"}', 3),
  ('asset_group', 'MT', 'Máy tính, thiết bị CNTT', '{}', 1),
  ('asset_group', 'DT', 'Điện thoại, SIM', '{}', 2),
  ('asset_group', 'BHLĐ', 'Bảo hộ lao động', '{}', 3),
  ('asset_group', 'TL', 'Tài liệu, bí mật kinh doanh', '{"ip":true}', 4),
  ('recruit_policy', 'CT', 'Tuyển chính thức', '{}', 1),
  ('recruit_policy', 'TV', 'Tuyển thử việc', '{}', 2),
  ('board', 'CHUNG', 'Thông báo chung', '{}', 1),
  ('company_doc', 'NQLĐ', 'Nội quy lao động', '{}', 1),
  ('company_doc', 'QCL', 'Quy chế lương thưởng', '{}', 2)
ON CONFLICT DO NOTHING;

INSERT INTO settings(key, value) VALUES
  ('pit_personal_deduction', '15500000'),   -- giảm trừ bản thân / tháng
  ('pit_dependent_deduction', '6200000')    -- giảm trừ mỗi người phụ thuộc / tháng
ON CONFLICT DO NOTHING;
