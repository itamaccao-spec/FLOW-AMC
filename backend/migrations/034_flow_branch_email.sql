-- Rẽ nhánh quy trình, tệp đính kèm trong quy trình, email thông báo, nhập quy trình từ Base Workflow
ALTER TABLE wf_stages ADD COLUMN IF NOT EXISTS routes JSONB NOT NULL DEFAULT '[]';
-- routes: [{ label?, to: <id bước> | 'done' | 'fail', field?, op?, value? }]
--   có label, không field  -> nút lựa chọn khi hoàn thành bước (vd Duyệt / Từ chối)
--   có field                -> tự rẽ nhánh khi điều kiện đúng (vd so_tien > 50000000)
CREATE TABLE IF NOT EXISTS wf_files (
  id         SERIAL PRIMARY KEY,
  job_id     INT NOT NULL REFERENCES wf_jobs(id) ON DELETE CASCADE,
  field_key  VARCHAR(60) NOT NULL,
  file_name  VARCHAR(255) NOT NULL,
  mime       VARCHAR(120),
  size       INT,
  data       BYTEA NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wf_files_job ON wf_files(job_id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_notify VARCHAR(10) NOT NULL DEFAULT 'important' CHECK (email_notify IN ('off','important','all'));
-- Quy trình chuyển từ Base Workflow (chỉ cấu trúc: bước + trường; người phụ trách gán lại trong AMACCAO FLOW)
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='1. Theo dõi mua vật tư') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('1. Theo dõi mua vật tư', 'Chuyển từ Base Workflow', 'EUROPIPE', '[{"key": "phong_bo_phan", "label": "Phòng (bộ phận)", "type": "text", "required": true, "options": []}, {"key": "bang_ke_vat_tu", "label": "Bảng kê vật tư (bảng kê)", "type": "textarea", "required": true, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiếp nhận & Tìm kiếm NCC', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lựa chọn NCC', 1, 'pick', '[{"key": "ncc_1", "label": "NCC 1", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiến hành mua', 2, 'pick', '[{"key": "bgd_lua_chon_ncc", "label": "BGĐ lựa chọn NCC", "type": "text", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Chờ hàng về', 3, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Thanh toán', 4, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='[ICB] Quy trình mua vật tư') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('[ICB] Quy trình mua vật tư', 'Chuyển từ Base Workflow', 'ICB', '[{"key": "so_de_nghi", "label": "Số đề nghị", "type": "text", "required": false, "options": []}, {"key": "cong_trinh", "label": "Công trình", "type": "text", "required": false, "options": []}, {"key": "cong_truong_khac", "label": "Công trường khác", "type": "text", "required": false, "options": []}, {"key": "so_dien_thoai_lien_he", "label": "Số điện thoại liên hệ", "type": "text", "required": false, "options": []}, {"key": "vat_tu_hang_hoa", "label": "Vật tư, hàng hoá (bảng kê)", "type": "textarea", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tìm kiếm NCC', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Duyệt giá', 1, 'pick', '[{"key": "bao_gia_ncc_1", "label": "Báo giá NCC 1", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Ký hợp đồng', 2, 'pick', '[{"key": "y_kien_lua_chon_ncc", "label": "Ý kiến lựa chọn NCC", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tạm ứng', 3, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Giao hàng', 4, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Thanh toán', 5, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT Kiểm soát chất lượng') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT Kiểm soát chất lượng', 'Chuyển từ Base Workflow', 'NHÀ THẦU THI CÔNG', '[{"key": "nguoi_dai_dien", "label": "Người đại điện", "type": "text", "required": false, "options": []}, {"key": "hop_dong_thi_cong", "label": "Hợp đồng thi công", "type": "file", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiếp nhận hợp đồng thi công', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra điều kiện khởi công', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra năng lực nhà thầu', 2, 'pick', '[{"key": "dieu_kien_khoi_cong", "label": "Điều kiện khởi công", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiến hành công tác thí nghiệm', 3, 'pick', '[{"key": "bien_ban_kiem_tra_nang_luc_nha_thau", "label": "Biên bản kiểm tra năng lực nhà thầu", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra vật tư', 4, 'pick', '[{"key": "phieu_trinh_duyet_vat_lieu", "label": "Phiếu trình duyệt vật liệu", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Thi công', 5, 'pick', '[{"key": "bien_ban_kiem_tra_vat_tu_vat_lieu", "label": "Biên bản kiểm tra vật tư, vật liệu", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nghiệm thu nội bộ', 6, 'pick', '[{"key": "bao_cao_tien_do_hang_ngay_hang_tuan", "label": "Báo cáo tiến độ hàng ngày/ hàng tuần", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nghiệm thu', 7, 'pick', '[{"key": "phieu_de_nghi_nghiem_thu", "label": "Phiếu đề nghị nghiệm thu", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lưu hồ sơ', 8, 'pick', '[{"key": "bien_ban_nghiem_thu_cong_viec", "label": "Biên bản nghiệm thu công việc", "type": "file", "required": false, "options": []}]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT Mua nguyên vật liệu') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT Mua nguyên vật liệu', 'Chuyển từ Base Workflow', 'SẢN XUẤT', '[{"key": "li_do_yeu_cau", "label": "Lí do yêu cầu", "type": "textarea", "required": true, "options": []}, {"key": "de_nghi_cung_cap_cac_muc", "label": "Đề nghị cung cấp các mục (bảng kê)", "type": "textarea", "required": true, "options": []}, {"key": "ngay_yeu_cau_nhan_nvl", "label": "Ngày yêu cầu nhận NVL", "type": "date", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Đề nghị mua hàng', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Phê duyệt', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập tờ trình giá', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'TP Kiểm tra & duyệt giá', 3, 'pick', '[{"key": "to_trinh_gia", "label": "Tờ trình giá", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Đặt hàng', 4, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Chờ hàng về', 5, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nhập kho', 6, 'pick', '[{"key": "phieu_nhap_kho", "label": "Phiếu nhập kho", "type": "file", "required": false, "options": []}]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT Nhập kho') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT Nhập kho', 'Chuyển từ Base Workflow', 'SẢN XUẤT', '[{"key": "ten_nguoi_nhan", "label": "Tên người nhận", "type": "text", "required": true, "options": []}, {"key": "can_cu_theo", "label": "Căn cứ theo", "type": "text", "required": true, "options": []}, {"key": "tong_gia_tri", "label": "Tổng giá trị", "type": "money", "required": true, "options": []}, {"key": "bang_ke", "label": "Bảng kê (bảng kê)", "type": "textarea", "required": true, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Yêu cầu nhập kho', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra hàng hóa', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nhập kho', 2, 'pick', '[{"key": "phieu_nhap_kho", "label": "Phiếu nhập kho", "type": "file", "required": true, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Giám sát camera', 3, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT Xuất kho') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT Xuất kho', 'Chuyển từ Base Workflow', 'SẢN XUẤT', '[{"key": "bo_phan", "label": "Bộ phận", "type": "text", "required": true, "options": []}, {"key": "ly_do_xuat_kho", "label": "Lý do xuất kho", "type": "textarea", "required": true, "options": []}, {"key": "bang_ke_doanh_muc_xuat_kho", "label": "Bảng kê doanh mục xuất kho (bảng kê)", "type": "textarea", "required": true, "options": []}, {"key": "tong_so_tien_bang_chu", "label": "Tổng số tiền (bằng chữ)", "type": "text", "required": true, "options": []}, {"key": "chung_tu_goc_kem_theo", "label": "Chứng từ gốc kèm theo", "type": "text", "required": true, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Yêu cầu xuất kho', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Duyệt YCXK', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra tồn kho', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Xuất kho', 3, 'pick', '[{"key": "ghi_chu_ton_kho", "label": "Ghi chú tồn kho", "type": "text", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Cập nhật tồn kho', 4, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='SẢN XUẤT THEO ĐƠN ĐẶT HÀNG') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('SẢN XUẤT THEO ĐƠN ĐẶT HÀNG', 'Chuyển từ Base Workflow', 'SẢN XUẤT', '[{"key": "ten_khach_hang", "label": "Tên khách hàng", "type": "text", "required": false, "options": []}, {"key": "dia_chi", "label": "Địa chỉ", "type": "text", "required": false, "options": []}, {"key": "so_dien_thoai", "label": "Số điện thoại", "type": "text", "required": false, "options": []}, {"key": "nhan_vien_kinh_doanh", "label": "Nhân viên kinh doanh", "type": "text", "required": false, "options": []}, {"key": "yeu_cau_dat_hang", "label": "Yêu cầu đặt hàng", "type": "file", "required": false, "options": []}, {"key": "tieu_chuan_lam_hang_mau", "label": "Tiêu chuẩn làm hàng mẫu", "type": "file", "required": false, "options": []}, {"key": "thong_tin_don_hang", "label": "Thông tin đơn hàng (bảng kê)", "type": "textarea", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiếp nhận đơn hàng', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập định mức', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập kế hoạch NVL', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập dự toán chi phí sản xuất', 3, 'pick', '[{"key": "bang_vat_tu_can_mua", "label": "Bảng vật tư cần mua (bảng kê)", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nhập kho', 4, 'pick', '[{"key": "chi_phi_san_xuat", "label": "Chi phí sản xuất", "type": "money", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Báo giá, gửi mẫu', 5, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Duyệt báo giá', 6, 'pick', '[{"key": "bao_gia", "label": "Báo giá", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Ký HĐ', 7, 'pick', '[{"key": "hop_dong", "label": "Hợp đồng", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập kế hoạch sản xuất', 8, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lên lịch sản xuất', 9, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Sản xuất', 10, 'pick', '[{"key": "lich_xuat_hang", "label": "Lịch xuất hàng", "type": "date", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra chất lượng', 11, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nhập kho thành phẩm', 12, 'pick', '[{"key": "phieu_kiem_tra_chat_luong", "label": "Phiếu kiểm tra chất lượng", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Đóng và xuất hàng', 13, 'pick', '[{"key": "phieu_giao_hang", "label": "Phiếu giao hàng", "type": "file", "required": false, "options": []}, {"key": "phieu_nhap_kho", "label": "Phiếu nhập kho", "type": "text", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Giao hàng', 14, 'pick', '[{"key": "phieu_xuat_kho", "label": "Phiếu xuất kho", "type": "file", "required": false, "options": []}, {"key": "ten_nguoi_van_chuyen", "label": "Tên người vận chuyển", "type": "text", "required": false, "options": []}, {"key": "so_dien_thoai_nguoi_van_chuyen", "label": "Số điện thoại người vận chuyển", "type": "text", "required": false, "options": []}]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT TẠM ỨNG') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT TẠM ỨNG', 'Chuyển từ Base Workflow', 'TÀI CHÍNH - KẾ TOÁN', '[{"key": "bo_phan", "label": "Bộ phận", "type": "text", "required": false, "options": []}, {"key": "li_do_tam_ung", "label": "Li do tạm ứng", "type": "textarea", "required": false, "options": []}, {"key": "so_tien", "label": "Số tiền", "type": "money", "required": false, "options": []}, {"key": "viet_bang_chu", "label": "Viết bằng chữ", "type": "text", "required": false, "options": []}, {"key": "phuong_thuc_tam_ung", "label": "Phương thức tạm ứng", "type": "select", "required": false, "options": ["Tiền mặt", "Chuyển khoản"]}, {"key": "thoi_han_thanh_toan", "label": "Thời hạn thanh toán", "type": "date", "required": false, "options": []}, {"key": "ho_so_kem_theo", "label": "Hồ sơ kèm theo", "type": "file", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Đề nghị tạm ứng', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Trưởng BP Duyệt', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'BLĐ Duyệt', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra hồ sơ', 3, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Thanh toán', 4, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lưu chứng từ', 5, 'pick', '[{"key": "phieu_chi", "label": "Phiếu chi", "type": "file", "required": true, "options": []}]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT THANH TOÁN') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT THANH TOÁN', 'Chuyển từ Base Workflow', 'TÀI CHÍNH - KẾ TOÁN', '[{"key": "noi_dung_thanh_toan", "label": "Nội dung thanh toán", "type": "text", "required": false, "options": []}, {"key": "thong_tin_chi_tiet", "label": "Thông tin chi tiết (bảng kê)", "type": "textarea", "required": false, "options": []}, {"key": "tong_so_tien_thanh_toan", "label": "Tổng số tiền thanh toán", "type": "money", "required": false, "options": []}, {"key": "tong_so_tien_viet_bang_chu", "label": "Tổng số tiền viết bằng chữ", "type": "textarea", "required": false, "options": []}, {"key": "hinh_thuc_thanh_toan", "label": "Hình thức thanh toán", "type": "select", "required": false, "options": ["Tiền mặt", "Chuyển khoản"]}, {"key": "ngay_can_thanh_toan", "label": "Ngày cần thanh toán", "type": "date", "required": false, "options": []}, {"key": "file_hoa_don", "label": "File hóa đơn", "type": "file", "required": false, "options": []}, {"key": "thong_tin_them", "label": "Thông tin thêm", "type": "textarea", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Tiếp nhận hồ sơ', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra chứng từ', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'GĐ duyệt', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập chứng từ', 3, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Chi tiền', 4, 'pick', '[{"key": "phieu_chi", "label": "Phiếu chi", "type": "file", "required": false, "options": []}, {"key": "phieu_thu", "label": "Phiếu thu", "type": "file", "required": false, "options": []}, {"key": "uy_nhiem_chi", "label": "Ủy nhiệm chi", "type": "file", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lưu hồ sơ', 5, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='Quy trình xuất kho') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('Quy trình xuất kho', 'Chuyển từ Base Workflow', 'THƯƠNG MẠI', '[{"key": "ho_ten_nguoi_nhan_hang", "label": "Họ tên người nhận hàng", "type": "text", "required": false, "options": []}, {"key": "thuoc_bo_phan", "label": "Thuộc bộ phận", "type": "text", "required": false, "options": []}, {"key": "xuat_tai_kho", "label": "Xuất tại kho", "type": "text", "required": false, "options": []}, {"key": "dia_diem", "label": "Địa điểm", "type": "textarea", "required": false, "options": []}, {"key": "danh_sach_san_pham", "label": "Danh sách sản phẩm (bảng kê)", "type": "textarea", "required": false, "options": []}, {"key": "tong_so_tien_bang_chu", "label": "Tổng số tiền (bằng chữ)", "type": "text", "required": false, "options": []}, {"key": "so_chung_tu_goc_kem_theo", "label": "Số chứng từ gốc kèm theo", "type": "text", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Yêu cầu xuất hàng', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Kiểm tra tồn kho', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập phiếu xuất kho', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Xuất kho', 3, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='QT công văn đi') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('QT công văn đi', 'Chuyển từ Base Workflow', 'VĂN THƯ', '[{"key": "so_ky_hieu_vb", "label": "Số, ký hiệu VB", "type": "text", "required": false, "options": []}, {"key": "ngay_thang_vb", "label": "Ngày tháng VB", "type": "date", "required": false, "options": []}, {"key": "loai_cong_van", "label": "Loại công văn", "type": "select", "required": false, "options": ["Công văn", "Quyết định", "Thông báo", "Tờ trình", "Báo cáo", "Kế hoạch", "Khác"]}, {"key": "trich_yeu_noi_dung", "label": "Trích yếu nội dung", "type": "textarea", "required": false, "options": []}, {"key": "don_vi_soan_thao", "label": "Đơn vị soạn thảo", "type": "text", "required": false, "options": []}, {"key": "nguoi_ky_vb", "label": "Người ký VB", "type": "text", "required": false, "options": []}, {"key": "noi_nhan", "label": "Nơi nhận", "type": "text", "required": false, "options": []}, {"key": "luu_ho_so", "label": "Lưu hồ sơ", "type": "text", "required": false, "options": []}, {"key": "link_base_office", "label": "Link Base Office", "type": "text", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Soạn thảo công văn', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Góp ý, chỉnh sửa', 1, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Trình duyệt BLĐ', 2, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Ban hành công văn', 3, 'pick', '[]'::jsonb);
  END IF;
END $$;
DO $$ DECLARE pid INT; adm INT := (SELECT id FROM users WHERE username='admin');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wf_processes WHERE name='02. THEO DÕI MUA HÀNG') THEN
    INSERT INTO wf_processes(name, description, group_name, fields, manager_ids, created_by)
      VALUES ('02. THEO DÕI MUA HÀNG', 'Chuyển từ Base Workflow', 'CÁC NHÓM KHÁC', '[{"key": "phong_ban", "label": "Phòng ban", "type": "text", "required": false, "options": []}, {"key": "noi_dung", "label": "Nội dung", "type": "textarea", "required": false, "options": []}, {"key": "bang_chi_tiet", "label": "Bảng chi tiết (bảng kê)", "type": "textarea", "required": false, "options": []}, {"key": "ghi_chu_khac", "label": "Ghi chú khác", "type": "textarea", "required": false, "options": []}]'::jsonb, CASE WHEN adm IS NULL THEN '{}'::int[] ELSE ARRAY[adm] END, adm) RETURNING id INTO pid;
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Lập báo giá', 0, 'creator', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'PMH duyệt giá', 1, 'pick', '[{"key": "bao_gia_1", "label": "Báo giá 1", "type": "file", "required": false, "options": []}, {"key": "bao_gia_2", "label": "Báo giá 2", "type": "file", "required": false, "options": []}, {"key": "bao_gia_3", "label": "Báo giá 3", "type": "file", "required": false, "options": []}, {"key": "ghi_chu_khi_lam_bao_gia", "label": "Ghi chú khi làm báo giá", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Ban Giám đốc duyệt', 2, 'pick', '[{"key": "y_kien_cua_truong_phong_mua_hang", "label": "Ý kiến của Trưởng phòng mua hàng", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Làm việc với NCC', 3, 'pick', '[{"key": "y_kien_cua_ban_giam_doc", "label": "Ý kiến của Ban Giám đốc", "type": "textarea", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Chờ nhận hàng', 4, 'pick', '[{"key": "hop_dong", "label": "Hợp đồng", "type": "file", "required": false, "options": []}, {"key": "ngay_nhan_hang_du_kien", "label": "Ngày nhận hàng dự kiến", "type": "date", "required": false, "options": []}]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Nhận hàng', 5, 'pick', '[]'::jsonb);
    INSERT INTO wf_stages(process_id, name, sort_order, assign_mode, fields) VALUES (pid, 'Thanh toán', 6, 'pick', '[{"key": "bien_ban_nhan_hang", "label": "Biên bản nhận hàng", "type": "file", "required": false, "options": []}]'::jsonb);
  END IF;
END $$;