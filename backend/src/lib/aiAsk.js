/** Hỏi đáp / tóm tắt số liệu bằng AI (khóa ở Quản trị → Kết nối AI). Dữ liệu gửi kèm là bảng số liệu người hỏi được quyền xem. */
const AI = require('./ai');

async function ask({ question, context, title, userId, history = [], purpose = 'ask' }) {
  const vn = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const past = history.slice(-6).map((h) => `${h.role === 'user' ? 'Hỏi' : 'Đáp'}: ${String(h.text).slice(0, 1500)}`).join('\n');
  const prompt = `Bạn là trợ lý tài chính – kế toán của Tập đoàn AMACCAO. Hôm nay ${vn}.
Trả lời bằng tiếng Việt, ngắn gọn, đi thẳng vào số liệu. CHỈ dựa trên dữ liệu "${title}" dưới đây; nếu dữ liệu không có thông tin để trả lời thì nói rõ là không có, không bịa.
Số tiền viết dạng 1.234.567 đ (hoặc "1,23 tỷ đồng" với số lớn). Liệt kê dùng gạch đầu dòng "- ". Có thể in đậm bằng **…**. Không dùng bảng markdown, không dùng tiêu đề #.
Khi tính toán (cộng, so sánh, tỷ lệ) hãy tính cẩn thận từ dữ liệu.

DỮ LIỆU (${title}):
"""
${String(context).slice(0, 60000)}
"""
${past ? `\nTrao đổi trước:\n${past}\n` : ''}
Câu hỏi: ${question}`;
  const r = await AI.generate([{ text: prompt }], { json: false, purpose, userId, timeoutMs: 90000 });
  return { answer: r.text.trim(), ai: r.key_name, model: r.model };
}
module.exports = { ask };
