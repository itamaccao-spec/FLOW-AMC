# AMACCAO FLOW – Hướng dẫn chức năng & nghiệp vụ

> Cài đặt, cấu trúc mã nguồn, chuyển máy chủ: xem [README](../README.md) và các tài liệu trong thư mục `docs/`.

Ứng dụng web nội bộ để nhân viên lập báo cáo công việc **ngày / tuần / tháng**, nhận và cập nhật **đầu việc**; trưởng phòng **duyệt báo cáo, giao việc, tổng hợp báo cáo phòng** gửi Ban Giám đốc; Ban Giám đốc theo dõi toàn bộ trên **dashboard**.

Cơ cấu tổ chức: **Tập đoàn → Công ty thành viên → Phòng ban → Nhân viên**.

---

## 1. Chức năng

| Nhóm | Chức năng |
|---|---|
| **Báo cáo cá nhân** | Lập báo cáo ngày/tuần/tháng; kỳ báo cáo tự tính (tuần T2–CN, tháng); mỗi người 1 báo cáo/kỳ; bảng chi tiết công việc (nội dung, kết quả, % tiến độ, số giờ, liên kết đầu việc); tóm tắt, khó khăn, đề xuất, kế hoạch kỳ tới; tự đánh giá 1–5 sao; lưu nháp / nộp / rút lại; tự gợi ý từ đầu việc đang làm và kế hoạch kỳ trước; tự đánh dấu **nộp muộn** theo hạn cấu hình |
| **Duyệt báo cáo** | Trưởng phòng duyệt hoặc **trả lại (bắt buộc ghi lý do)**, chấm điểm 1–5 sao, nhận xét; duyệt nhanh hàng loạt; nhân viên sửa & nộp lại; bình luận trao đổi trên báo cáo |
| **Tình hình nộp** | Danh sách ai đã nộp / chưa nộp / nộp muộn theo ngày-tuần-tháng, nhóm theo phòng ban |
| **Đầu việc** | Giao việc (ưu tiên, ngày bắt đầu, hạn), người nhận cập nhật % tiến độ + ghi chú, báo hoàn thành → **chờ nghiệm thu** → nghiệm thu / yêu cầu làm lại / huỷ / mở lại; lịch sử cập nhật; cảnh báo quá hạn; tiến độ trong báo cáo tự đồng bộ vào đầu việc |
| **Báo cáo phòng ban** | Trưởng phòng lập báo cáo phòng: hệ thống **tự tổng hợp** nội dung + số liệu từ báo cáo nhân viên (tỷ lệ nộp, giờ làm, điểm TB, đầu việc mở/hoàn thành/quá hạn, ai chưa nộp) → biên tập → gửi Ban GĐ; GĐ công ty / Ban TGĐ xem và **cho ý kiến chỉ đạo** |
| **Dashboard** | Cá nhân: trạng thái báo cáo kỳ hiện tại, đầu việc. Quản lý: tỷ lệ nộp hôm nay, biểu đồ 14 ngày (đúng hạn/muộn), tỷ lệ theo phòng ban, báo cáo chờ duyệt, đầu việc quá hạn |
| **Xuất Excel** | Xuất danh sách báo cáo theo bộ lọc: sheet Tổng hợp + sheet Chi tiết công việc |
| **Thông báo** | Chuông thông báo trong app: có báo cáo mới nộp, được duyệt/trả lại, được giao việc, chờ nghiệm thu, có bình luận, Ban GĐ cho ý kiến… |
| **Quản trị** | Công ty (kèm MST), phòng ban, người dùng & phân quyền, khoá tài khoản, đặt lại mật khẩu, cấu hình hạn nộp |
| **Công nợ phải trả** | Nhà cung cấp (MST, tài khoản NH, số ngày được nợ); khoản nợ theo hoá đơn/hợp đồng; **trả nhiều đợt**, tự tính còn nợ & trạng thái; huỷ/khôi phục; dashboard: tổng nợ, quá hạn, đến hạn 7/30 ngày, **tuổi nợ**, top NCC, theo công ty, đã trả 6 tháng; xuất Excel |
| **Hoá đơn điện tử** | Nhập file **XML/ZIP** HĐĐT (chuẩn TT78 – mọi nhà cung cấp: Viettel, VNPT, MISA, EasyInvoice, Fast…) hoặc **đồng bộ thẳng từ Gmail**: tự tạo NCC theo MST, khớp công ty mua theo MST/tên, chống nhập trùng, tự đánh dấu hoá đơn ghi "Đã thanh toán", hạn TT = ngày HĐ + số ngày được nợ |
| **Đề nghị chuyển khoản** | Bấm **"Lập ĐNTT"** trên khoản nợ → xuất Excel **mẫu 01A/ĐNCK của Tập đoàn** (bản áp dụng 10/06/2026) đã điền sẵn: công ty, người đề nghị, căn cứ HĐ, số tiền + **bằng chữ**, đơn vị thụ hưởng, STK, ngân hàng, lũy kế các lần đã thanh toán, còn lại, thời hạn, giấy tờ kèm theo; lưu lịch sử các lần lập |

## 2. Phân quyền

| Vai trò | Phạm vi xem | Quyền chính |
|---|---|---|
| **Nhân viên** | Dữ liệu của mình | Lập báo cáo, tự tạo đầu việc cho mình, cập nhật tiến độ việc được giao |
| **Trưởng phòng** | Toàn phòng | + Duyệt báo cáo nhân viên, giao việc & nghiệm thu trong phòng, lập báo cáo phòng |
| **Giám đốc công ty** | Toàn công ty | + Duyệt báo cáo của trưởng phòng, giao việc trong công ty, cho ý kiến báo cáo phòng |
| **Ban TGĐ Tập đoàn** | Toàn tập đoàn | + Xem/duyệt/cho ý kiến mọi đơn vị · xem công nợ toàn tập đoàn |
| **Quản trị hệ thống** | Toàn tập đoàn | + Quản lý danh mục, tài khoản, cấu hình · **nhập/sửa công nợ, ghi thanh toán, lập ĐNTT, đồng bộ Gmail** |

Công nợ: GĐ công ty chỉ xem công nợ của công ty mình; Trưởng phòng và Nhân viên không thấy mục này.

Quy tắc duyệt: chỉ **cấp trên trong phạm vi quản lý** mới duyệt được (NV → Trưởng phòng; Trưởng phòng → GĐ công ty / Ban TGĐ). Không ai tự duyệt báo cáo của mình. Bản nháp chỉ người lập thấy. Mọi quyền được kiểm tra ở **API** (không chỉ ẩn nút trên giao diện).

## 3. Luồng nghiệp vụ

```
Báo cáo cá nhân:  Nháp ──nộp──▶ Chờ duyệt ──duyệt──▶ Đã duyệt
                    ▲             │  │
                    └──rút lại────┘  └──trả lại (lý do)──▶ Trả lại ──sửa & nộp lại──▶ Chờ duyệt

Đầu việc:  Chưa làm ─▶ Đang làm ─(100%)─▶ Chờ nghiệm thu ─▶ Hoàn thành
                          ▲                    │
                          └──yêu cầu làm lại───┘        (Huỷ / Mở lại bởi người giao)

Báo cáo phòng:  Trưởng phòng tổng hợp ─▶ Nháp ─▶ Gửi Ban GĐ ─▶ Ban GĐ cho ý kiến (đã xem)
```

## 4. Công nghệ

- **Backend:** Node.js 18+ · Express · PostgreSQL (thư viện `pg`, SQL thuần) · JWT · bcrypt · zod (kiểm tra dữ liệu) · ExcelJS
- **Frontend:** React 18 · Vite · React Router · Recharts · CSS thuần (responsive, dùng được trên điện thoại)
- **Triển khai:** Docker Compose (1 container app + 1 PostgreSQL) hoặc cài trực tiếp trên Windows/Linux Server

## 5. Cấu trúc thư mục

Xem [CAU-TRUC-MA-NGUON.md](CAU-TRUC-MA-NGUON.md).

## 6. Cơ sở dữ liệu

| Bảng | Nội dung |
|---|---|
| `companies` | Công ty thành viên |
| `departments` | Phòng ban (thuộc công ty) |
| `users` | Người dùng, vai trò, công ty, phòng ban |
| `reports` | Báo cáo cá nhân (loại, kỳ, nội dung, trạng thái, duyệt, đánh giá, nộp muộn) — duy nhất theo (người, loại, kỳ) |
| `report_items` | Chi tiết công việc trong báo cáo, liên kết đầu việc |
| `report_comments` | Bình luận trên báo cáo |
| `tasks` / `task_updates` | Đầu việc và lịch sử cập nhật |
| `department_reports` | Báo cáo tổng hợp phòng ban + số liệu chụp tại thời điểm gửi (JSONB) |
| `notifications` | Thông báo trong app |
| `settings` | Hạn nộp báo cáo |

## 7. Cài đặt

- Windows (đang dùng): [README](../README.md) mục "Cài đặt nhanh".
- Docker: [TRIEN-KHAI-DOCKER.md](TRIEN-KHAI-DOCKER.md).
- Lập trình / chạy thử / test: [PHAT-TRIEN.md](PHAT-TRIEN.md).

## 8. Tài khoản mẫu (khi seed `--demo`, mật khẩu `123456`)

| Tài khoản | Vai trò |
|---|---|
| `admin` (mật khẩu `Admin@123`) | Quản trị hệ thống |
| `tgd` | Tổng Giám đốc Tập đoàn |
| `gd.vptd`, `gd.nmdr` | Giám đốc công ty |
| `tp.hcns`, `tp.tckt`, `tp.cntt`, `tp.vh`, `tp.kt`, `tp.mt` | Trưởng phòng |
| `nv.cntt1`, `nv.cntt2`, `nv.vh1`… | Nhân viên |

Dữ liệu mẫu (tên công ty, phòng ban, nhân sự) chỉ để thử — khi dùng thật hãy chạy `npm run seed` (không `--demo`) trên CSDL trống rồi nhập danh mục trong mục **Quản trị**.

## 8b. Công nợ – cài đặt thêm

**Nạp danh sách 28 công ty trong tập đoàn** (tên, MST, địa chỉ – lấy từ file "ĐỊA CHỈ HOÁ ĐƠN CÁC CÔNG TY" và sheet ĐV của mẫu ĐNTT) để hoá đơn tự khớp đúng công ty:
```bash
cd backend
npm run import-companies
```
Sửa/bổ sung MST các công ty còn thiếu tại *Quản trị → Công ty & Phòng ban* (hoặc sửa `backend/data/cong-ty-tap-doan.json` rồi chạy lại lệnh). Công ty chưa có MST sẽ tự được điền MST khi gặp hoá đơn đầu tiên có tên trùng khớp.

**Kết nối Gmail để app tự lấy hoá đơn:**
1. Đăng nhập Gmail `it.amaccao@gmail.com` → bật **Xác minh 2 bước** (myaccount.google.com/security).
2. Vào **myaccount.google.com/apppasswords** → tạo mật khẩu ứng dụng tên "Bao cao AMACCAO" → được 16 ký tự.
3. Gmail → Cài đặt → *Chuyển tiếp và POP/IMAP* → **Bật IMAP**.
4. Thêm vào `backend/.env` rồi khởi động lại app:
   ```
   GMAIL_USER=it.amaccao@gmail.com
   GMAIL_APP_PASSWORD=abcd efgh ijkl mnop
   ```
5. Vào *Công nợ phải trả* → **Đồng bộ Gmail** → chọn "từ ngày" → Bắt đầu. Có thể chạy lại bất cứ lúc nào: email đã xử lý sẽ tự bỏ qua.

Email hoá đơn **không kèm file XML** (chỉ có link tra cứu, vd một số HĐ VNPT, EasyInvoice Bông Sen, Fast) sẽ được liệt kê riêng sau khi đồng bộ → mở link tải XML rồi dùng **Nhập file XML**.

**Lập ĐNTT:** lần đầu nhập "Người đề nghị", "Bộ phận" và tick *Ghi nhớ* – các lần sau tự điền. Nhà cung cấp cần có số tài khoản (tự lấy từ hoá đơn XML nếu NCC ghi trên hoá đơn).

## 8c. Mẫu ĐNTT riêng & phiếu đề nghị của bên bán

**Mẫu ĐNTT riêng của từng công ty** (*Công nợ → Mẫu ĐNTT → Tải lên mẫu*): chọn đúng file Excel ĐNTT công ty đang dùng
(vd `Mẫu đề nghị thanh toán (AD 10.06.2026) - Mới.xlsx`), chọn công ty áp dụng. Không cần sửa file – hệ thống tự tìm sheet
"TT CK (01AB)" / "ĐN Chuyển khoản" và các ô: tên/địa chỉ công ty, ngày, kính gửi, người đề nghị, bộ phận, căn cứ, số tiền,
bằng chữ, đơn vị thụ hưởng, số tài khoản, ngân hàng, nội dung, bảng lũy kế (tổng / lần 1-3 / lần này / còn lại), thời hạn.
Khi điền, hệ thống **chỉ thay giá trị các ô đó trong file gốc** nên giữ nguyên logo, ô tick, chữ ký, các sheet khác.
Nếu mẫu lạ không nhận diện được ô nào, gõ placeholder vào đúng ô rồi tải lên lại: `{{so_tien}}`, `{{bang_chu}}`,
`{{nguoi_de_nghi}}`, `{{bo_phan}}`, `{{can_cu}}`, `{{don_vi_thu_huong}}`, `{{so_tai_khoan}}`, `{{ngan_hang}}`, `{{noi_dung}}`,
`{{thoi_han}}`, `{{cong_ty}}`, `{{so_hoa_don}}`, `{{ngay_hoa_don}}`, `{{tong_gia_tri}}`, `{{da_thanh_toan}}`, `{{de_nghi_lan_nay}}`, `{{con_lai}}`.
Thứ tự chọn mẫu khi lập ĐNTT: mẫu riêng của công ty → mẫu đặt "mặc định" → mẫu 01A chung có sẵn.

**Phiếu đề nghị thanh toán của bên bán** (*Công nợ phải trả → Nhập ĐNTT bên bán*): chọn file Excel nhà cung cấp gửi
(vd `Phiếu ĐNTT AN PHÁT.xlsx`) → hệ thống đọc bên mua + MST, số/ngày hoá đơn, số tiền, người thụ hưởng, số tài khoản,
ngân hàng → kiểm tra → **Lưu & lập ĐNTT**: tự khớp/ tạo khoản nợ, cập nhật STK nhà cung cấp, mở ngay hộp lập ĐNTT theo mẫu công ty.

## 8d. Lập ĐNTT từ chứng từ, ô tick "Đã trả", chứng từ đính kèm

- **Công nợ phải trả → 🖨 Lập ĐNTT từ chứng từ**: chọn **nhiều tệp** cùng lúc (ảnh chụp/ảnh màn hình phiếu đề nghị hoặc hoá đơn,
  PDF, Excel phiếu đề nghị, XML hoá đơn), kéo thả, **Ctrl+V để dán ảnh**, và/hoặc **tự gõ / dán nội dung** (vd tin nhắn Zalo).
  Hệ thống đọc chữ trong ảnh (OCR tiếng Việt chạy ngay trên máy, không cần Internet – dữ liệu tại `backend/data/tessdata`),
  gộp thông tin theo thứ tự ưu tiên: *nội dung tự gõ → XML → Excel → PDF → ảnh*, tự khớp công ty/NCC (cả theo tên tắt như
  "An Phát", "Indochina Build"). Anh kiểm tra lại rồi **Lưu & lập ĐNTT**; các tệp được lưu làm chứng từ của khoản nợ.
- **Danh sách công nợ**: cột **Đã trả** – tick để đánh dấu đã trả đủ (ghi 1 đợt thanh toán = số còn nợ), khoản đó **không còn
  tính vào công nợ** ở tổng quan/báo cáo; bỏ tick để tính lại. Dòng chưa trả có nút **🖨 ĐNTT** lập đề nghị ngay.
- **Chi tiết khoản nợ → Chứng từ kèm theo**: xem ảnh thu nhỏ, mở/tải từng tệp, thêm nhiều tệp, xoá.

## 8e. Hoá đơn PDF, xoá NCC, ĐNTT chọn mẫu từ máy

- **Nhập hoá đơn (XML / PDF)**: nút *Nhập file XML* nhận cả **PDF bản thể hiện** hoá đơn điện tử (Viettel, VNPT, MISA, EasyInvoice…):
  đọc người bán + MST + địa chỉ + STK/ngân hàng, người mua, ký hiệu, số, ngày, tổng tiền (đối chiếu "số tiền viết bằng chữ"),
  **tự thêm nhà cung cấp** và khoản nợ, lưu PDF làm chứng từ. PDF dạng ảnh scan thì chụp màn hình rồi dùng *Lập ĐNTT từ chứng từ*.
- **Nhà cung cấp → Xoá**: NCC chưa có công nợ xoá ngay; NCC đang có công nợ sẽ hỏi lại và xoá kèm các khoản nợ (cùng thanh toán, chứng từ, ĐNTT).
- **Lập ĐNTT** (nút ĐNTT ở danh sách hoặc trong chi tiết):
  1. *Mẫu*: chọn mẫu đã lưu, hoặc **📂 Chọn file mẫu Excel từ máy** (vd trong `D:\LÀM VIỆC\...`) – nhận diện ngay, tick *Lưu làm mẫu của công ty* để lần sau tự chọn.
  2. *Thông tin chuyển khoản*: đơn vị thụ hưởng, số tài khoản, ngân hàng – **điền tay** hoặc **lấy từ tệp** PDF / Word (.docx) / Excel / ảnh;
     cảnh báo nếu đơn vị trong tệp khác nhà cung cấp; tuỳ chọn cập nhật STK vào nhà cung cấp.
  3. *Nội dung đề nghị*: người đề nghị, bộ phận, số tiền, căn cứ, nội dung, thời hạn.
  File Word/Excel đời cũ (.doc/.xls) hãy mở và *Lưu thành* .docx/.xlsx trước.

## 8f. Công việc kiểu 1Office
- **Công việc**: người theo dõi, check-list (tiến độ tự tính), công việc con có trọng số (tiến độ việc cha tự tính), thảo luận, đính kèm, chuyển giao (người cũ thành người theo dõi), nhân bản.
- **Chế độ xem**: Danh sách / Kanban (kéo thả đổi trạng thái) / Gantt / Lịch tháng.
- **Dự án**: mã, thời gian, giai đoạn, thành viên (quản lý / thành viên / chỉ xem), tiến độ theo trọng số việc.
- **Mẫu báo cáo tuỳ chỉnh** (Quản lý › Mẫu báo cáo & tổng hợp): trường ký tự, đoạn văn, số, số nguyên, ngày, giờ, chọn một, chọn nhiều, radio; bắt buộc; đưa lên tab tổng hợp; xuất Excel. Ưu tiên mẫu phòng ban > công ty > tập đoàn.
- **Khối lượng công việc**: số việc mở / quá hạn / sắp hạn từng người, cảnh báo quá tải, lịch 14 ngày.
- **Nhắc việc tự động** (15 phút/lần): việc đến hạn ngày mai, việc quá hạn, chưa nộp báo cáo ngày (trước hạn N phút), báo trưởng phòng danh sách chưa nộp. Cấu hình ở Quản trị › Cấu hình.

## 8g. Quản lý nhân sự (HRM) & phân quyền
- **Hồ sơ nhân sự**: thông tin cá nhân, CCCD, công việc, học vấn, thuế/BHXH/ngân hàng, liên hệ khẩn cấp; thêm nhân sự kèm tạo tài khoản; xuất Excel. Nhân viên tự sửa được thông tin liên hệ/ngân hàng.
- **Hợp đồng lao động** (kèm file scan), **khen thưởng / kỷ luật**.
- **Nghỉ phép & đơn từ**: phép năm (12 ngày + thâm niên 5 năm/1 ngày), nửa ngày, công tác, làm từ xa; duyệt theo trưởng phòng / quản lý trực tiếp; duyệt xong tự ghi bảng công.
- **Chấm công**: bảng công tháng, bấm ô để chấm, tự nhận đi muộn theo giờ vào làm, điền nhanh, nhập Excel (mỗi dòng 1 ngày hoặc bảng công 1…31), xuất Excel.
- **Tổng quan nhân sự**: theo công ty/phòng, loại hình, giới tính, sinh nhật, hợp đồng sắp hết hạn, hết thử việc, nghỉ hôm nay.
- **Nhóm quyền** (Quản trị › Nhóm quyền): ma trận quyền Xem/Thêm/Sửa/Xoá/Duyệt/Nhập/Xuất theo từng chức năng (hồ sơ, hợp đồng, nghỉ phép, chấm công, khen thưởng, tài khoản, công nợ) + phạm vi (bản thân / phòng / công ty / tập đoàn). Có sẵn: Nhân sự tập đoàn, Nhân sự công ty, Chấm công, Kế toán công nợ.
- **Nhà cung cấp**: ô "Dán nhanh thông tin" – copy cả đoạn (email, Zalo, Word, Excel, ảnh) rồi Ctrl+V, app tự điền tên, MST, địa chỉ, ĐT, email, STK, ngân hàng.

## 9. API chính

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| POST | `/api/auth/login` | Đăng nhập → JWT |
| GET | `/api/auth/me` · POST `/api/auth/change-password` | Thông tin / đổi mật khẩu |
| GET/POST/PUT/DELETE | `/api/companies`, `/api/departments`, `/api/users` | Danh mục (ghi: admin) |
| GET/PUT | `/api/settings` | Hạn nộp báo cáo |
| GET | `/api/reports` | Danh sách (lọc: `mine, type, status, company_id, department_id, user_id, from, to, q, pending_review`) |
| GET | `/api/reports/period`, `/api/reports/suggest` | Kỳ báo cáo + hạn nộp; gợi ý nội dung |
| GET | `/api/reports/submission-status` | Tình hình nộp |
| GET | `/api/reports/export` | Xuất Excel |
| POST/PUT/DELETE | `/api/reports[/:id]` | Tạo / sửa / xoá nháp (`submit: true` để nộp) |
| POST | `/api/reports/:id/withdraw` · `/review` · `/comments` · `/api/reports/bulk-approve` | Rút lại / duyệt-trả lại / bình luận / duyệt hàng loạt |
| GET/POST/PUT/DELETE | `/api/tasks[/:id]` | Đầu việc |
| POST | `/api/tasks/:id/progress` · `/action` | Cập nhật tiến độ; nghiệm thu / làm lại / huỷ / mở lại |
| GET | `/api/dept-reports/compose` | Tự tổng hợp bản thảo báo cáo phòng |
| GET/POST/PUT/DELETE | `/api/dept-reports[/:id]` · POST `/:id/acknowledge` | Báo cáo phòng; Ban GĐ cho ý kiến |
| GET | `/api/dashboard` | Số liệu tổng quan theo vai trò |
| GET/POST | `/api/notifications` · `/read-all` · `/:id/read` | Thông báo |
| GET/POST/PUT/DELETE | `/api/payables/suppliers[/:id]` | Nhà cung cấp |
| GET/POST/PUT/DELETE | `/api/payables[/:id]` · POST `/:id/cancel` | Công nợ (lọc: `status=open, company_id, supplier_id, overdue, due_within, q`) |
| POST/DELETE | `/api/payables/:id/payments` · `/api/payables/payments/:pid` | Ghi / xoá đợt thanh toán |
| GET | `/api/payables/dashboard` · `/api/payables/export` | Tổng quan công nợ · Excel |
| POST | `/api/payables/import-xml` | Nhập file XML/ZIP hoá đơn điện tử (base64) |
| GET/POST | `/api/payables/gmail/status` · `/api/payables/gmail/sync` | Trạng thái / đồng bộ Gmail |
| GET/POST | `/api/payables/:id/dntt-defaults` · `/api/payables/:id/dntt` | Lập Giấy đề nghị chuyển khoản (xlsx, `template_id` tuỳ chọn) |
| GET/POST/PUT/DELETE | `/api/payables/dntt-templates[/:tid]` · `/:tid/file` | Mẫu ĐNTT riêng (tải lên, nhận diện, tải file gốc) |
| POST | `/api/payables/seller-request/parse` · `/apply` | Đọc chứng từ (`files[]` ảnh/PDF/Excel/XML + `text` tự gõ) · tạo/khớp khoản nợ + lưu chứng từ |
| POST | `/api/payables/:id/mark-paid` · `/mark-unpaid` | Ô tick Đã trả / bỏ tick |
| POST | `/api/payables/dntt-templates/detect` | Nhận diện thử file mẫu (không lưu) |
| DELETE | `/api/payables/suppliers/:id[?force=1]` | Xoá NCC (force: xoá kèm công nợ) |
| POST/GET/DELETE | `/api/payables/:id/attachments` · `/api/payables/attachments/:aid` | Chứng từ đính kèm |

## 10. Bảo mật đã áp dụng

- Mật khẩu băm bcrypt; JWT có hạn; khoá đăng nhập tạm sau 10 lần sai/15 phút
- Kiểm tra quyền + phạm vi dữ liệu ở mọi API; truy vấn SQL tham số hoá (chống SQL injection)
- Kiểm tra dữ liệu đầu vào bằng zod; Helmet header; người dùng bị khoá mất quyền ngay (quyền nạp lại từ DB mỗi request)
- Khuyến nghị khi chạy thật: đặt `JWT_SECRET` dài ngẫu nhiên, chạy sau HTTPS (reverse proxy/FortiGate), backup PostgreSQL hằng ngày (`pg_dump`)

## 11. Hướng phát triển tiếp

- Nhập danh sách nhân sự từ Excel / đồng bộ với app HRM (dùng chung mã nhân viên)
- Đính kèm file/ảnh vào báo cáo
- Nhắc nộp báo cáo tự động qua email / Zalo OA / Telegram vào giờ hạn
- Mẫu báo cáo riêng theo phòng ban (trường tuỳ biến, KPI định lượng)
- Báo cáo thống kê: xếp hạng nộp đúng hạn, điểm đánh giá theo tháng
- Đăng nhập một lần (SSO/LDAP Active Directory), PWA cài trên điện thoại
