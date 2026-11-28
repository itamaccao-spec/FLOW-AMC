# Chuyển AMACCAO FLOW sang máy chủ khác

Thời gian chuẩn bị khoảng 30–60 phút. App chỉ ngừng trong lúc xuất và nhập dữ liệu.

## Cần mang sang máy mới

| Thứ | Ở đâu | Ghi chú |
|---|---|---|
| Mã nguồn | GitHub (`git clone`) hoặc `source.zip` trong gói xuất | |
| CSDL | `database.dump` | Toàn bộ dữ liệu |
| Tệp tải lên | `uploads.zip` | Ảnh, video bảng tin, tệp chat |
| `backend/.env` | Nằm trong `source.zip` | **Bắt buộc giữ `JWT_SECRET`**. Đổi giá trị này thì mật khẩu email và khoá AI đã lưu không mở được |

Công cụ `CHUYEN-MAY-1-XUAT.bat` gom đủ 4 thứ trên vào một thư mục.

## Bước 1 – Máy cũ: xuất gói

1. Đóng cửa sổ CHAY-APP (nếu app đang chạy nền thì không cần).
2. Chạy `cong-cu\CHUYEN-MAY-1-XUAT.bat`, chọn nơi lưu (ví dụ ổ USB `E:\CHUYEN-MAY`).
3. Kết quả là thư mục `yyyy-MM-dd_HHmm`, trong đó có `database.dump`, `uploads.zip`, `source.zip`, `HUONG-DAN-NHAP.txt`.

> Gói có chứa khoá bí mật. Giữ cẩn thận và xoá khỏi USB sau khi nhập xong.

## Bước 2 – Máy mới: chuẩn bị

1. Cài **PostgreSQL 16** từ https://www.postgresql.org/download/windows/ và ghi nhớ mật khẩu user `postgres`.
2. Lấy mã nguồn, dùng một trong hai cách:
   - Git: `git clone https://github.com/<tên>/amaccao-flow.git D:\AMACCAO-FLOW`
   - Hoặc giải nén `source.zip` vào `D:\AMACCAO-FLOW`
3. Chép thư mục gói xuất sang máy mới.

## Bước 3 – Máy mới: nhập gói

1. Chạy `cong-cu\CHUYEN-MAY-2-NHAP.bat` và chỉ đến thư mục gói. Công cụ sẽ:
   - lấy `backend\.env` từ gói, sửa `DATABASE_URL` theo mật khẩu postgres của máy mới;
   - tạo database `workreport` và nạp `database.dump` (nếu máy đã có dữ liệu, nó hỏi lại trước khi ghi đè);
   - giải nén `uploads.zip`.
2. Chạy **`CHAY-APP.bat`** ở thư mục gốc. Lần đầu mất vài phút để cài thư viện và build giao diện.
3. Mở `http://localhost:4000`, đăng nhập bằng tài khoản cũ, kiểm tra dữ liệu, ảnh, tệp.
4. Tuỳ chọn, chuột phải → Run as administrator:
   - `cong-cu\CAI-TU-KHOI-DONG.bat`: chạy nền khi bật máy
   - `cong-cu\DAT-LICH-SAO-LUU.bat`: sao lưu 23:30 hằng ngày

## Bước 4 – Mạng và tên miền

**Truy cập trong LAN:** mở cổng 4000 trên Windows Firewall của máy mới:

```
netsh advfirewall firewall add rule name="AMACCAO FLOW 4000" dir=in action=allow protocol=TCP localport=4000
```

**Tên miền `flow.betongchauau.vn` (Cloudflare Tunnel `amaccao-dlp`):**
- Nếu máy mới cũng chạy cloudflared của tunnel này: chép thư mục `C:\Users\<user>\.cloudflared` (config.yml + file `<tunnel-id>.json`) sang, rồi chạy `cloudflared tunnel run amaccao-dlp`. Không cần sửa DNS.
- Nếu tunnel vẫn chạy ở máy cũ: sửa dòng `service:` của flow trong config.yml thành `http://<IP-máy-mới>:4000` rồi khởi động lại cloudflared.

**Đường cũ `27.72.100.88:5545`:** sửa VIP trên FortiGate hoặc router để trỏ sang IP máy mới.

Thay đổi hạ tầng (FortiGate, Cloudflare) nên làm cẩn thận, có người phụ trách mạng kiểm tra.

## Bước 5 – Sau khi chạy ổn

- Tắt app trên máy cũ (`cong-cu\GO-TU-KHOI-DONG.bat`) để tránh hai nơi cùng ghi dữ liệu.
- Giữ máy cũ thêm vài ngày phòng khi cần quay lại.
- Xoá gói xuất trên USB.

## Chuyển sang Docker hoặc Linux

Xem [TRIEN-KHAI-DOCKER.md](TRIEN-KHAI-DOCKER.md), mục "Nạp dữ liệu từ máy Windows".
