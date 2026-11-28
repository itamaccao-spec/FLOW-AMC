-- 018: Sổ theo dõi công văn theo mẫu của Tập đoàn (người lấy số, người soạn, nơi lưu, ký hiệu)
ALTER TABLE office_docs
  ADD COLUMN number_taker VARCHAR(120),   -- Người lấy số
  ADD COLUMN drafter      VARCHAR(120),   -- Người soạn
  ADD COLUMN storage      VARCHAR(255),   -- Nơi lưu
  ADD COLUMN symbol       VARCHAR(80),    -- Ký hiệu (vd /2026/CV-AMACCAO)
  ADD COLUMN seq_label    VARCHAR(20),    -- Số (cả dạng 1a)
  ADD COLUMN source_sheet VARCHAR(120);   -- tên sheet khi nhập từ sổ Excel
ALTER TABLE office_docs ALTER COLUMN doc_date DROP NOT NULL;
CREATE INDEX idx_office_docs_no ON office_docs(company_id, kind, doc_no);
