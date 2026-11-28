// Đọc chữ trên tem thiết bị -> gợi ý tên / serial / loại
const test = require('node:test');
const assert = require('node:assert');
const { readLabel } = require('../src/lib/assetLabel');

test('Đọc tem thiết bị', () => {
  let r = readLabel('DELL\nLatitude 5440\nService Tag: 7XK2L93\nModel: P137G\nMade in China');
  assert.equal(r.name, 'Dell Latitude 5440'); assert.equal(r.serial, '7XK2L93'); assert.equal(r.category, 'Laptop');
  r = readLabel('STANLEY\nTUA VIT DET 6x150mm');
  assert.equal(r.category, 'Dụng cụ'); assert.match(r.name, /Stanley/);
  r = readLabel('Logitech Wireless Presenter R400\nS/N: 2133LZ0A1B2');
  assert.equal(r.category, 'Bút chiếu'); assert.equal(r.serial, '2133LZ0A1B2');
  assert.equal(readLabel('').found, false);
});
