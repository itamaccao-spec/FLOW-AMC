-- 016: Thêm / ẩn trường hồ sơ nhân sự theo ý người dùng
ALTER TABLE employee_profiles ADD COLUMN custom JSONB NOT NULL DEFAULT '{}';
INSERT INTO settings(key, value) VALUES ('hr_field_config', '{"hidden":[],"custom":[]}') ON CONFLICT (key) DO NOTHING;
