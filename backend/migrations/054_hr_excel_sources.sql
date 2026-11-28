-- File Excel tổng hợp nhân sự dùng để trộn thư tạo hợp đồng hàng loạt (giữ lịch sử, dùng bản mới nhất)
CREATE TABLE IF NOT EXISTS hr_excel_sources (
  id          SERIAL PRIMARY KEY,
  file_name   VARCHAR(255) NOT NULL,
  data        BYTEA NOT NULL,
  sheet_name  VARCHAR(120),
  row_count   INT,
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
