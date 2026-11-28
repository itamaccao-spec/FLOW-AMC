-- 017: Office – công văn đến / đi, thông báo, quyết định + kho mẫu
INSERT INTO apps(code, name, description, icon, default_all, sort_order)
VALUES ('office', 'Office (Văn thư)', 'Công văn đến, công văn đi, thông báo, quyết định, kho mẫu văn bản', '✉', TRUE, 5)
ON CONFLICT DO NOTHING;

CREATE TABLE office_docs (
  id             SERIAL PRIMARY KEY,
  kind           VARCHAR(12) NOT NULL CHECK (kind IN ('incoming','outgoing','notice','decision')),
  company_id     INT REFERENCES companies(id) ON DELETE SET NULL,
  department_id  INT REFERENCES departments(id) ON DELETE SET NULL,
  doc_no         VARCHAR(60),               -- Số văn bản (vd 125/2026/CV-AMC)
  seq            INT,                       -- số thứ tự trong năm (sổ văn bản)
  doc_date       DATE NOT NULL DEFAULT CURRENT_DATE,  -- ngày văn bản / ngày ban hành
  received_date  DATE,                      -- ngày đến (công văn đến)
  subject        VARCHAR(1000) NOT NULL,    -- trích yếu
  content        TEXT,
  doc_type       VARCHAR(60),               -- loại: Công văn, Tờ trình, Báo cáo, Giấy mời...
  sender         VARCHAR(500),              -- nơi gửi / cơ quan ban hành
  recipient      VARCHAR(1000),             -- nơi nhận
  signer         VARCHAR(255),              -- người ký
  handler_id     INT REFERENCES users(id) ON DELETE SET NULL,  -- người xử lý / phụ trách
  urgency        VARCHAR(12) NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal','urgent','express')),
  status         VARCHAR(12) NOT NULL DEFAULT 'new' CHECK (status IN ('draft','new','processing','done','issued')),
  due_date       DATE,                      -- hạn xử lý
  effective_date DATE,                      -- ngày hiệu lực (quyết định / thông báo)
  note           TEXT,
  created_by     INT REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_office_docs_kind_date ON office_docs(kind, doc_date DESC);
CREATE INDEX idx_office_docs_company ON office_docs(company_id);

CREATE TABLE office_doc_files (
  id         SERIAL PRIMARY KEY,
  doc_id     INT NOT NULL REFERENCES office_docs(id) ON DELETE CASCADE,
  file_name  VARCHAR(255) NOT NULL,
  mime       VARCHAR(120),
  size       INT,
  data       BYTEA NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_office_doc_files_doc ON office_doc_files(doc_id);

CREATE TABLE office_templates (
  id          SERIAL PRIMARY KEY,
  kind        VARCHAR(12) NOT NULL CHECK (kind IN ('incoming','outgoing','notice','decision')),
  company_id  INT REFERENCES companies(id) ON DELETE SET NULL,
  name        VARCHAR(255) NOT NULL,
  description TEXT,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(120),
  size        INT,
  data        BYTEA NOT NULL,
  created_by  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
