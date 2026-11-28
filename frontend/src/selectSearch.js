/**
 * Ô chọn có tìm kiếm cho MỌI <select> dài trong app (từ 8 lựa chọn): bấm vào ô → hiện khung có ô gõ tìm.
 * Tìm không dấu, theo từng chữ (gõ "dien vinadic" ra "CÔNG TY CỔ PHẦN CƠ ĐIỆN VINADIC").
 * Không cần sửa từng màn hình: bắt sự kiện bấm trên <select> gốc, chọn xong thì đặt giá trị + phát sự kiện change
 * nên React (onChange) nhận như người dùng chọn bình thường. Bỏ qua: select nhiều dòng, disabled, data-nosearch.
 */
const MIN = 8;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;

let box = null; // khung đang mở
function close(focusBack = true) {
  if (!box) return;
  const { el, sel } = box;
  el.remove(); box = null;
  document.removeEventListener('mousedown', outside, true);
  window.removeEventListener('resize', closeNow);
  window.removeEventListener('scroll', onScroll, true);
  if (focusBack) sel.focus({ preventScroll: true });
}
const closeNow = () => close(false);
function outside(e) { if (box && !box.el.contains(e.target) && e.target !== box.sel) close(false); }
function onScroll(e) { if (box && !box.el.contains(e.target)) close(false); }

function eligible(sel) {
  return sel instanceof HTMLSelectElement && !sel.multiple && !(sel.size > 1) && !sel.disabled
    && !sel.hasAttribute('data-nosearch') && sel.options.length >= MIN;
}

function pick(sel, value) {
  if (sel.value !== value) {
    setter.call(sel, value);
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  close();
}

function open(sel) {
  close(false);
  const items = [];
  for (const node of sel.children) {
    if (node.tagName === 'OPTGROUP') {
      items.push({ group: node.label });
      for (const o of node.children) items.push({ o, g: node.label });
    } else if (node.tagName === 'OPTION') items.push({ o: node });
  }
  const list = items.map((x) => (x.o ? { value: x.o.value, text: x.o.textContent, dis: x.o.disabled, g: x.g, key: norm(`${x.o.textContent} ${x.g || ''}`) } : x));

  const el = document.createElement('div');
  el.className = 'ss-box';
  el.innerHTML = '<div class="ss-in"><input type="search" placeholder="Gõ để tìm (không cần dấu)…" autocomplete="off" spellcheck="false"></div><div class="ss-list" role="listbox"></div><div class="ss-foot"></div>';
  document.body.appendChild(el);
  const input = el.querySelector('input');
  const ul = el.querySelector('.ss-list');
  const foot = el.querySelector('.ss-foot');
  let shown = []; let act = 0;

  const render = () => {
    const toks = norm(input.value).split(/\s+/).filter(Boolean);
    shown = [];
    ul.textContent = '';
    let lastGroup = null;
    for (const x of list) {
      if (x.group) continue;
      if (toks.length && !toks.every((t) => x.key.includes(t))) continue;
      const { g } = x;
      if (g && g !== lastGroup) { const h = document.createElement('div'); h.className = 'ss-g'; h.textContent = g; ul.appendChild(h); lastGroup = g; }
      const d = document.createElement('div');
      d.className = `ss-o${x.value === sel.value ? ' sel' : ''}${x.dis ? ' dis' : ''}`;
      d.setAttribute('role', 'option');
      d.textContent = x.text || ' ';
      if (!x.dis) {
        const i = shown.length;
        d.addEventListener('mousedown', (e) => { e.preventDefault(); pick(sel, x.value); });
        d.addEventListener('mousemove', () => { if (act !== i) { act = i; mark(); } });
        shown.push({ x, d });
      }
      ul.appendChild(d);
    }
    if (!shown.length) { const n = document.createElement('div'); n.className = 'ss-none'; n.textContent = 'Không tìm thấy'; ul.appendChild(n); }
    foot.textContent = toks.length ? `${shown.length} kết quả · ↑↓ chọn · Enter` : `${shown.length} lựa chọn`;
    const cur = shown.findIndex((s) => s.x.value === sel.value);
    act = toks.length ? 0 : Math.max(0, cur);
    mark(true);
  };
  const mark = (scroll = false) => {
    shown.forEach((s, i) => s.d.classList.toggle('act', i === act));
    shown[act]?.d.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); act = Math.min(shown.length - 1, act + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); act = Math.max(0, act - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[act]) pick(sel, shown[act].x.value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(false);
  });

  // vị trí: dưới ô chọn (hoặc trên nếu không đủ chỗ); điện thoại: khung dưới đáy màn hình
  const r = sel.getBoundingClientRect();
  const mobile = window.innerWidth <= 700;
  if (mobile) el.classList.add('ss-sheet');
  else {
    const w = Math.min(Math.max(r.width, 300), window.innerWidth - 16);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    const below = window.innerHeight - r.bottom - 8;
    const h = Math.min(380, Math.max(below, r.top - 8));
    el.style.width = `${w}px`; el.style.left = `${left}px`; el.style.maxHeight = `${h}px`;
    if (below >= 220 || below >= r.top) el.style.top = `${r.bottom + 4}px`;
    else el.style.bottom = `${window.innerHeight - r.top + 4}px`;
  }
  box = { el, sel };
  render();
  input.focus({ preventScroll: true });
  setTimeout(() => {
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', closeNow);
    window.addEventListener('scroll', onScroll, true);
  }, 0);
}

export function installSelectSearch() {
  if (window.__ssInstalled) return;
  window.__ssInstalled = true;
  const start = (e) => {
    const sel = e.target;
    if (!eligible(sel) || (e.button != null && e.button !== 0)) return;
    e.preventDefault();
    if (box?.sel === sel) { close(); return; }
    sel.focus({ preventScroll: true });
    open(sel);
  };
  document.addEventListener('mousedown', start, true);
  document.addEventListener('touchstart', (e) => { if (eligible(e.target)) start(e); }, { capture: true, passive: false });
  document.addEventListener('keydown', (e) => {
    const sel = e.target;
    if (!eligible(sel) || box) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); open(sel); }
  }, true);
}
