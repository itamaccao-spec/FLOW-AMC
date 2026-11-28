-- Dashboard tài chính tùy biến (cá nhân / dùng chung)
CREATE TABLE IF NOT EXISTS fin_dashboards (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(160) NOT NULL,
  owner_id    INT REFERENCES users(id) ON DELETE CASCADE,
  shared      BOOLEAN NOT NULL DEFAULT FALSE,     -- TRUE: dashboard chung cho mọi người có quyền xem báo cáo tài chính
  widgets     JSONB NOT NULL DEFAULT '[]',
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fin_dash_owner ON fin_dashboards(owner_id);
INSERT INTO fin_dashboards(name, shared, widgets)
SELECT 'Tổng quan tài chính tập đoàn', TRUE, '[
 {"id":"w1","type":"insights","title":"Cảnh báo & nhận xét tự động","size":4},
 {"id":"w2","type":"kpi","title":"Doanh số lũy kế","tpl":"BMAMC-TC/M20B","rows":["c100"],"col":"09","cmp":"08","size":1},
 {"id":"w3","type":"kpi","title":"Tiền về lũy kế","tpl":"BMAMC-TC/M20B","rows":["c200"],"col":"09","cmp":"08","size":1},
 {"id":"w4","type":"kpi","title":"Nợ phải thu quá hạn","tpl":"BMAMC-TC/M21","rows":["__top"],"col":"__overdue","cmp":"1","invert":true,"ratio":true,"size":1},
 {"id":"w5","type":"kpi","title":"Lợi nhuận sau thuế","tpl":"B02-DN","rows":["c60"],"col":"cur","cmp":"prev","size":1},
 {"id":"w6","type":"rank","title":"Xếp hạng đơn vị – % kế hoạch doanh số lũy kế","tpl":"BMAMC-TC/M20B","rows":["c100"],"col":"09","cmp":"08","size":2},
 {"id":"w7","type":"compare","title":"Tiền về theo đơn vị (TH vs KH lũy kế)","tpl":"BMAMC-TC/M20B","rows":["c200"],"col":"09","cmp":"08","size":2},
 {"id":"w8","type":"trend","title":"Xu hướng doanh số & tiền về trong kỳ","tpl":"BMAMC-TC/M20B","rows":["c100","c200"],"col":"06","size":2},
 {"id":"w9","type":"pie","title":"Cơ cấu tuổi nợ phải thu","tpl":"BMAMC-TC/M21","rows":["__top"],"col":"__buckets","size":2},
 {"id":"w10","type":"bars","title":"Cơ cấu tài sản","tpl":"BMAMC-TC/M20B","rows":["c410","c420","c430","c440"],"col":"09","size":2},
 {"id":"w11","type":"bars","title":"Kết quả kinh doanh (B02) – kỳ này vs kỳ trước","tpl":"B02-DN","rows":["c10","c20","c30","c50","c60"],"col":"cur","cmp":"prev","size":2}
]'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM fin_dashboards WHERE shared);
