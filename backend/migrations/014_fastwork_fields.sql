-- 014: Bổ sung trường hồ sơ nhân sự giống Fastwork HRM để đồng bộ nhân sự
ALTER TABLE employee_profiles
  ADD COLUMN profile_kind          VARCHAR(40),   -- Loại hồ sơ: Chính thức / Đang thử việc / Học việc / Nghỉ việc / Hết hạn hợp đồng / Nghỉ thai sản / Nhân viên ngoài
  ADD COLUMN hometown              VARCHAR(255),  -- Quê quán
  ADD COLUMN religion              VARCHAR(60),   -- Tôn giáo
  ADD COLUMN id_expiry_date        DATE,          -- Ngày hết hạn CMND/CCCD
  ADD COLUMN work_phone            VARCHAR(30),   -- Điện thoại công việc
  ADD COLUMN probation_start       DATE,          -- Ngày bắt đầu thử việc
  ADD COLUMN probation_period      VARCHAR(60),   -- Thời gian thử việc
  ADD COLUMN apprentice_start      DATE,          -- Ngày bắt đầu học việc
  ADD COLUMN apprentice_period     VARCHAR(60),   -- Thời gian học việc
  ADD COLUMN apprentice_end        DATE,          -- Ngày kết thúc học việc
  ADD COLUMN branch                VARCHAR(255),  -- Chi nhánh / Bộ phận
  ADD COLUMN unit_tree             VARCHAR(500),  -- Cây đơn vị
  ADD COLUMN pay_via_bank          BOOLEAN,       -- Trả lương qua ngân hàng
  ADD COLUMN bank_salary           NUMERIC(15,0), -- Lương trả qua ngân hàng
  ADD COLUMN annual_leave_days     NUMERIC(5,1),  -- Số ngày phép năm
  ADD COLUMN concurrent_positions  TEXT,          -- Kiêm nhiệm vị trí
  ADD COLUMN synology_account      VARCHAR(120),  -- Tài khoản Synology
  ADD COLUMN training_certificates TEXT,          -- Chứng chỉ bồi dưỡng
  ADD COLUMN political_theory      VARCHAR(120),  -- Lý luận chính trị
  ADD COLUMN has_extra_info        VARCHAR(30),   -- Có bổ sung thông tin
  ADD COLUMN documents_note        TEXT,          -- Hồ sơ (giấy tờ đã nộp)
  ADD COLUMN source_department     VARCHAR(255),  -- Tên phòng ban gốc bên Fastwork
  ADD COLUMN source_created_at     VARCHAR(30),
  ADD COLUMN source_updated_at     VARCHAR(30),
  ADD COLUMN synced_from           VARCHAR(30),   -- 'fastwork' nếu nhập từ Fastwork
  ADD COLUMN synced_at             TIMESTAMPTZ;
