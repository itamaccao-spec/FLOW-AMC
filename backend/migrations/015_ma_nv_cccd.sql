-- 015: Mã nhân viên = số CCCD. Giữ lại mã cũ (mã Fastwork / mã nội bộ) để tra cứu & đồng bộ
ALTER TABLE employee_profiles ADD COLUMN old_employee_code VARCHAR(30);
CREATE INDEX idx_profiles_id_number ON employee_profiles(id_number);
CREATE INDEX idx_profiles_old_code ON employee_profiles(lower(old_employee_code));

-- Chuyển mã nhân viên hiện có sang số CCCD (chỉ khi CCCD hợp lệ 9/12 số và không trùng người khác)
WITH c AS (
  SELECT u.id, u.employee_code, regexp_replace(p.id_number, '\D', '', 'g') AS cccd
    FROM users u JOIN employee_profiles p ON p.user_id = u.id
   WHERE p.id_number IS NOT NULL AND length(regexp_replace(p.id_number, '\D', '', 'g')) IN (9, 12)
), ok AS (
  SELECT c.* FROM c
   WHERE c.employee_code <> c.cccd
     AND (SELECT COUNT(*) FROM c c2 WHERE c2.cccd = c.cccd) = 1
     AND NOT EXISTS (SELECT 1 FROM users x WHERE x.employee_code = c.cccd AND x.id <> c.id)
)
, upd AS (UPDATE employee_profiles p SET old_employee_code = COALESCE(p.old_employee_code, ok.employee_code) FROM ok WHERE p.user_id = ok.id RETURNING p.user_id)
UPDATE users u SET employee_code = ok.cccd FROM ok WHERE u.id = ok.id;
