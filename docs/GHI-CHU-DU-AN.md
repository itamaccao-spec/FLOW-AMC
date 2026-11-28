# GHI CHÚ DỰ ÁN – AMACCAO FLOW (bảng tin + báo cáo công việc + nhân sự + công nợ + Office)

> Đọc file này trước khi làm tiếp. Cập nhật lần cuối: 19/11/2026 (thêm Cài đặt giao diện, icon lucide, Bảng tin nội bộ).
> Luôn trả lời anh Henry bằng tiếng Việt. Anh tiết kiệm token: trả lời gọn, chỉ đọc đoạn file cần sửa.

## 1. Cách làm việc (quy trình đã thống nhất)
- Code gốc trên máy anh: `D:\CODER\amaccao-baocao_2\amaccao-baocao` (backend/ + frontend/).
- Anh chạy **CHAY-APP.bat**: tự `npm install` backend khi package.json mới hơn, tự install + build frontend khi src đổi, chạy migrate, khởi động server (cổng 4000).
- Cách triển khai bản sửa: sửa code → build frontend → copy `frontend/dist/*` vào `backend/public/` → đóng gói zip các file đã đổi → chép zip vào `D:\CODER\amaccao-baocao_2\` → giải nén đè bằng python (`zipfile`, ghi từng file; `unzip -o` bị lỗi vì không xóa được file cũ) → anh chạy lại CHAY-APP.bat.
- Claude **không xóa được file** trên máy anh → nhắc anh tự xóa file zip thừa ở `D:\CODER\amaccao-baocao_2`.
- Fastwork / Base: chỉ xem, không sửa, không tự kéo dữ liệu cá nhân hàng loạt (anh tự xuất file rồi import).
- Mạng: cdn.sheetjs.com bị chặn → dùng gói `xlsx` alias `npm:@e965/xlsx@0.20.3`.

## 2. Công nghệ
- Backend: Node + Express + PostgreSQL (pg), zod v4 (`z.record(z.string(), X)`, object mặc định dùng `.prefault({})`), ExcelJS, xlsx, adm-zip (docx), tesseract (OCR).
- Frontend: React + Vite + react-router, recharts, pdfjs-dist. UI dùng chung trong `components/ui.jsx` (Modal, Field, useFetch, Stat, Badge, MoneyInput, UserMultiSelect, ViewSwitch, fileToBase64, useToast, Loading, Empty). API: `api, qs, download, blobUrl` trong `api.js`.
- Route trang ở `frontend/src/main.jsx`; menu trái ở `components/Layout.jsx` (nhóm thu gọn, kiểm quyền `has(app)`, cờ `HRM_MGR`). Màu chủ đạo xanh navy #302e6d + logo AMACCAO.
- Phân quyền: `requireAuth` + `requireApp(code)`; `lib/perm.js` (`can`, `scopeSql`, `inScope`, phạm vi theo công ty/phòng ban: scope_company_ids / scope_department_ids). Kiểu Base Account (apps, app_members, user_groups, user_scopes).
- Cài đặt chung: bảng `settings` (key/value) + `getSettings` có cache, `clearSettingsCache`.
- Import hàng loạt: mỗi dòng 1 `SAVEPOINT`, cắt chuỗi theo độ dài cột, kiểm ngày hợp lệ, trả `done.errors`.

## 3. Các module đã có
| Module | Backend | Frontend |
|---|---|---|
| Báo cáo công việc, biểu mẫu, phòng ban | reports, reportForms, deptReports, dashboard, workload | MyReports, ReportForm(s), DeptReports… |
| Công việc / dự án (kiểu Base Work, lặp lại, nhóm, bài đăng) | tasks, projects, workx | Tasks, Projects, WorkExtra |
| Công nợ: nhà cung cấp, đề nghị thanh toán, mẫu ĐNTT, hóa đơn PDF, Gmail | payables (+ lib dntt, einvoice, pdfInvoice, gmailSync) | Payables, Suppliers, DnttTemplates |
| Nhân sự: hồ sơ, mã NV = số CCCD, trường tùy chỉnh ẩn/thêm, import/export kiểu Fastwork (tự gán/tạo công ty), xóa hàng loạt, scan OCR hồ sơ (1 hoặc nhiều) | hrm, hrx (+ fastwork, profileParse, purgeUsers) | Hrm, HrScan, HrModules |
| Hợp đồng LĐ + tạo HĐ hàng loạt từ mẫu Word/Excel | contractGen (+ lib docFill) | Contracts, ContractBatch |
| Chấm công (import file, khớp theo tên) + Bảng lương (thuế TNCN cấu hình được) | payroll (mount trước hrx/hrm) | Payroll |
| **Báo cáo nhân sự** – 5 dashboard, cấu hình được, bấm ra danh sách | hrDash (`/api/hrm/dash`: /data, /list, /config) | HrDashboard (`/hrm/reports`) |
| Office: công văn đi/đến, thông báo, quyết định, mẫu, sổ công văn theo công ty (khớp file "CÔNG VĂN ĐI 2026.xls"), thống kê tuần/tháng/năm | office | Office |
| **Bảng tin nội bộ** (trang chủ `/`, kiểu Facebook): đăng Tin tức / Thông báo / Quyết định / Sự kiện / Chúc mừng kèm ảnh, video, tài liệu; chọn người xem (toàn tập đoàn / công ty / phòng ban); ghim; yêu cầu "Đã đọc & nắm rõ" + xem ai đã đọc/chưa đọc, xuất CSV; cảm xúc, bình luận; chuông thông báo; cột phải: văn bản cần xác nhận, việc của tôi, sinh nhật | feed (`/api/feed`, bảng feed_posts/feed_media/feed_reactions/feed_comments/feed_reads; app `feed`) | Feed (`/`); trang Tổng quan cũ chuyển sang `/overview` |
| **Work+** (`/workplus`, kiểu Base Wework): thanh bên Việc của tôi / Việc tôi giao / Theo dõi / Nhân viên của tôi / WhatsApp / Báo cáo; dự án & phòng ban chia theo **Nhóm** (cột `projects.block`) hoặc **Công ty**; tạo dự án / phòng ban; xem danh sách hoặc Kanban | workplus (`/api/workplus/overview`) + dùng lại `/api/tasks`, `/api/projects` | pages/WorkPlus.jsx (dùng lại TaskFormModal có `defaults`, TaskTable, Kanban, ProjectModal có `kind`) |
| **Hợp đồng mua / bán** trong Work+ (`view=contracts`): mẫu (dán chữ có `{{truong}}` hoặc file Word có `{{truong}}`), tự trộn thông tin công ty mình (Quản trị → Công ty: đại diện, chức vụ, ĐT, tài khoản, ngân hàng) + đối tác (tìm từ Nhà cung cấp / HĐ trước) + giá trị, VAT, bằng chữ, điều khoản; người tham gia (chỉ xem / góp ý / sửa); góp ý trích đoạn; gửi review → trình duyệt theo quy trình nhiều cấp tuỳ biến (chụp các bước lúc trình) → đã duyệt → đã ký; lịch sử + xem lại từng phiên bản; tải Word / in / tải lên bản Word đã sửa | bizContracts (`/api/biz-contracts`; bảng biz_contract_templates / biz_approval_flows / biz_contracts / biz_contract_members / biz_contract_comments / biz_contract_events); quyền module `biz_contract` (view/create/edit/delete/manage) trong perm.js | pages/BizContracts.jsx (dùng trong WorkPlus.jsx) |
| **WhatsApp → công việc**: (1) nhập file "Xuất đoạn chat" (.txt/.zip) → lọc tin có @tên / @SĐT / gọi đủ họ tên / từ khoá giao việc → hộp tin riêng từng người → 1 bấm tạo công việc; (2) WhatsApp Cloud API (Meta) webhook cho số WhatsApp Business của công ty; (3) **Claude in Chrome** đọc web.whatsapp.com của chính người dùng (lọc theo tên / SĐT trong hồ sơ WhatsApp) rồi gọi `POST /api/workplus/wa/ingest` từ tab AMACCAO FLOW đã đăng nhập (nguồn 'chrome'); lọc hộp tin theo người gửi / nhóm / nội dung (`/wa/facets`); **2 mục**: `category='me'` (nhắc đến tôi / nhắn cho tôi: kind mention/direct) và `category='group'` (thông báo từ các nhóm: kind group + có từ khoá thông báo hoặc tin dài) | workplus (`/api/workplus/wa/*`, bảng `wa_messages`, settings `wa_profile:<uid>`, `wa_cloud`; webhook `/api/workplus/wa/webhook` kiểm `X-Hub-Signature-256`, raw body) | WorkPlus.jsx (mục WhatsApp, Cài đặt) |
| **Chat nội bộ** kiểu Messenger: 1-1 và nhóm, gửi ảnh/video/tệp (dán ảnh Ctrl+V), đã xem, đang soạn, thu hồi tin, cửa sổ chat góc phải tự bật khi có tin mới, số chưa đọc trên nút tin nhắn + tiêu đề tab | chat (`/api/chat`; bảng chat_conversations/chat_members/chat_messages; thời gian thực bằng SSE `/api/chat/stream?t=` mã ký 6h; tệp ở `uploads/chat`) | components/Chat.jsx (ChatProvider, MessengerButton, ChatDock, Conversation), pages/Messenger.jsx (`/chat`) |
| **Ghim ứng dụng** (cả nhóm menu, vd Công nợ, Nhân sự) lên mục "Ứng dụng đã ghim" đầu menu, lưu theo tài khoản (pins dạng `group:<tên nhóm>`) | auth (`GET/PUT /api/auth/pins`, cột users.ui_pins) | Layout.jsx (nút ghim ở tiêu đề nhóm, hiện khi rê chuột) |
| **Cài đặt giao diện** theo tài khoản (màu chủ đạo, màu chữ + cảnh báo tương phản, dải màu 2–3 màu cho sidebar/header/nền, hình nền mẫu hoặc tải lên + độ mờ/lớp phủ, xem trước trực tiếp, khôi phục mặc định) | auth (`GET/PUT /api/auth/theme`, cột `users.ui_theme` jsonb) | Appearance (`/settings/appearance`, nút 🎨 trên thanh trên) |
| Quản trị: người dùng, tổ chức, cài đặt, tài khoản kiểu Base, kiểm tra bảo mật + health check + log lỗi server | account, org, security (+ securityScan, healthCheck) | Admin*, Account, AdminSecurity |

Migrations: `backend/migrations/001…029` (029 = hợp đồng mua/bán). Thêm mới thì đánh số 030 trở đi.

### Bảng tin – lưu tệp
- Ảnh/video/tệp lưu **trên đĩa** ở `backend/uploads/feed/` (bảng tin) và `backend/uploads/chat/` (chat) (không lưu trong DB vì video lớn). Đổi chỗ bằng biến môi trường `UPLOAD_DIR`. **Cần sao lưu thư mục này cùng DB.**
- Tải lên: `POST /api/feed/upload` nhận luồng nhị phân (header `X-File-Name`), giới hạn ảnh 20MB, tài liệu 50MB, video 500MB (`FEED_VIDEO_MB`). Ảnh lớn được nén ở trình duyệt (≤2560px).
- Xem ảnh/video qua link có chữ ký HMAC hết hạn sau ~12h (`/api/feed/media/:id?e=&s=`) vì thẻ <img>/<video> không gửi token. Router feed mount TRƯỚC router `/api` chung (router đó có requireAuth cho mọi đường dẫn).
- SSE chạy trong 1 tiến trình Node (bộ nhớ). Nếu sau này chạy nhiều tiến trình / nhiều máy chủ thì cần chuyển sang Redis pub/sub hoặc PostgreSQL LISTEN/NOTIFY. Nếu đặt sau proxy (Nginx/IIS) phải tắt buffering cho `/api/chat/stream`.
- Quyền đăng bài: admin, Ban TGĐ (group_director), hoặc quản trị viên ứng dụng "Bảng tin nội bộ" (Tài khoản & phân quyền). Mọi người xem/bình luận/thả cảm xúc theo phạm vi.

### WhatsApp – lưu ý
- KHÔNG dùng thư viện không chính thức (whatsapp-web.js, Baileys…) để đọc nhóm cá nhân: vi phạm điều khoản WhatsApp, dễ bị khoá số.
- Cloud API chính thức chỉ nhận tin gửi tới số Business của công ty; Groups API của Meta chỉ cho nhóm do số Business tạo (tối đa 8 người, cần tài khoản doanh nghiệp chính thức) → đường chính hiện nay là nhập file xuất đoạn chat.
- Máy chủ cần HTTPS công khai thì webhook mới chạy.
- Lịch tự động "Đồng bộ tin WhatsApp vào Work+" (Claude in Chrome) hiện đang **TẮT** theo yêu cầu anh Henry (20/11/2026).

### Giao diện / CSS variables
- `frontend/src/theme.js`: `DEFAULT_THEME`, `applyTheme(t)` đặt biến lên `<html>`; `themeVars`, `contrastWarnings` (WCAG 4.5:1 chữ chính, 3:1 chữ phụ).
- Biến dùng toàn app (định nghĩa cuối `styles.css`): `--primary`, `--primary-600`, `--primary-50`, `--text`, `--muted`, `--sidebar-bg/-text/-strong/-hover/-active`, `--topbar-bg/-text/-strong`, `--app-bg`, `--app-img`, `--app-blur`, `--app-overlay`; class `has-app-bg` trên `<html>` khi có ảnh/dải nền (tiêu đề trang + tabs có nền mờ).
- **Chính tả:** đặt dấu kiểu *hóa, xóa, hủy, tùy, khóa, khỏe, lũy* (KHÔNG dùng hoá/xoá/huỷ). Viết hoa theo NĐ 30/2020: chỉ hoa chữ đầu của tên riêng/loại hình tổ chức – *Tập đoàn AMACCAO, Công ty Cổ phần…, Ban Giám đốc*; nhãn giao diện viết hoa chữ đầu câu (*Danh sách nhân sự*, không *Danh Sách Nhân Sự*). Không sửa chữ trong dữ liệu người dùng / file mẫu (vd tiêu đề cột "Người Soạn" của sổ công văn). Thanh trên: TẬP ĐOÀN + chữ AMACCAO màu logo (AMA, AO xanh #302e6d; CC đỏ #d4382c).
- **Icon:** dùng bộ `lucide-react` qua `components/Icon.jsx` → `<I n="trash" />` (tên ngắn trong MAP; thêm icon mới thì import + thêm vào MAP). Không dùng emoji/ký tự (🗑 ⤓ ⚙ …) làm icon nữa. Menu trái: `icon: 'tên'` trong Layout.jsx.
- **Màu mới phải dùng biến CSS, không viết cứng #302e6d.** Biểu đồ recharts không đọc được var() → lấy bằng `getComputedStyle` (xem HrDashboard).
- `auth.jsx` tải theme sau đăng nhập, cung cấp `theme`, `setTheme`; đăng xuất trả về mặc định.
- Ảnh mẫu ở `frontend/public/bg/mau-1..5.jpg`; ảnh tải lên được nén ≤1920px, lưu dạng data URL (backend chỉ nhận `/bg/*.jpg` hoặc `data:image/(png|jpeg|webp);base64` để chống chèn CSS).

## 4. Test & chạy thử (trên cloud)
- `cd backend && npm test` → hiện **73 test pass** (thỉnh thoảng 1 test chập chờn, chạy lại là qua).
- Postgres trên cloud hay tắt: `service postgresql start; sleep 3`.
- Dựng lại DB test: `su postgres -c "dropdb workreport; createdb workreport"` → `node scripts/migrate.js` → `node scripts/seed.js --demo` → `node scripts/import-companies.js`.
- Smoke Playwright: `PORT=4055 REMINDERS=off node src/index.js`, đăng nhập admin / Admin@123, script đặt ở /tmp, chạy với `NODE_PATH=$(npm root -g)`.

## 5. Lỗi từng gặp – nhớ để tránh
- zod v4: `z.record` cần 2 tham số; default object phải `.prefault({})`.
- SQL "inconsistent types" → ép kiểu `$1::varchar`.
- pg "bind message supplies N parameters" → chỉ push tham số khi điều kiện thực sự dùng (hàm lazy).
- Import lỗi máy chủ → SAVEPOINT từng dòng.
- Scan OCR: tên viết hoa dùng làm fallback họ tên; phòng ban chỉ nhận khi bắt đầu bằng Phòng/Ban/Bộ phận.
- API loại hợp đồng trả `{items}`.
- Recharts: cột giá trị 0 không click được (bình thường).

## 6. Việc còn dang dở / đề xuất
- ~~Nâng react-router lên v7~~ – đã làm 26/11/2026.
- Bảng thuế TNCN mặc định (≤10tr 5%, 10–30tr 10%, 30–60tr 20%, 60–100tr 30%, >100tr 35%; giảm trừ 15,5tr/6,2tr; trần BH 46,8tr) – cần kế toán xác nhận.
- Dữ liệu hồ sơ thiếu ngày sinh/học vấn → dashboard tuổi/trình độ chưa có số.

## 7. Truy cập từ Internet (mở 20/11/2026)
- Địa chỉ ngoài: **http://27.72.100.88:5545** (IP wan1 – PPPoE ppp3, Viettel). Trong mạng sau router ASUS dùng http://192.168.50.199:4000.
- Đường đi: Internet → FortiGate VIP `VIP-AMACCAO-FLOW` (27.72.100.88:5545 → 192.168.1.107:5545) → router ASUS RT-AX53U (WAN 192.168.1.107, Port Forwarding 5545 → 192.168.50.199:4000) → máy chủ.
- FortiGate: policy 29 `WAN-to-AMACCAO-FLOW` (virtual-wan-link → LAN, nguồn GEO-VIETNAM, sẽ đổi sang nhóm whitelist `WL-AMACCAO-FLOW`); policy 30 `LAN-to-AMACCAO-FLOW-hairpin` (LAN → LAN, NAT) cho máy dải 192.168.1.x dùng IP public. Máy sau router ASUS KHÔNG dùng được IP public (nguồn = đích 192.168.1.107).
- Máy chủ Windows: rule tường lửa "AMACCAO FLOW 4000"; đã tắt ngủ/ngủ đông khi cắm điện.
- Còn nên làm: đổi mật khẩu admin, whitelist IP, chuyển sang HTTPS (Cloudflare Tunnel), Task Scheduler tự chạy CHAY-APP khi khởi động, sao lưu DB + backend\uploads.

## 8. Bảo mật đăng nhập & chống tấn công (migration 030)
- Sai mật khẩu/mã 2FA 5 lần → khóa 15 phút; bị khóa lần 3 liên tiếp → khóa đến khi quản trị mở (Tài khoản & phân quyền → tab "Đang bị khóa" → Mở khóa).
- (ĐÃ TẮT mặc định, bật lại bằng .env MFA_ROLES=admin) Admin xác thực 2 lớp TOTP (Google/Microsoft Authenticator). Lần đầu đăng nhập quét QR. Mất điện thoại: admin khác bấm "Đặt lại 2FA", hoặc chạy `DAT-LAI-MAT-KHAU-APP.bat` trên máy chủ (đặt lại mật khẩu + mở khóa + tùy chọn xóa 2FA). Thêm vai trò bắt buộc 2FA: `.env` `MFA_ROLES=admin,group_director`.
- Chống dồn dập (src/lib/guard.js): 600 request/phút/IP (`RATE_API_PER_MIN`), 20 lần đăng nhập/10 phút/IP (`RATE_LOGIN_PER_10MIN`); vượt gấp 3 → chặn IP 15 phút (`RATE_BAN_MIN`), ghi vào Nhật ký lỗi. `RATE_WHITELIST` mặc định 127.0.0.1.
- Không tin X-Forwarded-For (chặn giả IP). Chỉ đặt `TRUST_PROXY=1` khi chạy sau Cloudflare Tunnel / reverse proxy.
- Chống Slowloris: headersTimeout 20s, keepAlive 10s. Mật khẩu mới tối thiểu 8 ký tự.
- DDoS băng thông lớn phải chặn ở FortiGate (DoS policy), ứng dụng chỉ chặn phần lọt vào.

## 9. Sao lưu & khôi phục
- `SAO-LUU-NGAY.bat`: sao lưu ngay → `D:\BACKUP-AMACCAO-FLOW\yyyy-MM-dd_HHmm\` gồm `database.dump` (pg_dump), `uploads.zip`, `source.zip` (mã nguồn + .env, không node_modules). Giữ 30 ngày. Nhật ký: `nhat-ky-sao-luu.txt`.
- `DAT-LICH-SAO-LUU.bat` (Run as administrator): Task Scheduler chạy 23:30 hằng ngày dưới tài khoản SYSTEM.
- Bản sao thứ 2 (ổ khác/NAS): sửa `$CopyTo` đầu file `sao-luu.ps1`. Thư mục mạng cần quyền ghi cho tài khoản máy chủ (SYSTEM = <TÊN-MÁY>$).
- `KHOI-PHUC.bat`: chọn bản → tự sao lưu hiện trạng vào `truoc-khi-khoi-phuc` → pg_restore --clean + giải nén uploads. Tắt app trước khi khôi phục.
- `source.zip` chứa `.env` (mật khẩu CSDL, JWT_SECRET): giữ thư mục backup kín.

## 10. Giao diện điện thoại (Android / iOS)
- Khối CSS cuối `styles.css` ("Điện thoại"): ≤760px → page-head xếp dọc, tab/seg vuốt ngang, bảng cuộn ngang (td min 92px), modal kiểu bottom-sheet, input 16px (iOS không tự zoom), safe-area (tai thỏ), 100dvh.
- Lớp `.m-stack`: lưới nhiều cột tự thành 1 cột trên điện thoại. Lưới auto-fit dùng `minmax(min(Npx, 100%), 1fr)` để không tràn.
- PWA: `manifest.webmanifest`, icon-180/192/512 → "Thêm vào màn hình chính" chạy như app.

## 11. Chạy nền khi bật máy
- `CAI-TU-KHOI-DONG.bat` (Run as administrator): Task Scheduler "AMACCAO FLOW - Chay nen" (SYSTEM, khi khởi động +1 phút) chạy `chay-nen.ps1`: bật PostgreSQL → migrate → `node src\index.js`, app dừng thì 15 giây sau tự chạy lại. Tạo file đánh dấu `.chay-nen`.
- Log: `logs\chay-nen.log`, `logs\app-<ngày>.log` / `.loi.log`, `logs\migrate*.log`; giữ 14 ngày. `XEM-LOG.bat` mở log mới nhất.
- Cập nhật code: vẫn chạy `CHAY-APP.bat` (tự xin quyền admin khi có `.chay-nen`) → cài thư viện/migrate/build → tắt node cũ → trình chạy nền bật lại bản mới, không giữ cửa sổ.
- `GO-TU-KHOI-DONG.bat`: gỡ chạy nền, quay về kiểu giữ cửa sổ CHAY-APP.

## 12. Gmail cá nhân để đồng bộ hóa đơn (migration 031)
- Mỗi người: Tài khoản của tôi → "Kết nối Gmail của tôi": nhập Gmail + Mật khẩu ứng dụng 16 ký tự → app thử đăng nhập IMAP rồi mới lưu. Bảng `user_mail_accounts`, mật khẩu mã hóa AES-256-GCM (`src/lib/secretBox.js`, khóa = MAIL_SECRET_KEY hoặc suy từ JWT_SECRET → đổi JWT_SECRET thì mọi người phải kết nối lại).
- API: GET/PUT/DELETE /api/auth/gmail, POST /api/auth/gmail/test.
- Công nợ → Đồng bộ hóa đơn từ Gmail: người dùng thường CHỈ đồng bộ Gmail của chính họ; hộp thư chung (.env GMAIL_USER) chỉ tài khoản vai trò admin thấy và dùng được (API trả 403 với người khác). `gmail_sync_log` ghi thêm mailbox + user_id; nhật ký công nợ ghi rõ hộp thư. Mỗi hộp thư khóa riêng, nhiều người đồng bộ song song được.

## 13. Bổ sung HRM so với Base HRM (migration 032)
- Đã đối chiếu menu/cài đặt/hồ sơ của hrm.base.vn (chỉ xem cấu trúc): phần lớn đã có tương đương.
- Thêm: trang **Mã chấm công** (/hrm/timesheet-codes, sửa inline, chống trùng mã trong cùng văn phòng; import file công tự ghép theo mã này);
  tab **Lương** trong hồ sơ (phiếu lương theo kỳ; bản thân chỉ thấy kỳ đã chốt); **Dữ liệu hoạt động** (/hrm/activity, bảng hrm_activity, middleware src/lib/hrmActivity.js ghi mọi POST/PUT/DELETE thành công dưới /api/hrm);
  loại giấy tờ mặc định "Hồ sơ xin việc".
- Chưa làm (Base có): view danh sách tự lưu ("Thêm view"), chữ ký điện tử hợp đồng, nhiều giai đoạn làm việc trong 1 hồ sơ (tái tuyển), Client/ứng dụng chấm công, Kết nối ứng dụng.

## 14. Work+ theo Base Wework + Base Workflow (migration 033)
- Công việc: `result` (kết quả, file kết quả = task_attachments.kind='result'), `estimate_hours`, `important` (Eisenhower: khẩn cấp = ưu tiên high/urgent), `custom` (trường tùy chỉnh dự án), phụ thuộc `task_deps` (chống vòng lặp), `goal_id`.
  API mới: PUT /tasks/:id/result, POST /tasks/bulk (status/assignee/due_date/priority/group/goal/important/label/delete), GET /tasks/export, POST /tasks/import (preview|commit).
- Dự án: `projects.settings` (review_enabled, fail_enabled, require_due, require_description, require_result, lock_done, custom_fields, default_view) + `color`; PUT /projects/:id/settings.
  Mục tiêu `project_goals` (tiến độ = trung bình trọng số công việc gắn mục tiêu); GET/POST /projects/:id/goals, PUT/DELETE /projects/goals/:gid. Báo cáo GET /projects/:id/report.
  Trang dự án: tab Mục tiêu / Báo cáo / Tùy chỉnh; xem Danh sách / Kanban / Gantt / Lịch; chọn nhiều → tác vụ hàng loạt; Nhập/Xuất Excel (src/pages/ProjectExtra.jsx).
- Quy trình (src/routes/workflows.js, /api/workflows; giao diện src/pages/Workflows.jsx, Work+ → Quy trình = /workplus?view=flow&p=&j=):
  bảng wf_processes (fields, manager_ids, member_ids), wf_stages (assignee_ids, assign_mode pick|first|creator, duration_hours, fields, require_note), wf_jobs, wf_events.
  Hành động: next (hoàn thành bước, bước cuối = xong), back (trả lại, bắt buộc lý do), move (quản trị), assign, fail, cancel, reopen, comment, update, follow. Báo cáo /workflows/:id/report.

## 15. Quy trình rẽ nhánh, tệp, email, Gantt phụ thuộc, dashboard (migration 034)
- 12 quy trình chuyển từ Base Workflow (bước + trường, mô tả "Chuyển từ Base Workflow"); người phụ trách từng bước cần gán lại trong Thiết kế. Trường "select" chưa biết lựa chọn → nhập chữ; bảng kê (input-table) → đoạn văn.
- wf_stages.routes: nút lựa chọn {label,to} (người xử lý bấm Duyệt/Từ chối) hoặc điều kiện {field,op,value,to} (tự rẽ). to = id bước | 'done' | 'fail'. API nhận 's:<thứ tự>' khi lưu thiết kế.
- Trường kiểu 'file' (bảng wf_files, GET/DELETE /api/workflows/files/:id); gửi tệp kèm tạo nhiệm vụ / act bằng `files: { key: [{name, content(base64)}] }`.
- Email: src/lib/mailer.js (nodemailer). Dùng SMTP_* hoặc GMAIL_USER/GMAIL_APP_PASSWORD trong .env; APP_URL cho đường dẫn (mặc định http://27.72.100.88:5545); MAIL_NOTIFY=off để tắt. Mỗi người chọn ở Tài khoản của tôi (users.email_notify: important|all|off). Gửi kèm mọi notify().
- Gantt: vẽ mũi tên phụ thuộc, việc sau bắt đầu trước khi việc trước xong → viền đỏ.
- Báo cáo dự án: "Tùy chọn hiển thị" bật/tắt, sắp xếp ô (localStorage amc_prj_dash).
- Đăng nhập: ô "Ghi nhớ đăng nhập" → token 30 ngày (JWT_REMEMBER_EXPIRES_IN), nhớ tên đăng nhập (localStorage amc_remember_user); không tick → 12 giờ. Mật khẩu do trình duyệt tự lưu (autocomplete username/current-password).

## Báo cáo tài chính (Work+) – 23/11/2026
- Menu Work+ → "Báo cáo tài chính" (/workplus?view=finance). Quyền mới `fin_report` (Xem / Nộp / Xóa / Quản lý mẫu) trong Nhóm quyền; mặc định GĐ công ty xem+nộp công ty mình, Ban TGĐ xem+nộp toàn tập đoàn + quản lý mẫu, admin toàn quyền.
- Migration 035: fin_templates (16 mẫu: 13 sheet từ "Danh mục mẫu báo cáo 22.06.2026" + B01/B02/B03 chuẩn), fin_submissions (mẫu × công ty × kỳ, nộp lại = ghi đè, lưu file gốc).
- Nộp: Excel theo mẫu BMAMC, Excel xuất Fast/Bravo/MISA (B01/B02/B03 tự khớp theo mã số), PDF có chữ của BCTC. Tự nhận dạng sheet → mẫu (lib/finParse.js).
- Dashboard: KPI, KH vs TH, so sánh đơn vị, xu hướng, bảng tô màu %, công nợ tuổi nợ (donut, top 10, nợ quá hạn/nợ xấu), chỉ số BCTC (biên LN, thanh toán, nợ/VCSH). In/PDF bằng nút In.
- Theo dõi nộp: đúng hạn / trễ / chưa nộp theo hạn (cuối kỳ + n ngày); chọn "Đơn vị phải nộp" trong từng mẫu.
- Mẫu báo cáo: tạo mẫu mới từ file Excel, tải mẫu Excel trống cho đơn vị.
- 23/11/2026 – Dashboard tài chính thông minh (tab "Dashboard"): migration 036 fin_dashboards (riêng / chung). Tùy chọn chỉ số: thẻ KPI, so sánh đơn vị, xếp hạng, xu hướng, cơ cấu, tròn, bảng; kéo thả, đổi độ rộng; gợi ý nhanh 22 chỉ số; cảnh báo & nhận xét tự động; lọc Hợp nhất / đơn vị, "số liệu đến tháng". Dashboard chung mẫu: "Tổng quan tài chính tập đoàn". Trang FinDashboard.jsx.
- 23/11/2026 – Đọc file kế toán thực tế: sửa finParse (tiêu đề gộp ô của Fast, dòng đánh số 1 2 3, mã số có khoảng trắng / dạng 21BA1, cấp dòng A > I > 1 > 1.1, tự đọc kỳ "đến ngày …/Quý …" trong file và tên file). B02 khớp theo mã + tên chỉ tiêu (tránh nhầm KQKD quản trị). Migration 037: mẫu KQKD_TH1 (KQKD quản trị) và BC-TSCD (tài sản cố định). Nộp báo cáo: mỗi sheet tự chọn kỳ riêng.
- 23/11/2026 – Migration 038: thêm cột fin_templates.company_ids cho máy đã chạy bản 035 cũ (lỗi máy chủ ở Dashboard / Mẫu báo cáo). Nộp báo cáo: thêm nhanh công ty / chi nhánh mới (POST /fin-reports/companies), tự nhận đơn vị nộp từ tên công ty in trên file.
- 23/11/2026 – Lũy kế ↔ trong kỳ (migration 039): mẫu có accumulate='flow' (B02, B03, KQKD_TH1) + default_basis; mỗi bản nộp lưu basis (ytd/period) đọc từ "Từ ngày 01/01…" trong file. /data?view=ytd|period tự trừ / cộng dồn với kỳ liền trước của cùng công ty (thiếu kỳ trước → báo "chưa tính được"). Nút Lũy kế / Trong kỳ ở Phân tích theo mẫu và Dashboard.
- 23/11/2026 – Phân tích theo mẫu: nút "Thêm báo cáo từ file" (người quản lý mẫu) → POST /fin-reports/upload/new-template tạo mẫu mới từ sheet + lưu số liệu luôn. Khớp mẫu: dòng phải cùng mã VÀ tên tương tự. Dashboard + Phân tích: dải tên đơn vị đang xem (components/FinBanner.jsx), dãy chọn nhanh công ty, liệt kê đơn vị có số liệu / chưa nộp khi Hợp nhất. % so với kỳ gốc âm không tính.
- 23/11/2026 – Dashboard đẹp (migration 040: fin_dashboards.theme). Loại ô mới: đồng hồ bán nguyệt, thác nước, treemap, phễu, radar, cột chồng / 100%; kiểu vẽ cho từng ô (cột đứng / ngang / đường / miền / cột + đường %, tròn đặc / rỗng / bán nguyệt). 5 bảng màu (AMACCAO, Power BI, Xanh dương, Ấm, Nền tối). Bộ dashboard mẫu 1 cú bấm: CEO, P&L, Công nợ & dòng tiền, Tài sản & nguồn vốn (GALLERY trong FinDashboard.jsx).
- 23/11/2026 – Báo cáo tài chính tối ưu điện thoại: bộ lọc thu gọn (nút 'Bộ lọc & thao tác'), lưới 2 cột (thẻ KPI cạnh nhau, biểu đồ cả hàng), dải đơn vị gọn, cảnh báo hiện 4+3 mục + 'Xem thêm', bảng số liệu cột Chỉ tiêu cố định khi vuốt ngang. Sửa lỗi hàng đo nút chọn đơn vị làm trang bị tràn ngang.
- 23/11/2026 – Dashboard động (migration 041: companies.block, fin_dashboards.company_ids): menu ⋮ trên từng ô đổi nhanh chỉ tiêu / số liệu / so sánh / kiểu biểu đồ (tự lưu nếu có quyền, không thì áp dụng tạm); 'Đơn vị hiển thị' chọn nhóm công ty cho dashboard + xếp khối; hợp nhất theo khối (/data?only=…); nộp file có tên công ty chưa có → tự tạo công ty (company_name, người có quyền thêm công ty).
- 23/11/2026 – Office: 'Soạn văn bản chuẩn NĐ 30' (Quyết định / Công văn / Thông báo). lib/nd30.js: normalize (dán nội dung thô / file Word, PDF → tách thể thức), tidy (dấu câu, viết hoa, căn cứ ;., nơi nhận, ./.), check (lỗi thể thức), buildDocx (A4, lề 20-20-30-15mm, Times New Roman, số trang từ trang 2). API /office/nd30/{defaults,normalize,check,extract,docx,save}. Giao diện pages/OfficeNd30.jsx: form + xem trước A4 + kiểm tra lỗi trực tiếp; lưu vào sổ kèm file Word.

## 2026-11-24 – Dashboard tài chính tương tác (phần 1)
- /fin-reports/data: thêm from/to (khoảng thời gian), cmp=prev|yoy|kỳ (so sánh 2 kỳ), only=ids (nhiều đơn vị), sub_ids (tải file gốc).
- FinDashboard: thanh lọc (3/6/12 tháng, năm nay, năm trước, từ–đến), so sánh kỳ, danh mục chỉ tiêu; bấm biểu đồ → lọc chéo theo đơn vị/kỳ, khoan sâu xuống chỉ tiêu con (có "← Quay lại"), bảng chi tiết (FinDetail), phóng to ⤢ (BigCtx).
- Phân tích theo mẫu: cùng các tương tác (XCtx), phóng to panel.
- FinBanner: chế độ chọn nhiều đơn vị để gộp/so sánh.
- Phần 2 (trang chủ + nhân sự) chờ anh duyệt.

## 2026-11-24 – Dashboard tương tác phần 2 (Tổng quan công việc + Báo cáo nhân sự)
- components/DashKit.jsx: ZoomCard (⤢ phóng to), Chips (chọn nhanh), FilterBar (dải đang lọc), Delta, tiện ích ngày/tháng.
- /api/dashboard: thêm from/to (tối đa 92 ngày), day (ngày chọn), company_id/department_id (luôn trong phạm vi quyền), range{rate, prev}, range_rate theo phòng; /api/dashboard/day-detail (ai đã/chưa nộp).
- Trang Tổng quan công việc: 7/14/30 ngày, tháng này/trước, từ–đến; biểu đồ cột+đường tỷ lệ (bấm ngày), so sánh phòng ban (bấm để lọc), tròn trạng thái đầu việc (bấm → /tasks?status=), bảng ai chưa nộp.
- /api/hrm/dash/data: from/to (YYYY-MM, tối đa 36 tháng), cmp=yoy (cột *_prev). Báo cáo nhân sự: lọc phòng ban, khoảng tháng, so cùng kỳ năm trước, bấm công ty/phòng ban → lọc chéo, bấm tháng quân số → đổi tháng, phóng to.
- Tasks.jsx nhận ?status=&company_id=&department_id= từ URL.

## 2026-11-24 – Giao diện V2 (bước 1: nền tảng + Tổng quan công việc)
- Chế độ sáng/tối toàn app: theme.js (getMode/effMode/setMode, darkVars; lưu localStorage 'ui_mode', mặc định theo máy), nút ☀/🌙 trên thanh trên (Layout ModeToggle), html[data-theme=dark].
- styles.css: khối "THIẾT KẾ V2" cuối file – biến --card/--surface-2/--hover/--chart-*; thẻ KPI, bảng, tab, ô nhập, recharts theo màu giao diện; mọi 'background: #fff' → var(--card).
- DashKit: DashNav (chuyển nhanh Công việc · Nhân sự · Báo cáo nhân sự · Tài chính · Công nợ theo quyền), StickyBar (bộ lọc dính khi cuộn).
- Progress: thanh mảnh + số % bên cạnh; prop rate để tô màu theo mức.
- Còn lại: áp DashNav/StickyBar + tinh chỉnh cho Tổng quan nhân sự, Báo cáo nhân sự, Tài chính, Công nợ (chờ anh duyệt bước 1).

## 2026-11-25 – Giấy đề nghị chuyển khoản
- Mặc định "Thời hạn chậm nhất phải chuyển tiền" = ngày lập + 1 ngày (lập 1 khoản và lập gộp nhiều khoản), vẫn sửa tay được.

## 2026-11-25 – Hóa đơn đính kèm (công nợ)
- gmailSync: saveInvoiceFiles lưu cả PDF + XML vào payable_attachments (khoản mới và khoản trùng còn thiếu file; bỏ trùng theo tên file). refetchFiles: tìm email gốc theo rfc822msgid (payables.source_ref) để lấy lại file.
- Nhập file XML tay cũng lưu XML làm chứng từ.
- API: danh sách trả thêm files[]; POST /payables/gmail/refetch-files {ids}; GET /payables/:id/invoice-view (đọc XML, không có thì dựng từ dữ liệu đã lưu).
- Giao diện: cột "Hóa đơn" cạnh Trạng thái (PDF/XML/Chưa có) → components/InvoiceViewer.jsx (xem PDF, bản xem từ XML, tải PDF/XML, đính kèm tay); dải cảnh báo + nút "Lấy lại file hóa đơn".

## 2026-11-25 – Ô chỉ số tài chính
- KPI hiển thị theo tỷ đồng / triệu đồng (2 số lẻ, quy đổi theo ĐVT báo cáo: đồng, nghìn, triệu, tỷ) + dòng số chính xác đầy đủ bên dưới. Trục biểu đồ: B→tỷ, M→tr.

## 2026-11-25 – ĐNTT từ mẫu Excel: vừa trang + không đè logo
- xlsxPatch: fitToPage (A4, vừa 1 trang ngang), tự đặt vùng in theo khung biểu mẫu (bỏ logo/ghi chú lẻ bên phải), avoidLogo: dời vùng gộp ô tên/địa chỉ công ty (hàng 1-6) sang phải logo, bật xuống dòng, tăng chiều cao hàng.

## 2026-11-25 – Quyền chức năng cấp riêng từng người
- Migration 042: users.module_perms JSONB { module: { action: scope } }; perm.can() cộng thêm quyền này; nạp trong requireAuth.
- /account/users/:id/access trả modules (tự lấy từ MODULES + MODULE_APP, kèm quyền mặc định theo vai trò) và nhận module_perms.
- Màn Phân quyền (Account.jsx ModulePerms): nhóm theo ứng dụng, mỗi thao tác chọn phạm vi cấp thêm; chức năng mới khai báo trong perm.js MODULES tự hiện.

## 2026-11-26 – Ứng dụng Tài sản (quản lý tài sản, thiết bị)
- Migration 043: app 'asset' (mặc định ai cũng vào), asset_categories (10 loại mẫu, prefix mã, kiểu unit/qty), assets, asset_loans, asset_maintenance, asset_audits, asset_audit_items.
- perm.js: module 'asset' (view/create/edit/delete/lend/audit). Mặc định: xem theo phạm vi vai trò; nhân viên thấy tài sản mình giữ / đang mượn. Cấp thêm ở màn Phân quyền (Quyền chức năng → Tài sản) hoặc tick "Quản trị" ứng dụng Tài sản.
- routes/assets.js: danh mục loại, CRUD tài sản (mã tự sinh LT-0001), cho mượn – trả (từng chiếc / số lượng, người ngoài), sửa chữa, kiểm kê (Đủ/Thiếu/Hỏng, khóa & cập nhật trạng thái), tem QR (/assets/labels), Excel xuất/nhập (trùng mã = cập nhật), tổng quan.
- reminders.js: nhắc trả thiết bị trước 1 ngày và khi quá hạn (mỗi ngày 1 lần sau 8h).
- Frontend: pages/Assets.jsx (/assets?tab=..., /assets/:id mở từ QR, /assets/labels?ids=), menu "Tài sản".

## 2026-11-26 – Tài sản: quyền mặc định
- Giám đốc công ty / tập đoàn mặc định được thêm, sửa, cho mượn, kiểm kê tài sản trong phạm vi (xóa: GĐ tập đoàn). Danh sách hiện hướng dẫn khi tài khoản chưa có quyền thêm.

## 2026-11-26 – Ô chọn có tìm kiếm toàn app
- frontend/src/selectSearch.js (cài trong main.jsx): mọi <select> từ 8 lựa chọn mở khung có ô tìm (không dấu, theo từng chữ, phím ↑↓ Enter Esc; điện thoại hiện khung phía trên). Chọn xong phát sự kiện change nên React onChange chạy như thường. Bỏ qua select multiple / disabled / có thuộc tính data-nosearch.

## 2026-11-26 – Tài sản: ghi cho mượn nhanh
- Migration 044: asset_loans.borrower_company_id / borrower_company_name.
- POST /assets/loans: chọn tài sản có sẵn hoặc new_asset (tự thêm vào danh mục, mã tự sinh) rồi ghi mượn; công ty người mượn tự lấy theo nhân viên; người ngoài gõ công ty. GET /assets/loans trả borrower_company, lọc company_id.
- Tab Cho mượn – trả: nút "Ghi cho mượn" (QuickLend), cột Tài sản · Người mượn · Công ty · Ngày mượn · Hẹn trả · Đã trả; dòng quá hạn tô đỏ.

## 2026-11-26 – Sửa ô chọn người mượn
- UserPick bỏ ô gõ riêng (gõ xong không chọn được) – dùng ô chọn có tìm kiếm chung; nút Ghi cho mượn ghi rõ còn thiếu gì; sửa hạn trả nhanh bị lệch 1 ngày do múi giờ.

## 2026-11-26 – Mượn trả: gõ tên người mượn mới, tick đã trả, sửa / xóa
- Người mượn: "Chọn người có sẵn" hoặc "Gõ tên mới" (gợi ý tên đã gõ trước, GET /assets/borrowers, tự điền công ty).
- Danh sách mượn: cột tick "Đã trả" (tick = trả hôm nay -> sang tab Đã trả; bỏ tick = POST /loans/:id/unreturn), nút Sửa (PUT /assets/loans/:id) và Xóa (DELETE, thiết bị về Sẵn sàng); nút "Nhận trả…" để ghi tình trạng hỏng / mất.

## 2026-11-26 – Theo dõi tài khoản AI (trong Công nợ)
- Migration 045: ai_accounts (công cụ, gói, email, số chỗ, giá, thuế net/gross, công ty TT, gia hạn), ai_account_users (người dùng + công ty, từ–đến ngày), ai_invoices (hóa đơn, file gốc, source manual/pdf/gmail/excel, source_ref chống trùng).
- lib/aiInvoice.js: parseAiInvoice (đọc biên lai Anthropic/OpenAI/Google Play/DeepSeek/Cursor…: số HĐ/BL, ngày, kỳ, tiền tệ, SL, đơn giá, thuế, email, thẻ), buildBangKe (xuất đúng mẫu data/mau-bang-ke-ai.xlsx, giữ công thức, tự thêm dòng), readBangKe (nhập Excel theo mẫu), vndOf.
- routes/aiTools.js (/api/ai-tools, quyền theo Công nợ): accounts CRUD + members, invoices CRUD / parse (PDF, ảnh OCR, .eml) / batch / import-excel / gmail-sync, report (chia chi phí mỗi chỗ cho người dùng, chỗ trống tính công ty TT), export bảng kê.
- Frontend: pages/AiTools.jsx (/ai-tools): Báo cáo chi phí · Hóa đơn & bảng kê · Tài khoản & người dùng; menu Công nợ → Theo dõi tài khoản AI. Tỷ giá chung lưu settings ai_usd_rate (26.500).

## 2026-11-26 – Ghi cho mượn: mặc định
- Mặc định & đứng trước: "Thiết bị mới", "Theo số lượng", "Gõ tên mới" (cả khung cho mượn ở trang thiết bị). Chọn loại không còn tự đổi kiểu quản lý.

## 2026-11-26 – Nút tick "Đã trả" rõ hơn
- Cột đầu danh sách mượn: ô tick có chữ "Đã trả" (viền xanh khi đã trả).

## 2026-11-26 – Cụm biểu tượng thanh trên
- Sáng/tối · Giao diện · Tin nhắn · Thông báo gom vào 1 khung bo tròn (.tb-tools), nút tròn 34px, rê chuột nổi trắng, số thông báo nhỏ gọn ở góc; nút sáng/tối xoay khi đổi, mặt trời vàng ở nền tối.

## 2026-11-26 – Chụp ảnh thiết bị khi ghi cho mượn
- Nút "Chụp ảnh" (camera điện thoại) trong khung Ghi cho mượn: ảnh thu nhỏ ≤1600px, POST /assets/photo-read đọc chữ trên tem bằng OCR trên máy chủ (tesseract vie+eng, không cần Internet) -> lib/assetLabel.js gợi ý tên (hãng + dòng máy/model), serial, loại; báo nếu serial đã có. Ảnh lưu làm ảnh thiết bị mới.

## 2026-11-26 – Kết nối Google Gemini (miễn phí)
- lib/gemini.js: generate() gọi generateContent (khóa ở settings.secret_gemini_api_key hoặc .env GEMINI_API_KEY; model tự chọn, hết lượt 429 / không có model thì thử model kế tiếp và nhớ lại); identifyAsset() nhận diện thiết bị trong ảnh -> JSON tên, hãng, model, serial, loại, kiểu, ĐVT, số lượng.
- routes/ai.js: /api/ai/status, /settings (admin, khóa chỉ hiện dạng che), /test. GET /settings không bao giờ trả khóa secret_*.
- /assets/photo-read: có khóa -> Gemini, lỗi / hết lượt -> tự quay về OCR đọc chữ trên tem.
- Giao diện: Quản trị → Cấu hình → thẻ "Kết nối AI – Google Gemini".

## 2026-11-26 – Đo hạn mức Gemini free
- Migration 046 `ai_usage`: ghi mọi lần gọi Gemini (model, mục đích, trạng thái, token, user).
- gemini.js: tự học hạn mức ngày/phút từ lỗi 429 của Google, khóa model hết lượt tới nửa đêm giờ Pacific (~15:00 VN), tự chuyển model khác; hạn mức tay `gemini_limit_day_manual:<model>`.
- API: GET /api/ai/usage, PUT /api/ai/limit (admin).
- UI: Quản trị → Cấu hình → Kết nối AI → "Lượt dùng hôm nay"; chụp ảnh tài sản hiện "Gemini còn ~N lượt".

## 2026-11-26 – Kết nối AI nhiều hãng
- Migration 047: bảng `ai_keys` (gemini/openai/anthropic/deepseek/custom, nhiều khóa mỗi hãng, ưu tiên, bật/tắt, đọc ảnh, hạn mức tự đặt/ngày), `ai_key_state` (hạn mức/khóa tạm theo khóa+model), `ai_usage.key_id`. Khóa Gemini cũ trong settings tự chuyển sang.
- lib/ai.js (lib/gemini.js chỉ còn re-export): gọi theo thứ tự ưu tiên, hết lượt/lỗi/đạt hạn mức -> khóa kế tiếp; ảnh bỏ qua khóa không đọc ảnh.
- API /api/ai: keys (GET/POST/PUT/DELETE), keys/order, usage, limit {key_id,model}, test {key_id?}.
- UI Quản trị → Cấu hình → Kết nối AI: danh sách khóa ↑↓ Thử Tắt Sửa Xóa + Thêm khóa API.

## 2026-11-26 – Hóa đơn AI: tích chọn, AI đọc hóa đơn, cột Hóa đơn, người dùng gõ tay
- Danh sách hóa đơn: ô tích chọn (chọn tất cả); Xuất bảng kê chỉ xuất hóa đơn đã tích (export ?ids=&co=), không tích = theo kỳ.
- Tải hóa đơn lên: AI (khóa ở Kết nối AI) đọc → form xem trước → Lưu; file gốc lưu kèm (trước đây Preview không gửi file). lib/aiInvoice.aiParseInvoice; PDF scan/ảnh gửi file cho AI.
- Cột "Hóa đơn": xem / In / Tải về / Thay / Gỡ file; chưa có thì "+ Đính kèm" (PUT/DELETE /ai-tools/invoices/:id/file).
- Migration 048: ai_invoices.user_id, user_name – chọn nhân viên hoặc gõ tên (bấm ô Người dùng, PUT /invoices/:id/user); báo cáo tính trọn cho người đó.
- Sửa lỗi api.delete (không tồn tại) → api.del ở AiTools.jsx, Assets.jsx (nút xóa trước đây không chạy).

## 2026-11-26 – AI trong Công nợ phải trả + Báo cáo tài chính
- lib/aiDoc.js: AI đọc chứng từ (hóa đơn không XML, phiếu ĐNTT NCC, thông tin NCC). payables.js readSource: ảnh -> AI (lỗi thì OCR); PDF scan -> AI; PDF/Word/chữ -> quy tắc + AI (AI ưu tiên). XML / hóa đơn PDF chuẩn giữ cách đọc cũ.
- seller-request/parse, suppliers/parse trả ai / ai_error. import-xml: ảnh + PDF không đọc được -> out.review; UI nút "Đọc bằng AI & kiểm tra" mở SellerRequestModal(saveOnly, initialFiles).
- Hỏi AI: lib/aiAsk.js; POST /payables/ai-ask (máy chủ tự lấy công nợ trong phạm vi người hỏi), POST /fin-reports/ai-ask (trình duyệt gửi số liệu dashboard đang xem – finContext trong FinDashboard.jsx). Component components/AskAI.jsx.

## 2026-11-26 – Module Bán hàng (bảng kê hóa đơn bán hàng)
- Migration 049: app `sales` (không mặc định cho tất cả; ai có quyền sales.view thì dùng được), bảng sales_imports, sales_lines (45 cột theo file "Bảng kê hóa đơn bán hàng" của phần mềm kế toán, cust_search/item_search không dấu).
- Quyền module `sales`: view/import/export/cost(giá vốn, lãi gộp)/delete. Mặc định GĐ công ty/tập đoàn: tất cả trừ delete, trong phạm vi công ty.
- lib/salesImport.js: đọc .xml (Excel 2003) / .xlsx / .xls bằng SheetJS, nhận cột theo tiêu đề, kỳ lấy từ "Từ ngày … đến ngày …". Nhập lại = thay dữ liệu công ty trong khoảng ngày đó.
- routes/sales.js (/api/sales): meta, options, import, imports/:id DELETE, customers, orders, lines (order_key), export (mode customers/orders/lines, dòng TỔNG CỘNG SUBTOTAL).
- pages/Sales.jsx: lọc công ty, kỳ, khách (mã/tên, gợi ý), mặt hàng, số ct, NVBH, kho, nhóm SP; thẻ khách + tổng phải thu; 3 chế độ xem; đơn hàng bấm mở dòng hàng.
- Thử với file Vonta 06/10–05/11/2026: 3.129 dòng, 34 khách, 217 đơn, phải thu 9.827.125.534.

## 2026-11-26 – AI trong Bán hàng
- POST /api/sales/ai-ask {question, filters, history}: máy chủ dựng số liệu theo bộ lọc (tổng, theo khách, xu hướng 2 nửa kỳ, theo tuần, mặt hàng, nhóm SP, NVBH, dấu hiệu bất thường: CK ≥60%, hàng tặng 100%, đơn 0đ, bán dưới vốn; 1 khách: danh sách đơn). Giá vốn chỉ gửi khi người hỏi có quyền sales.cost.
- Sales.jsx: nút Hỏi AI, Cảnh báo bất thường, Tóm tắt cho lãnh đạo; thẻ khách có "AI nhận xét khách". AskAI có autoAsk, placeholder, nút Sao chép.
- 2026-11-26: Bán hàng – tách ô lọc khách thành 2 ô Tên khách (gợi ý theo tên) + Mã khách (gợi ý theo mã), chọn ô này tự điền ô kia.
- 2026-11-26: Thêm người dùng báo 'Dữ liệu bị trùng' – nay báo rõ trùng tên đăng nhập / mã NV với tài khoản nào (kể cả tài khoản đang khóa); lỗi 23505 chung nêu trường bị trùng; AdminUsers bấm Lưu lại sau khi lỗi phân quyền không tạo trùng nữa.

## 2026-11-26 – Office: ban hành Thông báo / Quyết định lên Bảng tin
- Migration 050: office_docs.publish_status (requested/published/rejected), publish_opts, publish_note, publish_requested_by/at, publish_reviewed_by/at, feed_post_id.
- office.js: POST docs/:id/publish-request (người soạn đề nghị; người có quyền đăng bảng tin thì đăng luôn), POST docs/:id/publish (duyệt & đăng), POST docs/:id/publish-reject, GET publish-queue. Người duyệt = admin, Ban TGĐ, quản trị app Bảng tin; xem được VB đang đề nghị dù ngoài phạm vi.
- feed.js export publishPost(): tạo bài + copy tệp đính kèm (định dạng bảng tin hỗ trợ) + thông báo người xem. Đăng xong VB chuyển "Đã ban hành".
- Office.jsx: PublishModal (ai được xem, ghim, yêu cầu xác nhận đã đọc, ghi chú), badge trạng thái đăng, khung "văn bản chờ duyệt" cho người duyệt.

## 2026-11-26 – Nâng react-router lên v7
- frontend: react-router-dom ^6.28 → ^7.18.7 (vá lỗ hổng mức trung bình). Không phải sửa code: vẫn import từ 'react-router-dom', không dùng route splat có link tương đối, không dùng loader/action.
- Đã build lại và chạy thử 48 trang (đăng nhập admin) trên bản cloud: không lỗi trang/console do router.
- Máy anh: backend/public đã là bản build v7; node_modules của frontend sẽ tự lên v7 ở lần CHAY-APP build giao diện kế tiếp (khi src đổi).
- Lỗi cũ phát hiện khi thử (chưa sửa): mở /dept-reports/new với tài khoản không có phòng ban → API 500 (department_id = NaN ở deptReports.js getDept).

## 2026-11-27 – Bật / tắt ứng dụng & tính năng (Quản trị → Cấu hình → Ứng dụng & tính năng)
- lib/features.js: danh mục FEATURES (ứng dụng + tính năng con: feed, chat, report, work[wa, workflow, biz_contract, fin_report], hrm[hrm_payroll, hrm_contract_batch, hrm_reports], office[office_nd30, office_publish], asset, sales, payables[payables_gmail, ai_tools], ai_ask). Mỗi mục: api (tiền tố / RegExp), ui (đường dẫn trang; '=/' đúng trang chủ; '/x?view=a').
- Lưu settings.features_off (JSON mảng). Tắt ứng dụng → con tắt theo (effectiveOff). Không cần migration.
- featureGate (index.js, trước mọi router /api): API của tính năng tắt trả 403 {feature_off} với MỌI người kể cả admin; luôn cho qua /api/auth, /api/features. Webhook WhatsApp cũng bị chặn khi tắt.
- routes/features.js: GET /api/features, PUT (admin) {off}. /auth/me trả thêm features_off, features_off_ui.
- reminders.js: không nhắc việc / báo cáo / trả thiết bị khi work / report / asset tắt.
- Frontend: src/features.js (isOn, blockedBy); Layout tự lọc menu theo features_off_ui, trang bị tắt hiện "… đang tắt" (admin có nút Bật lại), Bảng tin tắt → trang chủ chuyển /overview; Chat tắt → không kết nối SSE, ẩn nút tin nhắn; DashNav lọc; AskAI ẩn khi ai_ask tắt; Office ẩn nút NĐ 30 / ban hành; Công nợ ẩn đồng bộ Gmail. auth.jsx cung cấp refresh() để nạp lại menu sau khi lưu.
- Thêm tính năng mới có thể tắt: khai báo vào FEATURES (backend) – giao diện tự hiện công tắc.
- Test: tests/features.test.js (103 test pass).

## 2026-11-27 – Đồng bộ hóa đơn từ mail công ty (IMAP – HostVN / SmarterMail)
- Migration 051: user_mail_accounts thêm kind (gmail|imap), imap_host, imap_port, imap_secure, imap_folders, tls_insecure.
- Tài khoản của tôi → "Kết nối email nhận hóa đơn": tab Mail công ty (@amaccao.vn) | Gmail. Mail công ty: email, mật khẩu webmail, máy chủ IMAP (mặc định mail.amaccao.vn), cổng 993 SSL / 143 STARTTLS, thư mục quét (mặc định INBOX, nhiều thư mục cách dấu phẩy), tick "Chấp nhận chứng chỉ không khớp tên". Thử đăng nhập rồi mới lưu, trả danh sách thư mục; sửa mà để trống mật khẩu = giữ mật khẩu cũ.
- Bảo mật: chỉ cổng 993/143; người không phải admin không được trỏ máy chủ IMAP vào IP nội bộ (chống SSRF).
- gmailSync: imapClient theo kind; IMAP chuẩn không có gmraw → stdFind (SEARCH SINCE/BEFORE + lọc bodyStructure có tệp .xml/.zip/.pdf, giải mã tên tệp tiếng Việt); quét nhiều thư mục (scanFolders); "email báo hóa đơn không kèm file" lọc theo tiêu đề; lấy lại file theo header Message-ID. AI tools gmail-sync cũng chạy với mail công ty (lọc người gửi + tiêu đề).
- Đổi chữ giao diện "Gmail" → "email" (nút Đồng bộ hóa đơn từ email, Lấy từ email…).
- Đã thử với máy chủ Dovecot giả lập (993 + 143, 2 thư mục, tên tệp có dấu): tìm đúng 2 hóa đơn, nhận email báo hóa đơn không kèm file, báo lỗi rõ khi sai mật khẩu / chứng chỉ.
- 2026-11-27: Máy chủ IMAP đúng của mail @amaccao.vn (HostVN) là imap.hostvn.email, cổng 993 (anh Henry kết nối thành công). DNS: imap.amaccao.vn → imap07.asvmail.net → imap.hostvn.email; mail.amaccao.vn KHÔNG tồn tại. Giao diện mặc định đã đổi sang imap.hostvn.email.

## 2026-11-27 – ĐNTT: người đề nghị / bộ phận riêng từng người
- Kho mẫu ĐNTT vốn dùng chung (ai có quyền Công nợ đều chọn được). Lỗi: "Ghi nhớ người đề nghị & bộ phận" lưu chung settings.dntt_requester/dntt_department → người khác bị điền tên người trước.
- Nay lưu riêng: settings `dntt_requester:<user_id>`, `dntt_department:<user_id>`; chưa ghi nhớ thì lấy họ tên + phòng ban trong hồ sơ. Khóa chung cũ không còn đọc. GET /api/settings ẩn các khóa dntt_*.
- Test payables thêm kiểm tra người khác không bị điền tên.

## 2026-11-27 – Công nợ riêng từng người (migration 052)
- payables.owner_id (trigger: = created_by khi thêm mới); dữ liệu cũ gán theo created_by, không rõ thì admin đầu tiên.
- scope() trong routes/payables.js: mặc định CHỈ `p.owner_id = người đang xem` (kể cả admin, Ban TGĐ). Admin chọn "Tất cả mọi người (quản trị)" ở đầu trang Công nợ → frontend lưu localStorage amc_pay_all và gửi header X-Pay-All: 1 (api.js) → phạm vi công ty như cũ; người không phải admin gửi header cũng bị bỏ qua. Chế độ tất cả hiện tên người sở hữu dưới NCC.
- Hóa đơn trùng: chỉ tính trùng trong công nợ của cùng người (uq_payables_invoice theo owner_id; einvoice dup check; findPayableByInvoice theo owner). gmail_sync_log chuyển sang khóa (message_id, user_id) → 2 người cùng nhận 1 email vẫn đều đồng bộ được.
- Nhật ký / dải cảnh báo hóa đơn mới / thông báo: chỉ của chính người đó (alertNew chỉ báo người thực hiện). Xóa công nợ cũ & đếm công nợ cũ theo phạm vi đang xem.
- Test: payables (thêm test riêng từng người) + hrm sửa theo cách mới; 104 test.

## 2026-11-27 – ĐNTT từ mẫu Excel: chữ dài tự xuống dòng trong khung in
- xlsxPatch.wrapLong(): với mỗi ô vừa điền chữ dài hơn bề rộng ô: ô đã gộp → wrapText + tăng chiều cao hàng; ô đơn → gộp sang các ô trống bên phải tới hết vùng in (Print_Area có sẵn của mẫu, hoặc theo vùng gộp ô tiêu đề) rồi wrapText. Ô gộp nhiều hàng giữ nguyên.
- Đã thử mẫu Bến Tre với "Ngân hàng TMCP Đầu tư và phát triển Việt Nam, Chi nhánh Thanh Xuân": xuống 2 dòng, không tràn trang.

## 2026-11-27 – Mẫu ĐNTT 2 trang trên 1 sheet (Nhà máy bê tông: 01A Giấy đề nghị + 01B Phê duyệt)
- dnttTemplate.detectTemplate: tìm hàng lặp lại tên công ty đầu trang → khối 2; detectSheet(ws, {r0, rEnd, strict, vnd}) nhận diện từng khối (khối 2 "strict": nhãn phải có dấu ":" để bỏ tiêu đề / ô ký). Ô ở trang 2 có công thức trỏ về ô trang 1 (vd D43 "=C8") cũng được điền giá trị. Trường khối 2 có copy: 2 (không hiện trong danh sách "đã nhận diện").
- renderDntt: mẫu đã lưu được nhận diện lại mỗi lần lập (tự cập nhật fields) → mẫu up từ trước cũng chạy.
- xlsxPatch: mẫu có ngắt trang thủ công → KHÔNG bật "vừa trang" (Excel bỏ qua ngắt trang khi fit) mà keepPages() giảm scale theo phần chữ xuống dòng làm trang cao thêm. Ước lượng bề rộng chữ estW() phân biệt chữ hoa / thường.
- Sửa lỗi cũ: chèn vùng in (Print_Area) vào workbook có externalReferences dùng chuỗi "$A$1" trong replace → "$1" bị hiểu là nhóm bắt → workbook.xml hỏng (LibreOffice không mở được, Excel phải sửa file).
- Tên công ty: mẫu gốc 2 dòng thì tách tên mới tại " - " thành 2 dòng.

## 2026-11-27 – Sửa lỗi Excel "We found a problem with some content" khi mở ĐNTT (mẫu Tư vấn Hà Nội, Tập đoàn)
- Nguyên nhân: khi tạo kiểu ô xuống dòng (wrapLong / avoidLogo) app chèn <alignment> SAU <protection> trong <xf> → sai thứ tự chuẩn OOXML, Excel phải "sửa" file và làm mất định dạng. Mẫu bê tông không có protection nên không bị.
- Sửa: putAlign() chèn alignment trước protection/extLst; insertMergeCells() đặt <mergeCells> đúng vị trí (trước conditionalFormatting/pageMargins…, sau sheetProtection) khi mẫu chưa có vùng gộp.
- Đã kiểm mọi sheet của mẫu Bến Tre + mẫu bê tông bằng bộ kiểm cấu trúc (thứ tự phần tử sheet, xf, gộp ô chồng nhau, số lượng, XML hợp lệ). Test payables thêm kiểm thứ tự xf + gộp ô chồng nhau.

## 2026-11-27 – ĐNTT: nhận nhãn "Nội dung chuyển khoản:"
- LABELS content: /^noi dung (thanh toan|chuyen khoan|chuyen tien|chi|de nghi)\s*:/ – mẫu Tư vấn HN / Tập đoàn ghi "Nội dung chuyển khoản:" nên trước đây giữ nguyên chữ cũ của mẫu. Mẫu đã lưu tự nhận diện lại khi lập.
- payText(): nội dung mặc định không còn lặp "Thanh toán tiền thanh toán tiền …" khi nội dung khoản nợ đã bắt đầu bằng "Thanh toán".

## 2026-11-27 – Nhà cung cấp & Theo dõi tài khoản AI riêng từng người (migration 053); mẫu ĐNTT dùng chung
- suppliers.owner_id (+ created_by mới), ai_accounts.owner_id, ai_invoices.owner_id; trigger set_owner_from_creator (owner = created_by khi INSERT không ghi).
- Dữ liệu cũ: NCC thuộc người có công nợ với NCC; nhiều người → nhân bản NCC cho từng người và chuyển công nợ của họ sang bản đó; NCC chưa có công nợ → admin. Tài khoản AI / hóa đơn AI theo created_by.
- Mã NCC & MST duy nhất theo từng người (uq_suppliers_owner_code / _tax); uniqueSupplierCode(q, name, excludeId, ownerId); einvoice tìm / tạo NCC theo owner. ai_invoices source_ref duy nhất theo owner.
- payables.js: supScope / ownSupplier (danh sách, sửa, xóa NCC, chọn NCC khi thêm / sửa khoản nợ, phiếu ĐNTT bên bán, khớp NCC khi đọc chứng từ). bizContracts /partners chỉ NCC của mình. aiTools scope theo owner_id; middleware X-Pay-All như công nợ; hóa đơn chỉ gắn vào tài khoản AI của mình.
- Admin: components/PayAllSelect.jsx ("Dữ liệu của tôi / Tất cả mọi người") ở Công nợ, Nhà cung cấp, Theo dõi tài khoản AI (chung localStorage amc_pay_all).
- Kho mẫu ĐNTT: dùng chung; ai có quyền Công nợ đều thêm được; sửa / xóa chỉ admin hoặc chính người thêm mẫu (canManageTpl; giao diện ẩn nút).
- 104 test pass (DB dựng lại); đã thử đoạn chia NCC nhiều người trên dữ liệu mẫu.

## 2026-11-28 – Tạo HĐ hàng loạt: trộn thư từ file Excel tổng hợp nhân sự (migration 054)
- Nhân sự → Tạo HĐ hàng loạt → tab "Trộn thư từ file Excel nhân sự" (pages/ContractExcel.jsx). Lưu file Excel (bảng hr_excel_sources, dùng bản mới nhất; nút Cập nhật / Tải file đang dùng).
- lib/excelMerge.js: readWorkbook (tự tìm sheet có cột "HỌ VÀ TÊN"; chữ như hiển thị trong Excel; ô ngày dạng số → dd/mm/yyyy; ô lỗi #NAME? của hàm VND() add-in → tự đọc số bằng chữ; DAY()&" tháng "… lỗi → tự tính), matchFields (ghép tên trường Word ↔ tiêu đề cột: so khớp chữ+số, khớp phần đầu vì Word cắt 40 ký tự, tiêu đề trùng → Word thêm số 1, 2…; CHỖ_Ở_HIỆN_NAY → HỘ KHẨU THƯỜNG TRÚ, ĐỊA_CHỈ_CT → ĐỊA CHỈ nếu không có cột).
- docFill: stripMergeFields(xml, {placeholder}) đổi MERGEFIELD (bỏ cả chữ kết quả cũ) → «TÊN»; mergeNames, hasMergeFields, mergeDocx; eachParagraph truyền thứ tự đoạn.
- contractGen: /excel (GET/POST), /excel/file, /excel/match/:tid, /excel/generate (zip; tùy chọn lưu vào Hợp đồng của nhân sự khớp số CCCD), /excel/sync (xem trước / cập nhật hồ sơ: họ tên, giới tính, ngày sinh, HKTT, CCCD + ngày/nơi cấp, trình độ, trường, SĐT, vị trí, địa điểm làm việc; 1 người nhiều dòng → lấy dòng dưới cùng). Trộn thư dùng file mẫu GỐC (cột original) nếu có trường trộn thư; thay file mẫu cũng cập nhật original.
- Mẫu "HĐLĐ - 2026 - mẫu Ban Thư Ký" đã gắn trường «…» theo tên cột Excel (file "HĐLĐ - 2026 - mẫu Ban Thư Ký - trộn thư.docx" trong D:\CODER\amaccao-baocao_2), mẫu "cam kết 27.1.2026" dùng nguyên (đã có MERGEFIELD).

## 2026-11-28 – Ai đang online (migration 055)
- users.last_ip, last_ua, last_page; auth.js cập nhật last_seen_at (≤30 giây / khi đổi trang) + IP, user-agent, trang (header X-Page do api.js gửi).
- GET /api/users trả online (hoạt động trong 5 phút), last_seen_at; IP / thiết bị / trang chỉ trả cho admin.
- AdminUsers: số người đang online, lọc "Chỉ người đang online", cột Online / Thiết bị · IP / Đang xem, tự cập nhật 30 giây.
- Chat: members[].online, chấm xanh trên avatar + "Đang online" ở đầu cuộc trò chuyện; danh sách tự làm mới mỗi phút.

## 2026-11-28 – Truy cập qua Cloudflare Tunnel: https://flow.betongchauau.vn
- Dùng chung tunnel có sẵn **amaccao-dlp** (id b8cc2fba-8269-492a-a774-8433adc86baa, quản lý bằng file config.yml trên máy chủ 192.168.50.199, cũng phục vụ dlp.betongchauau.vn → localhost:4100). DNS: CNAME flow → b8cc2fba-…cfargotunnel.com (Proxied). Trong config.yml thêm ingress `flow.betongchauau.vn → http://localhost:4000` (trước dòng http_status:404) rồi khởi động lại cloudflared.
- WAF Custom rule "Chan ngoai Viet Nam - flow": (http.host eq "flow.betongchauau.vn" and ip.src.country ne "VN") → Block.
- App: thêm APP_URL=https://flow.betongchauau.vn vào backend/.env (link email). KHÔNG cần TRUST_PROXY: mặc định trust proxy = 'loopback', cloudflared gửi từ 127.0.0.1 kèm X-Forwarded-For → app lấy đúng IP người dùng.
- Giới hạn truy cập: luật WAF Cloudflare (chỉ Việt Nam / danh sách IP). Đường cũ 27.72.100.88:5545 (FortiGate VIP) giữ song song một thời gian.
- Lưu ý: Cloudflare gói Free giới hạn 100MB/1 lần tải lên → video bảng tin >100MB phải vào qua mạng nội bộ / đường cũ.

## 2026-11-28 – Sắp xếp lại mã nguồn, đóng gói chuyển máy, Git
- Thư mục gốc gọn: chỉ còn CHAY-APP.bat; công cụ .bat → `cong-cu/`, PowerShell → `scripts/windows/` (các script tự tính thư mục gốc = ..\..), tài liệu → `docs/` (README cũ → docs/HUONG-DAN-CHUC-NANG.md; README mới ngắn gọn). Lịch Task Scheduler cũ (chạy nền / sao lưu) trỏ đường dẫn cũ → chạy lại CAI-TU-KHOI-DONG / DAT-LICH-SAO-LUU nếu có dùng.
- Backend: tách routes/payables.js (1.438 dòng) và routes/hrm.js (1.497 dòng) thành thư mục routes/payables/, routes/hrm/ (index.js gắn các phần con đúng thứ tự cũ, _shared.js chứa hàm dùng chung). API không đổi, 105 test qua. Thêm ESLint (`npm run lint`), sửa 1 điều kiện luôn đúng trong lib/nd30.js (không đổi kết quả).
- Test chỉ chạy trên CSDL riêng: bắt buộc TEST_DATABASE_URL (tests/_env.js), `npm run test:setup` tạo database test.
- Frontend: pages/ chia thư mục theo nhóm (account, admin, reports, work, hrm, payables, finance, office, social, assets, sales); main.jsx tải trang khi cần (React.lazy + Suspense trong Layout) → gói JS chính từ ~1,2 MB còn ~330 KB.
- Đóng gói: cong-cu/CHUYEN-MAY-1-XUAT.bat (gói database.dump + uploads.zip + source.zip có .env), CHUYEN-MAY-2-NHAP.bat (lấy .env giữ JWT_SECRET, sửa DATABASE_URL theo máy mới, tạo DB, pg_restore, giải nén uploads). Hướng dẫn: docs/CHUYEN-MAY-CHU.md.
- Docker: node 22, chạy bằng user node, volume uploads, healthcheck /api/health, cổng mặc định 4000; docs/TRIEN-KHAI-DOCKER.md (cả cách nạp dữ liệu từ máy Windows).
- Git: .gitignore (chặn .env, uploads, logs, dump, zip), .gitattributes (bat/ps1 CRLF), .editorconfig, .vscode; cong-cu/DAY-LEN-GITHUB.bat (cài Git, init, kiểm tra không lộ .env, commit, push kho riêng tư); GitHub Actions .github/workflows/ci.yml (lint + test + build).
