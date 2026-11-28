/**
 * Đọc chữ trên tem / nhãn thiết bị (OCR chạy trên máy chủ, không cần Internet):
 * gợi ý tên (hãng + model), serial, loại tài sản theo từ khóa.
 */
const BRANDS = ['Dell', 'HP', 'Hewlett-Packard', 'Lenovo', 'ThinkPad', 'Asus', 'Acer', 'MSI', 'Apple', 'MacBook', 'iPad', 'iPhone', 'Samsung', 'LG', 'Sony', 'Epson', 'Canon', 'Brother',
  'Panasonic', 'ViewSonic', 'BenQ', 'Logitech', 'Microsoft', 'Xiaomi', 'Huawei', 'TP-Link', 'Cisco', 'Fortinet', 'Ubiquiti', 'Synology', 'APC', 'Santak', 'Bosch', 'Makita',
  'Stanley', 'Total', 'Ingco', 'Kingtony', 'Wera', 'Fluke', 'Kyocera', 'Ricoh', 'Fujitsu', 'Toshiba', 'Sharp', 'Gigabyte', 'Intel', 'Kingston', 'SanDisk', 'Seagate', 'WD', 'Anker', 'Baseus', 'Ugreen', 'Jabra', 'Poly', 'Yealink'];
const CATS = [
  [/laptop|notebook|thinkpad|macbook|latitude|vostro|inspiron|probook|elitebook|zenbook|vivobook|ideapad/i, 'Laptop'],
  [/projector|máy chiếu|lumens|ansi/i, 'Máy chiếu'],
  [/monitor|màn hình|display|lcd|led monitor/i, 'Màn hình'],
  [/printer|máy in|laserjet|deskjet|photocopy|mfp/i, 'Máy in'],
  [/presenter|laser pointer|bút chiếu|r400|r500|spotlight/i, 'Bút chiếu'],
  [/screwdriver|tua vít|tô vít|tuốc nơ vít|tua vit|to vit|tuoc no vit|\bkìm\b|\bkim\b|plier|wrench|cờ lê|co le|hammer|búa|drill|máy khoan|may khoan|multimeter|đồng hồ vạn năng|dong ho van nang|crimp|bấm cos/i, 'Dụng cụ'],
  [/mouse|chuột|keyboard|bàn phím|charger|sạc|adapter|cable|cáp|hub|usb|headset|tai nghe|webcam/i, 'Phụ kiện'],
  [/phone|điện thoại|tablet|máy tính bảng|ipad|iphone|galaxy/i, 'Điện thoại'],
  [/desktop|optiplex|thinkcentre|prodesk|mini pc|máy tính để bàn/i, 'Máy tính để bàn'],
];

function readLabel(text0) {
  const text = String(text0 || '').replace(/\r/g, '');
  const lines = text.split('\n').map((l) => l.replace(/[|_~^`]+/g, ' ').replace(/\s+/g, ' ').trim()).filter((l) => l.length >= 2);
  const brand = BRANDS.find((b) => new RegExp(`\\b${b.replace(/[-]/g, '[- ]?')}\\b`, 'i').test(text)) || null;
  const pick = (re) => { for (const l of lines) { const m = re.exec(l); if (m) return m[1].trim().replace(/[.,;:]+$/, ''); } return null; };
  const serial = pick(/(?:s\/n|sn|serial(?: no\.?| number)?|số serial|service tag|svc tag)\s*[:#.]?\s*([A-Z0-9][A-Z0-9-]{4,})/i);
  let model = pick(/(?:model(?: no\.?| name| number)?|mã sản phẩm|type|m\/n|mtm)\s*[:#.]?\s*([A-Z0-9][\w-]{2,}(?:\s[\w-]{2,}){0,2})/i);
  const pn = pick(/(?:p\/n|part no\.?|pn)\s*[:#.]?\s*([A-Z0-9][A-Z0-9-]{3,})/i);
  if (!model && brand) { // dòng chứa tên hãng + chữ số -> coi là model
    const l = lines.find((x) => new RegExp(brand, 'i').test(x) && /\d/.test(x) && x.length <= 60);
    if (l) model = l.replace(new RegExp(`.*?\\b${brand}\\b\\s*`, 'i'), '').slice(0, 40) || null;
  }
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd');
  const cat = CATS.find(([re]) => re.test(text) || re.test(plain))?.[1] || null;
  // dòng sản phẩm (Latitude 5440, ThinkPad E14…) ưu tiên hơn mã model kỹ thuật
  const series = lines.find((l) => /\b(latitude|vostro|inspiron|optiplex|thinkpad|ideapad|thinkcentre|probook|elitebook|pavilion|zenbook|vivobook|aspire|macbook|surface|galaxy|ipad)\b/i.test(l) && /\d/.test(l) && l.length <= 50);
  const desc = lines.filter((l) => /[a-zà-ỹ]{3,}/i.test(l) && !/(made in|warning|caution|input|output|rated|www\.|http|@|s\/n|serial|service tag|barcode|model|p\/n)/i.test(l) && !(brand && new RegExp(`^${brand}$`, 'i').test(l)))
    .sort((a, b) => b.replace(/[^a-zà-ỹ ]/gi, '').length - a.replace(/[^a-zà-ỹ ]/gi, '').length)[0];
  let name = series ? `${brand && !new RegExp(brand, 'i').test(series) ? `${brand} ` : ''}${series}`
    : model ? [brand, model].filter(Boolean).join(' ') : [brand, desc && !(brand && new RegExp(brand, 'i').test(desc)) ? desc : desc && !brand ? desc : ''].filter(Boolean).join(' ');
  name = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  return { name: name || null, brand, model, serial, part_no: pn, category: cat, text: lines.slice(0, 20).join('\n'), found: !!(brand || model || serial || name) };
}

module.exports = { readLabel };
