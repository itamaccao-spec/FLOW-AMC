-- Quyền chức năng cấp riêng cho từng tài khoản: { "fin_report": { "view": "company", "create": "own" } }
ALTER TABLE users ADD COLUMN IF NOT EXISTS module_perms JSONB NOT NULL DEFAULT '{}';
