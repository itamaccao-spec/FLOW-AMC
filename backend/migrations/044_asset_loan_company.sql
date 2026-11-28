-- Công ty của người mượn (nhân viên: tự lấy theo tài khoản; người ngoài: chọn hoặc gõ)
ALTER TABLE asset_loans ADD COLUMN IF NOT EXISTS borrower_company_id INT REFERENCES companies(id);
ALTER TABLE asset_loans ADD COLUMN IF NOT EXISTS borrower_company_name VARCHAR(200);
UPDATE asset_loans l SET borrower_company_id = u.company_id FROM users u WHERE u.id = l.borrower_id AND l.borrower_company_id IS NULL;
