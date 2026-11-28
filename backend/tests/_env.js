// Nạp trước mọi file test (xem script "test" trong package.json)
require('dotenv').config();
// Test GHI/XOÁ dữ liệu -> chỉ chạy trên CSDL thử nghiệm riêng, không bao giờ trên CSDL thật.
if (!process.env.TEST_DATABASE_URL) {
  console.error('\n✗ Thiếu TEST_DATABASE_URL (CSDL dành riêng cho test). Ví dụ trong backend/.env:\n'
    + '  TEST_DATABASE_URL=postgres://postgres:matkhau@localhost:5432/workreport_test\n'
    + '  rồi chạy: npm run test:setup  (tạo bảng cho CSDL test)\n');
  process.exit(1);
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MFA_ROLES ??= ''; // test cũ đăng nhập admin không qua 2FA; tests/mfa.test.js tự bật
process.env.NO_MAIL ??= '1'; // test không gửi email
