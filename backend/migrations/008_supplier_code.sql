-- Mã NCC lấy theo tên công ty (bỏ "Công ty CP/TNHH…") nên cần dài hơn
ALTER TABLE suppliers ALTER COLUMN code TYPE VARCHAR(100);
