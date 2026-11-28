// Giao diện theo từng tài khoản: tính toán & áp CSS variables lên <html>
export const PALETTE = ['#302e6d', '#1e63b5', '#0f766e', '#12805c', '#7c3aed', '#be185d', '#c0352b', '#c2410c', '#a16207', '#334155', '#0e7490', '#4338ca'];
export const SAMPLE_BG = ['/bg/mau-1.jpg', '/bg/mau-2.jpg', '/bg/mau-3.jpg', '/bg/mau-4.jpg', '/bg/mau-5.jpg'];
export const DEFAULT_THEME = {
  primary: '#302e6d',
  text: '#1c2430',
  muted: '#667085',
  gradient: { enabled: false, colors: ['#302e6d', '#4a47a6'], angle: 135, sidebar: true, header: false, background: false },
  bg: { image: '', blur: 0, overlay: 0.35, tone: 'light' },
};
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const mergeTheme = (t) => {
  const d = clone(DEFAULT_THEME);
  if (!t || typeof t !== 'object') return d;
  return { ...d, ...t, gradient: { ...d.gradient, ...(t.gradient || {}) }, bg: { ...d.bg, ...(t.bg || {}) } };
};

/* ---- màu ---- */
const hex2rgb = (h) => { const s = h.replace('#', ''); const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const rgb2hex = (a) => '#' + a.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, w) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex(x.map((v, i) => v * (1 - w) + y[i] * w)); };
export const avg = (cols) => rgb2hex([0, 1, 2].map((i) => cols.reduce((s, c) => s + hex2rgb(c)[i], 0) / cols.length));
const lum = (h) => { const [r, g, b] = hex2rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const isDark = (h) => lum(h) < 0.35;
export const validHex = (h) => /^#[0-9a-fA-F]{6}$/.test(h || '');

export const gradientCss = (g) => `linear-gradient(${g.angle}deg, ${g.colors.join(', ')})`;
export const sidebarBase = (t) => (t.gradient.enabled && t.gradient.sidebar ? avg(t.gradient.colors) : mix(t.primary, '#000000', 0.37));

/** Tính toàn bộ biến CSS từ cấu hình */
export function themeVars(t0) {
  const t = mergeTheme(t0);
  const g = t.gradient;
  const sb = sidebarBase(t);
  const sbDark = isDark(sb);
  const hdr = g.enabled && g.header ? avg(g.colors) : '#ffffff';
  const v = {
    '--primary': t.primary,
    '--primary-600': mix(t.primary, '#000000', 0.25),
    '--primary-50': mix(t.primary, '#ffffff', 0.9),
    '--brand-blue': t.primary,
    '--text': t.text,
    '--muted': t.muted,
    '--sidebar-bg': g.enabled && g.sidebar ? gradientCss(g) : sb,
    '--sidebar-text': sbDark ? '#d5dbe6' : '#1c2430',
    '--sidebar-strong': sbDark ? '#ffffff' : '#111827',
    '--sidebar-hover': sbDark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.06)',
    '--sidebar-active': sbDark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.09)',
    '--topbar-bg': g.enabled && g.header ? gradientCss(g) : '#ffffff',
    '--topbar-text': g.enabled && g.header ? (isDark(hdr) ? '#ffffff' : '#1c2430') : t.muted,
    '--topbar-strong': g.enabled && g.header ? (isDark(hdr) ? '#ffffff' : '#1c2430') : t.text,
    '--app-bg': g.enabled && g.background ? gradientCss(g) : '#f4f6f9',
    '--app-img': t.bg.image ? `url("${t.bg.image}")` : 'none',
    '--app-blur': `${Number(t.bg.blur) || 0}px`,
    '--app-overlay': t.bg.image ? (t.bg.tone === 'dark' ? `rgba(0,0,0,${t.bg.overlay})` : `rgba(255,255,255,${t.bg.overlay})`) : 'transparent',
  };
  return { vars: v, hasBg: !!t.bg.image || (g.enabled && g.background) };
}

/* ---- chế độ sáng / tối (lưu theo trình duyệt; 'auto' theo cài đặt máy) ---- */
const MODE_KEY = 'ui_mode';
export const getMode = () => { try { return localStorage.getItem(MODE_KEY) || 'auto'; } catch { return 'auto'; } };
export const effMode = (m = getMode()) => (m === 'auto' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : m);
let lastTheme = null;
/** Biến màu cho nền tối: giữ màu thương hiệu nhưng sáng hơn để đủ tương phản */
function darkVars(t0, v) {
  const t = mergeTheme(t0);
  const g = t.gradient;
  const p = mix(t.primary, '#ffffff', isDark(t.primary) ? 0.3 : 0.1);
  return {
    ...v,
    '--primary': p,
    '--primary-600': mix(p, '#ffffff', 0.15),
    '--primary-50': mix(t.primary, '#151925', 0.72),
    '--brand-blue': p,
    '--text': '#e7eaf3',
    '--muted': '#9aa3b8',
    '--sidebar-bg': g.enabled && g.sidebar ? v['--sidebar-bg'] : '#121522',
    '--sidebar-text': '#c9cfdf', '--sidebar-strong': '#ffffff', '--sidebar-hover': 'rgba(255,255,255,.06)', '--sidebar-active': 'rgba(255,255,255,.12)',
    '--topbar-bg': g.enabled && g.header ? v['--topbar-bg'] : '#151925',
    '--topbar-text': g.enabled && g.header ? v['--topbar-text'] : '#9aa3b8',
    '--topbar-strong': g.enabled && g.header ? v['--topbar-strong'] : '#e7eaf3',
    '--app-bg': g.enabled && g.background ? v['--app-bg'] : '#0e1119',
    '--app-overlay': t.bg.image ? `rgba(0,0,0,${Math.max(0.5, t.bg.overlay)})` : 'transparent',
  };
}

export function applyTheme(t, el = document.documentElement) {
  if (el === document.documentElement) lastTheme = t;
  const mode = effMode();
  const { vars, hasBg } = themeVars(t);
  const v = mode === 'dark' ? darkVars(t, vars) : vars;
  Object.entries(v).forEach(([k, val]) => el.style.setProperty(k, val));
  el.classList.toggle('has-app-bg', hasBg);
  if (el === document.documentElement) { el.dataset.theme = mode; el.style.colorScheme = mode; }
}

/** Đổi chế độ: 'light' | 'dark' | 'auto' */
export function setMode(m) {
  try { localStorage.setItem(MODE_KEY, m); } catch { /* trình duyệt chặn lưu */ }
  applyTheme(lastTheme);
  window.dispatchEvent(new Event('ui-mode'));
}
// theo dõi máy đổi sáng/tối khi đang ở chế độ tự động
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => getMode() === 'auto' && applyTheme(lastTheme));

/** Cảnh báo tương phản (WCAG: chữ thường cần ≥ 4.5, chữ phụ ≥ 3) */
export function contrastWarnings(t0) {
  const t = mergeTheme(t0);
  const w = [];
  const c1 = contrast(t.text, '#ffffff');
  const c2 = contrast(t.muted, '#ffffff');
  const c3 = contrast(t.primary, '#ffffff');
  if (c1 < 4.5) w.push(`Màu chữ chính trên nền thẻ trắng chỉ đạt ${c1.toFixed(1)}:1 (nên ≥ 4.5:1) – khó đọc.`);
  if (c2 < 3) w.push(`Màu chữ phụ trên nền trắng chỉ đạt ${c2.toFixed(1)}:1 (nên ≥ 3:1).`);
  if (c3 < 3) w.push(`Màu chủ đạo quá nhạt: chữ trắng trên nút chỉ đạt ${c3.toFixed(1)}:1 (nên ≥ 3:1).`);
  if (t.gradient.enabled) {
    const sb = avg(t.gradient.colors);
    const spread = Math.max(...t.gradient.colors.map((c) => Math.abs(lum(c) - lum(sb))));
    if (spread > 0.35 && (t.gradient.sidebar || t.gradient.header)) w.push('Các màu trong dải chênh sáng/tối quá nhiều – chữ ở sidebar/header có thể khó đọc ở một đầu dải.');
  }
  return w;
}
