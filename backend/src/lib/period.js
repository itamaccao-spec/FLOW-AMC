/**
 * Tính kỳ báo cáo (ngày / tuần / tháng) từ một ngày bất kỳ.
 * Mọi ngày được xử lý dưới dạng chuỗi 'YYYY-MM-DD' (không phụ thuộc múi giờ máy chủ).
 */
const APP_TZ = process.env.APP_TZ || 'Asia/Ho_Chi_Minh';

const pad = (n) => String(n).padStart(2, '0');
const toStr = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) throw Object.assign(new Error('Ngày không hợp lệ'), { status: 400 });
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toStr(d);
};
const fmt = (s) => {
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
};

/** Ngày hôm nay theo giờ Việt Nam */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ }).format(new Date());
}

/** Thời điểm hiện tại theo giờ VN dạng { date: 'YYYY-MM-DD', time: 'HH:mm' } */
function nowLocal() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TZ, hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());
  return { date: today(), time: parts };
}

/** Số tuần ISO */
function isoWeek(s) {
  const d = parse(s);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return { week: Math.ceil(((d - yearStart) / 86400000 + 1) / 7), year: d.getUTCFullYear() };
}

/**
 * Trả về { start, end, label } của kỳ báo cáo chứa ngày `date`.
 */
function getPeriod(type, date) {
  const d = parse(date || today());
  const s = toStr(d);
  if (type === 'daily') {
    return { start: s, end: s, label: `Ngày ${fmt(s)}` };
  }
  if (type === 'weekly') {
    const dow = d.getUTCDay() || 7; // 1 = Thứ 2 ... 7 = Chủ nhật
    const start = addDays(s, 1 - dow);
    const end = addDays(start, 6);
    const { week, year } = isoWeek(start);
    return { start, end, label: `Tuần ${week}/${year} (${fmt(start).slice(0, 5)} – ${fmt(end)})` };
  }
  if (type === 'monthly') {
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const start = toStr(new Date(Date.UTC(y, m, 1)));
    const end = toStr(new Date(Date.UTC(y, m + 1, 0)));
    return { start, end, label: `Tháng ${pad(m + 1)}/${y}` };
  }
  throw Object.assign(new Error('Loại báo cáo không hợp lệ'), { status: 400 });
}

/** Nhãn kỳ từ start + type (dùng khi hiển thị danh sách) */
function periodLabel(type, start) {
  return getPeriod(type, start).label;
}

/**
 * Hạn nộp của một kỳ: trả về { date, time }.
 * settings: { daily_deadline: 'HH:mm', weekly_deadline_day: '1..7', monthly_deadline_day: 'n' }
 */
function deadlineOf(type, start, settings = {}) {
  const p = getPeriod(type, start);
  if (type === 'daily') return { date: p.end, time: settings.daily_deadline || '18:00' };
  if (type === 'weekly') {
    const day = parseInt(settings.weekly_deadline_day || '6', 10);
    return { date: addDays(p.start, day - 1), time: '23:59' };
  }
  const day = parseInt(settings.monthly_deadline_day || '3', 10);
  return { date: addDays(p.end, day), time: '23:59' };
}

/** Kiểm tra nộp muộn tại thời điểm hiện tại */
function isLateNow(type, start, settings) {
  const dl = deadlineOf(type, start, settings);
  const now = nowLocal();
  return `${now.date} ${now.time}` > `${dl.date} ${dl.time}`;
}

module.exports = { today, nowLocal, getPeriod, periodLabel, addDays, deadlineOf, isLateNow, fmt };
