# Hướng dẫn phát triển

## Chạy ở chế độ lập trình (VS Code)

Cần cài: Node.js 20+ (khuyến nghị 22 LTS), PostgreSQL 16, Git.

```bash
npm run setup          # cài thư viện cho backend + frontend (chạy ở thư mục gốc)
npm run migrate        # cập nhật CSDL theo backend/.env
npm run dev:api        # API ở cổng 4000, tự khởi động lại khi sửa code
npm run dev:web        # Giao diện ở http://localhost:5173 (tự chuyển /api sang cổng 4000)
```

Hai lệnh `dev:*` chạy ở hai terminal riêng.

Nếu app thật đang chạy ở cổng 4000 trên cùng máy, đặt `PORT=4001` cho bản dev và sửa proxy trong `frontend/vite.config.js` cho khớp.

## Kiểm thử

Test **ghi và xoá dữ liệu**, nên chỉ chạy trên CSDL riêng:

```bash
# backend/.env thêm dòng:
TEST_DATABASE_URL=postgres://postgres:<mat-khau>@localhost:5432/workreport_test

cd backend
npm run test:setup     # tạo database test + bảng (chạy 1 lần, hoặc khi có migration mới)
npm test               # chạy toàn bộ test
npm run lint           # kiểm tra lỗi code (ESLint)
```

Nếu thiếu `TEST_DATABASE_URL`, `npm test` dừng ngay và không đụng tới CSDL thật.

## Quy trình đưa thay đổi lên máy chủ

1. Sửa code, chạy `npm run lint` và `npm test` trong `backend`, `npm run build` trong `frontend`.
2. Ghi một dòng mô tả vào `docs/GHI-CHU-DU-AN.md`.
3. Chạy `cong-cu\DAY-LEN-GITHUB.bat` để commit và push. GitHub Actions sẽ tự chạy lint, test và build; xem kết quả ở tab **Actions** của kho.
4. Trên máy chủ, chạy `CHAY-APP.bat` để cài thư viện, migrate, build và khởi động lại.

Máy chủ lấy code từ GitHub: `git pull`, rồi chạy `CHAY-APP.bat`.

## Lưu ý Git

- `backend/.env`, `backend/uploads/`, `logs/`, `node_modules/` và các file zip/dump **không** được đưa lên Git.
- Kho GitHub phải để **Private**.
- Script `.bat` / `.ps1` giữ xuống dòng kiểu Windows (CRLF); mã nguồn dùng LF. File `.gitattributes` tự xử lý việc này.
