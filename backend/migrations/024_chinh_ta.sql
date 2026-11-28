-- Thống nhất cách đặt dấu thanh (hóa, xóa, hủy, tùy, khỏe, lũy…) cho chữ hệ thống đã lưu sẵn trong DB
UPDATE apps SET description = replace(description, 'hoá đơn', 'hóa đơn') WHERE description LIKE '%hoá đơn%';
UPDATE hr_catalogs SET name = replace(replace(name, 'sức khoẻ', 'sức khỏe'), 'luỹ tiến', 'lũy tiến')
 WHERE name LIKE '%sức khoẻ%' OR name LIKE '%luỹ tiến%';
