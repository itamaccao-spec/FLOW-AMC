# BÀN GIAO NGỮ CẢNH – AMACCAO FLOW (dùng để mở phiên chat mới)

> Claude: đọc kỹ file này, rồi đọc thêm `amaccao-baocao/docs/GHI-CHU-DU-AN.md` và `amaccao-baocao/README.md` trong thư mục dự án (nhật ký chi tiết từng tính năng) trước khi làm tiếp.

## 1. Về anh Henry và cách làm việc
- **Luôn trả lời bằng tiếng Việt.** Thuật ngữ kỹ thuật để tiếng Anh được.
- **Hỏi anh trước khi làm.** Mỗi tính năng mới thì làm rõ cách làm (dùng AskUserQuestion), chờ anh xác nhận rồi mới code.
- Cloudflare / DNS / FortiGate / hạ tầng chung: hỏi kỹ trước, **không tự ý cài**.
- Base / Fastwork / WhatsApp: chỉ đọc (read-only), không dùng thư viện WhatsApp không chính thức.
- Tiết kiệm token. Không bao giờ để lộ khóa bí mật (khóa AI chỉ nằm trong DB, không trả về trình duyệt).

## 2. Dự án
- **AMACCAO FLOW**: web app nội bộ Tập đoàn AMACCAO, React (Vite) + Express + PostgreSQL.
- Thư mục trên máy anh: `D:\CODER\amaccao-baocao_2\amaccao-baocao` (backend/, frontend/, cong-cu/, scripts/windows/, docs/, CHAY-APP.bat). Cấu trúc: `docs/CAU-TRUC-MA-NGUON.md`.
- App chạy ở **cổng 4000** trên máy anh (192.168.50.199). Bên ngoài vào qua **http://27.72.100.88:5545** (FortiGate VIP 5545 → router ASUS → máy chủ :4000).
- `CHAY-APP.bat` → `scripts/windows/cai-dat-va-chay.ps1`: tự npm install, build frontend, **chạy migrate**, khởi động server.
- Đăng nhập mặc định khi cài: admin / Admin@123 (anh có thể đã đổi). Đặt lại: `cong-cu/DAT-LAI-MAT-KHAU-APP.bat`.

## 3. Quy trình cập nhật code (deploy) đang dùng
1. Sửa và test trên bản cloud; `npm run lint` + `npm test` (cần TEST_DATABASE_URL) phải qua hết (hiện 105 bài).
2. Build frontend, rồi `rm -rf backend/public && cp -r frontend/dist backend/public`.
3. Zip các file đã đổi, ghi vào `D:\CODER\amaccao-baocao_2\<ten>.zip`, giải nén bằng python vào `amaccao-baocao/`.
4. Ghi thêm 1 mục vào `docs/GHI-CHU-DU-AN.md`. Anh đẩy lên GitHub bằng `cong-cu/DAY-LEN-GITHUB.bat`.
5. Báo anh: tắt các tiến trình **Node.js JavaScript Runtime** trong Task Manager → chạy **CHAY-APP.bat** → **Ctrl+F5** → xóa file zip. (Chỉ đổi giao diện thì chỉ cần Ctrl+F5.)
- Lưu ý: bản cloud có thể mất khi hết phiên. Phiên mới nên lấy code từ thư mục trên máy anh làm gốc.
- Máy anh không cho xóa file qua Claude, nên phải nhắc anh tự xóa zip.

## 4. Các module chính đã có
- Bảng tin, Tin nhắn, Work+ (công việc, dự án, hợp đồng, **Báo cáo tài chính / dashboard**), Nhân sự (HRM kiểu Base, đồng bộ Fastwork), Office (văn thư), Tài sản (cho mượn – trả, chụp tem bằng AI), Công nợ phải trả (NCC, ĐNTT theo mẫu Excel, hóa đơn từ Gmail), Theo dõi tài khoản AI, **Bán hàng**.
- Phân quyền: app (bảng apps / app_members) + quyền chức năng (`backend/src/lib/perm.js` MODULES, basePerm, quyền riêng `users.module_perms`).

## 5. Việc làm gần đây (phiên 26/11/2026)
- **Kết nối AI nhiều hãng** (migration 047, `lib/ai.js`): Gemini / OpenAI / Claude / DeepSeek / tùy chỉnh; nhiều khóa, ưu tiên theo thứ tự, tự chuyển khóa khi hết lượt; đo lượt + token, hạn mức tự đặt. UI: Quản trị → Cấu hình → Kết nối AI.
- **Hóa đơn AI** (048): tích chọn để xuất bảng kê, AI đọc hóa đơn khi tải lên, cột "Hóa đơn" xem / in / đính kèm file, gõ tay người dùng.
- **AI trong Công nợ** (`lib/aiDoc.js`, `lib/aiAsk.js`): đọc phiếu ĐNTT / hóa đơn không XML / thông tin NCC; nút Hỏi AI. **Báo cáo tài chính**: nút Hỏi AI trên dashboard.
- **Module Bán hàng** (049, `routes/sales.js`, `lib/salesImport.js`, `pages/Sales.jsx`): nhập "Bảng kê hóa đơn bán hàng" (.xml / .xlsx / .xls, nhận cột theo tên, bắt buộc có "Ngày ct" và "Mã khách"); nhập lại cùng khoảng ngày thì thay dữ liệu cũ. Lọc **Tên khách** + **Mã khách** (2 ô, tự điền lẫn nhau), mặt hàng, NVBH, kho, nhóm SP. 3 kiểu xem: theo khách / theo đơn / từng dòng. Xuất Excel. AI: Hỏi AI, Cảnh báo bất thường, Tóm tắt cho lãnh đạo, AI nhận xét khách. Quyền `sales`: view / import / export / cost / delete. Đã thử với file Vonta 06/10–05/11/2026: 3.129 dòng, 34 khách, 217 đơn, phải thu 9.827.125.534.
- **Office ban hành lên Bảng tin** (050): văn thư "Đề nghị ban hành", người duyệt (admin / Ban TGĐ / quản trị Bảng tin) "Duyệt & đăng" hoặc "Trả lại"; bài kèm file, chọn người xem, ghim, yêu cầu xác nhận đã đọc.
- Sửa lỗi "Dữ liệu bị trùng" khi tạo tài khoản: nay báo rõ trùng tên đăng nhập / mã NV với ai; bấm Lưu lại không tạo trùng.

## 6. Việc còn treo / có thể làm tiếp
- Bán hàng: khi anh gửi file mẫu của công ty khác (MISA, Bravo… tên cột khác) thì thêm tên cột tương ứng vào `COLS` trong `lib/salesImport.js`.
- Design V2 cho 4 dashboard còn lại (Tổng quan nhân sự, Báo cáo nhân sự, Tài chính, Công nợ): anh chưa duyệt.
- Thêm mẫu cho bộ dashboard (gallery): chỉ mới đề xuất.
- Cloudflare / DNS: chờ anh quyết định.
- Nhắc anh xóa các file zip cũ trong `D:\CODER\amaccao-baocao_2`.

## 7. Câu mở đầu gợi ý cho phiên chat mới
> "Đây là dự án AMACCAO FLOW của anh. Đọc file BAN-GIAO-AMACCAO-FLOW.md và amaccao-baocao/docs/GHI-CHU-DU-AN.md trong thư mục D:\CODER\amaccao-baocao_2 rồi làm tiếp cho anh: …"
