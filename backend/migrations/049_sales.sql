-- 049: Quản lý bán hàng – nhập "Bảng kê hóa đơn bán hàng" từ phần mềm kế toán, tra cứu theo khách / đơn hàng / mặt hàng
INSERT INTO apps(code, name, description, icon, default_all, sort_order)
VALUES ('sales', 'Bán hàng', 'Bảng kê hóa đơn bán hàng: tra cứu theo khách hàng, đơn hàng, mặt hàng', 'cart', FALSE, 7)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS sales_imports (
  id          SERIAL PRIMARY KEY,
  company_id  INT NOT NULL REFERENCES companies(id),
  file_name   VARCHAR(300),
  date_from   DATE NOT NULL,
  date_to     DATE NOT NULL,
  line_count  INT NOT NULL DEFAULT 0,
  replaced    INT NOT NULL DEFAULT 0,
  receivable  NUMERIC(20,2) NOT NULL DEFAULT 0,
  created_by  INT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_lines (
  id             BIGSERIAL PRIMARY KEY,
  company_id     INT NOT NULL REFERENCES companies(id),
  import_id      INT REFERENCES sales_imports(id) ON DELETE CASCADE,
  doc_date       DATE NOT NULL,
  doc_type       VARCHAR(20),
  doc_no         VARCHAR(60),
  customer_code  VARCHAR(60),
  customer_name  VARCHAR(400),
  buyer          VARCHAR(200),
  description    TEXT,
  item_code      VARCHAR(80),
  item_name      VARCHAR(400),
  unit           VARCHAR(30),
  qty            NUMERIC(20,4) NOT NULL DEFAULT 0,
  price          NUMERIC(20,4) NOT NULL DEFAULT 0,
  revenue        NUMERIC(20,2) NOT NULL DEFAULT 0,   -- Doanh thu
  tax            NUMERIC(20,2) NOT NULL DEFAULT 0,
  discount       NUMERIC(20,2) NOT NULL DEFAULT 0,
  receivable     NUMERIC(20,2) NOT NULL DEFAULT 0,   -- Phải thu
  cost_price     NUMERIC(20,4) NOT NULL DEFAULT 0,   -- Giá vốn
  cost           NUMERIC(20,2) NOT NULL DEFAULT 0,   -- Tiền vốn
  discount_rate  NUMERIC(10,4),
  price_after    NUMERIC(20,4),
  amount_after   NUMERIC(20,2) NOT NULL DEFAULT 0,   -- Tiền sau chiết khấu
  staff_code     VARCHAR(60),
  staff_name     VARCHAR(200),
  nx_code        VARCHAR(30),
  warehouse      VARCHAR(60),
  acc_stock      VARCHAR(30),
  acc_revenue    VARCHAR(30),
  acc_cost       VARCHAR(30),
  job_code       VARCHAR(80),
  job_name       VARCHAR(300),
  department     VARCHAR(120),
  contract       VARCHAR(120),
  carrier        VARCHAR(200),
  plate          VARCHAR(40),
  driver         VARCHAR(120),
  delivery_place VARCHAR(300),
  qty_returned   NUMERIC(20,4) NOT NULL DEFAULT 0,
  order_no       VARCHAR(60),
  order_date     DATE,
  channel        VARCHAR(30),
  cashflow_code  VARCHAR(40),
  cashflow_name  VARCHAR(200),
  field_code     VARCHAR(40),
  note           TEXT,
  product_group  VARCHAR(80),
  cust_search    TEXT,     -- mã + tên khách không dấu, chữ thường (tìm kiếm)
  item_search    TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_co_date ON sales_lines(company_id, doc_date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales_lines(company_id, customer_code);
CREATE INDEX IF NOT EXISTS idx_sales_order ON sales_lines(company_id, order_no);
