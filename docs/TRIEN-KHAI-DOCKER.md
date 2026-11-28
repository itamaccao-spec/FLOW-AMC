# Triển khai bằng Docker

Dùng cho máy chủ Linux, hoặc Windows đã cài Docker Desktop. Hệ thống gồm 2 container: `app` (API kèm giao diện) và `db` (PostgreSQL 16). Dữ liệu nằm trong 2 volume: `pgdata` (CSDL) và `uploads` (tệp).

## Cài mới

```bash
git clone https://github.com/<tên>/amaccao-flow.git && cd amaccao-flow
cp .env.example .env        # sửa DB_PASSWORD, JWT_SECRET, APP_PORT
docker compose up -d --build
docker compose logs -f app  # xem log, Ctrl+C để thoát
```

Sau đó mở `http://<IP-máy-chủ>:4000` và đăng nhập bằng **admin / Admin@123**, rồi đổi mật khẩu ngay.

Mỗi lần khởi động, container tự chạy migrate và tạo admin nếu chưa có.

## Cập nhật code

```bash
git pull
docker compose up -d --build
```

## Nạp dữ liệu từ máy Windows

1. Trên máy Windows, chạy `cong-cu\CHUYEN-MAY-1-XUAT.bat` để lấy `database.dump`, `uploads.zip` và `source.zip`.
2. Trong `.env` của Docker, đặt `JWT_SECRET` **đúng bằng** giá trị trong `backend/.env` cũ (nằm trong `source.zip`).
3. Chép `database.dump` vào thư mục `backups/` cạnh `docker-compose.yml`, rồi chạy:

```bash
docker compose up -d db
docker compose stop app
docker compose exec db pg_restore -U workreport -d workreport --clean --if-exists --no-owner --no-privileges /backups/database.dump
# Tệp tải lên
unzip uploads.zip -d uploads_tmp
docker compose cp uploads_tmp/. app:/app/uploads/
docker compose up -d app
```

## Sao lưu khi chạy Docker

```bash
docker compose exec db pg_dump -U workreport -F c -f /backups/database-$(date +%F).dump workreport
docker run --rm -v amaccao-flow_uploads:/u -v "$PWD/backups":/b alpine tar czf /b/uploads-$(date +%F).tgz -C /u .
```

Nên đặt hai lệnh này vào cron để chạy hằng ngày.

## Ghi chú

- Đặt tên miền qua Cloudflare Tunnel thì trỏ `service:` về `http://localhost:${APP_PORT}`.
- `TRUST_PROXY` mặc định là `loopback, uniquelocal`, để app nhận đúng IP người dùng khi đứng sau Docker hoặc proxy nội bộ.
