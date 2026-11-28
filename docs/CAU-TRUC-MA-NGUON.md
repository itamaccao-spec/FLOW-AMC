# Cấu trúc mã nguồn

```
amaccao-flow/
├─ CHAY-APP.bat                 Cài đặt / cập nhật / chạy (gọi scripts/windows/cai-dat-va-chay.ps1)
├─ package.json                 Lệnh tiện dụng cho cả dự án (npm run dev:api, dev:web, test, lint, build)
├─ cong-cu/                     Công cụ quản trị dạng .bat (xem README)
├─ scripts/windows/             PowerShell cho Windows
│  ├─ cai-dat-va-chay.ps1       Cài Node, tạo .env + CSDL, npm install, migrate, build, chạy
│  ├─ chay-nen.ps1              Vòng chạy nền (Task Scheduler), tự chạy lại khi lỗi, ghi log vào logs/
│  ├─ cai-tu-khoi-dong.ps1      Đăng ký / gỡ chạy nền khi bật máy
│  ├─ sao-luu.ps1, khoi-phuc.ps1
│  ├─ chuyen-may-xuat.ps1, chuyen-may-nhap.ps1
│  ├─ day-len-github.ps1
│  ├─ dat-lai-mat-khau-postgres.ps1
│  └─ them-flow-vao-tunnel.ps1
├─ backend/
│  ├─ .env                      Cấu hình chạy thật (KHÔNG lên Git) – mẫu: .env.example
│  ├─ migrations/NNN_*.sql      Thay đổi CSDL theo thứ tự số, chạy tự động bởi scripts/migrate.js
│  ├─ data/                     Dữ liệu tĩnh: danh sách công ty, mẫu Excel, tessdata (OCR tiếng Việt)
│  ├─ scripts/                  migrate, seed, reset-password, import-companies, fix-supplier-codes, test-setup
│  ├─ src/
│  │  ├─ index.js               Khởi tạo Express, gắn route /api/*, phục vụ giao diện đã build (public/)
│  │  ├─ db.js                  Kết nối PostgreSQL (query, tx)
│  │  ├─ lib/                   Nghiệp vụ dùng chung (auth, perm, AI, email, Excel/Word, OCR, hoá đơn…)
│  │  └─ routes/                Mỗi file / thư mục = một nhóm API
│  │     ├─ hrm/                Nhân sự: index.js gắn các phần con theo đúng thứ tự
│  │     │  ├─ _shared.js       Thư viện, schema, hàm dùng chung của module
│  │     │  ├─ employees.js, employeeList.js, employeeDelete.js, fastwork.js, scan.js, fieldConfig.js
│  │     │  ├─ contracts.js, rewards.js, leave.js, attendance.js, timesheetCodes.js, payslips.js
│  │     │  └─ dashboard.js, roles.js, meta.js
│  │     ├─ payables/           Công nợ phải trả (cùng kiểu tổ chức)
│  │     │  ├─ _shared.js       Phạm vi dữ liệu theo người (scope/supScope), quyền sửa, schema
│  │     │  ├─ suppliers.js, importInvoices.js, mailSync.js, documents.js
│  │     │  ├─ list.js, crud.js, dntt.js, dnttTemplates.js
│  │     │  └─ dashboard.js, logReports.js, aiAsk.js
│  │     └─ *.js                Các module còn lại (feed, chat, tasks, office, assets, sales, finReports…)
│  ├─ tests/*.test.js           Kiểm thử API (node:test) – chạy trên CSDL test riêng
│  ├─ public/                   Giao diện đã build (tạo tự động, không lên Git)
│  └─ uploads/                  Ảnh / video / tệp người dùng tải lên (không lên Git, có trong bản sao lưu)
├─ frontend/
│  ├─ index.html, vite.config.js
│  ├─ public/                   Logo, icon, ảnh nền, manifest (PWA)
│  └─ src/
│     ├─ main.jsx               Khai báo route; các trang tải khi cần (React.lazy)
│     ├─ api.js, auth.jsx, features.js, constants.js, theme.js, styles.css
│     ├─ components/            Thành phần dùng chung (Layout, ui, Chat, AskAI, DashKit…)
│     └─ pages/                 Trang theo nhóm chức năng
│        ├─ Dashboard.jsx       Tổng quan
│        ├─ account/            Đăng nhập, hồ sơ cá nhân, tài khoản, giao diện
│        ├─ admin/              Quản trị: tổ chức, người dùng, cấu hình, bảo mật
│        ├─ reports/            Báo cáo công việc cá nhân / phòng ban, biểu mẫu
│        ├─ work/               Công việc, dự án, quy trình, khối lượng, hợp đồng kinh doanh
│        ├─ hrm/                Nhân sự, hợp đồng lao động, chấm công, lương
│        ├─ payables/           Công nợ, NCC, mẫu ĐNTT, tài khoản AI
│        ├─ finance/            Báo cáo tài chính, dashboard
│        ├─ office/             Văn thư (NĐ30)
│        ├─ social/             Bảng tin, tin nhắn
│        ├─ assets/             Tài sản
│        └─ sales/              Bán hàng
├─ docs/                        Tài liệu
├─ Dockerfile, docker-compose.yml, .dockerignore, .env.example
├─ .github/workflows/ci.yml     GitHub tự chạy lint + test + build khi đẩy code
└─ .gitignore, .gitattributes, .editorconfig, .vscode/
```

## Quy ước

- **Thêm bảng / cột CSDL:** tạo file mới `backend/migrations/0NN_ten-ngan.sql` (số tiếp theo). Không sửa file migration đã chạy.
- **Thêm API:** viết route trong `backend/src/routes/`, gắn vào `src/index.js`. Module lớn thì tách thư mục như `hrm/`, `payables/`: các phần con export `(router) => { ... }` và được gắn trong `index.js` theo thứ tự.
- **Quyền:** kiểm tra bằng `lib/perm.js` (`can`, `need`, `scopeSql`). Bật/tắt module bằng `lib/features.js`.
- **Thêm trang:** đặt vào `frontend/src/pages/<nhom>/`, khai báo route trong `main.jsx` bằng `lazy(() => import(...))`.
- **Bí mật** (khoá AI, mật khẩu email): lưu trong CSDL, mã hoá bằng `lib/secretBox.js`, không bao giờ trả về trình duyệt.
- Trước khi đẩy code: `npm run lint` và `npm test` trong `backend/`, `npm run build` trong `frontend/`.
