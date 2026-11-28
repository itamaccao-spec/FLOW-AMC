# AMACCAO FLOW

Hệ thống điều hành nội bộ Tập đoàn AMACCAO: bảng tin, tin nhắn, báo cáo công việc, công việc – dự án, nhân sự (HRM), văn thư, tài sản, công nợ phải trả, báo cáo tài chính, bán hàng, trợ lý AI.

| | |
|---|---|
| Giao diện | React 18 + Vite + React Router 7 (`frontend/`) |
| API | Node.js + Express + PostgreSQL 16 (`backend/`) |
| Chạy thật | Windows: `CHAY-APP.bat`, cổng **4000** · Docker: `docker compose up -d` |
| Truy cập | LAN `http://192.168.50.199:4000` · Internet `https://flow.betongchauau.vn` (Cloudflare Tunnel) |

## Cấu trúc thư mục

```
amaccao-flow/
├─ CHAY-APP.bat            ← Nhấp đúp: cài đặt / cập nhật / chạy app
├─ cong-cu/                ← Công cụ quản trị (sao lưu, khôi phục, chạy nền, chuyển máy, GitHub…)
├─ scripts/windows/        ← Script PowerShell mà các file .bat gọi tới
├─ backend/                ← API (Express) – xem docs/CAU-TRUC-MA-NGUON.md
├─ frontend/               ← Giao diện (React)
├─ docs/                   ← Tài liệu
├─ Dockerfile, docker-compose.yml, .env.example   ← Triển khai bằng Docker
└─ .github/workflows/ci.yml                         ← Tự kiểm tra khi đẩy code lên GitHub
```

Chi tiết từng thư mục con: [docs/CAU-TRUC-MA-NGUON.md](docs/CAU-TRUC-MA-NGUON.md).

## Cài đặt nhanh (Windows)

1. Cài **PostgreSQL 16** (nhớ mật khẩu user `postgres`). Node.js sẽ được tự cài nếu máy chưa có.
2. Nhấp đúp **`CHAY-APP.bat`**. Lần đầu nó hỏi mật khẩu `postgres`, rồi tạo CSDL, cài thư viện, build giao diện và chạy app.
3. Mở `http://localhost:4000` và đăng nhập bằng **admin / Admin@123**. Đổi mật khẩu ngay sau khi vào.

Cập nhật code mới: chạy lại `CHAY-APP.bat`. Script tự cài thư viện, cập nhật CSDL (migrate), build lại giao diện khi có thay đổi rồi khởi động lại.

## Công cụ quản trị (`cong-cu/`)

| File | Việc |
|---|---|
| `SAO-LUU-NGAY.bat` / `DAT-LICH-SAO-LUU.bat` | Sao lưu CSDL + tệp + mã nguồn ngay, hoặc đặt lịch 23:30 hằng ngày (vào `D:\BACKUP-AMACCAO-FLOW`) |
| `KHOI-PHUC.bat` | Khôi phục từ một bản sao lưu |
| `CAI-TU-KHOI-DONG.bat` / `GO-TU-KHOI-DONG.bat` | Chạy nền khi bật máy (Task Scheduler), tự chạy lại khi lỗi |
| `XEM-LOG.bat` | Mở log khi chạy nền |
| `DAT-LAI-MAT-KHAU-APP.bat` | Đặt lại mật khẩu một tài khoản trong app |
| `DAT-LAI-MAT-KHAU-POSTGRES.bat` | Đặt lại mật khẩu user `postgres` khi quên |
| `CHUYEN-MAY-1-XUAT.bat` / `CHUYEN-MAY-2-NHAP.bat` | Chuyển app sang máy chủ khác, xem [docs/CHUYEN-MAY-CHU.md](docs/CHUYEN-MAY-CHU.md) |
| `DAY-LEN-GITHUB.bat` | Ghi lại thay đổi và đẩy mã nguồn lên GitHub (kho riêng tư) |
| `THEM-FLOW-VAO-TUNNEL.bat` | Gắn tên miền flow.betongchauau.vn vào Cloudflare Tunnel |

Các file `.bat` có ghi "Run as administrator" thì phải chuột phải rồi chọn **Run as administrator**.

## Tài liệu

- [docs/CHUYEN-MAY-CHU.md](docs/CHUYEN-MAY-CHU.md): chuyển sang máy chủ mới
- [docs/TRIEN-KHAI-DOCKER.md](docs/TRIEN-KHAI-DOCKER.md): chạy bằng Docker
- [docs/PHAT-TRIEN.md](docs/PHAT-TRIEN.md): lập trình, chạy thử, test, quy trình Git
- [docs/CAU-TRUC-MA-NGUON.md](docs/CAU-TRUC-MA-NGUON.md): cấu trúc mã nguồn
- [docs/HUONG-DAN-CHUC-NANG.md](docs/HUONG-DAN-CHUC-NANG.md): chức năng, phân quyền, CSDL, API
- [docs/GHI-CHU-DU-AN.md](docs/GHI-CHU-DU-AN.md): nhật ký thay đổi chi tiết
- [docs/BAN-GIAO.md](docs/BAN-GIAO.md): bàn giao ngữ cảnh khi mở phiên làm việc mới

## Bảo mật

- `backend/.env` chứa `JWT_SECRET` và mật khẩu CSDL. File này **không** được đưa lên Git (`.gitignore` đã chặn).
- Khi chuyển máy phải mang theo đúng `JWT_SECRET`, vì mật khẩu email và khoá AI trong CSDL được mã hoá bằng khoá suy ra từ nó.
- Không chạy `npm test` trên CSDL thật. Test dùng CSDL riêng ghi trong `TEST_DATABASE_URL`.
