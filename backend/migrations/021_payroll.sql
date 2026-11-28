-- 021: Chấm công tổng hợp (nhập file theo tên) + Bảng lương
CREATE TABLE attendance_summary (          -- công tổng hợp tháng (khi file chỉ có tổng công, không có từng ngày)
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month       CHAR(7) NOT NULL,
  work_days   NUMERIC(5,2) NOT NULL DEFAULT 0,  -- công thực tế
  paid_leave  NUMERIC(5,2) NOT NULL DEFAULT 0,  -- nghỉ phép / lễ có lương
  unpaid      NUMERIC(5,2) NOT NULL DEFAULT 0,
  ot_hours    NUMERIC(6,2) NOT NULL DEFAULT 0,  -- giờ làm thêm
  note        VARCHAR(500),
  source_name VARCHAR(255),                     -- tên trong file
  updated_by  INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, month)
);
CREATE TABLE payroll_periods (
  id            SERIAL PRIMARY KEY,
  month         CHAR(7) NOT NULL,
  company_id    INT REFERENCES companies(id) ON DELETE CASCADE,
  title         VARCHAR(255),
  status        VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','locked')),
  standard_days NUMERIC(5,2),
  config        JSONB NOT NULL DEFAULT '{}',     -- tỷ lệ bảo hiểm, biểu thuế… tại thời điểm tính
  created_by    INT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by     INT REFERENCES users(id) ON DELETE SET NULL,
  locked_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_payroll_period ON payroll_periods(month, COALESCE(company_id, 0));
CREATE TABLE payroll_items (
  id         SERIAL PRIMARY KEY,
  period_id  INT NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calc       JSONB NOT NULL DEFAULT '{}',   -- kết quả tính
  manual     JSONB NOT NULL DEFAULT '{}',   -- thưởng, khấu trừ, tạm ứng, giờ làm thêm… nhập tay
  UNIQUE (period_id, user_id)
);
INSERT INTO settings(key, value) VALUES ('payroll_config', '{"emp_bhxh":8,"emp_bhyt":1.5,"emp_bhtn":1,"emp_union":0,"com_bhxh":17.5,"com_bhyt":3,"com_bhtn":1,"com_union":2,"insurance_cap":46800000,"ot_rate":150,"pit_brackets":[[10000000,5],[30000000,10],[60000000,20],[100000000,30],[null,35]],"short_contract_pit":10}')
ON CONFLICT (key) DO NOTHING;
