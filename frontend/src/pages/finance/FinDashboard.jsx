/**
 * Dashboard tài chính thông minh – tùy biến chỉ số hiển thị (dashboard riêng / dashboard chung),
 * cảnh báo & nhận xét tự động, gợi ý chỉ số, kéo thả sắp xếp.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, Line, LineChart, PieChart, Pie, Cell, AreaChart, Area, ComposedChart, ReferenceLine, LabelList, Treemap, FunnelChart, Funnel, RadarChart, Radar, PolarGrid, PolarAngleAxis } from 'recharts';
import { api, qs, download } from '../../api';
import { useFetch, Loading, Empty, Modal, Field, useToast } from '../../components/ui';
import I from '../../components/Icon';
import FinBanner from '../../components/FinBanner';
import AskAI from '../../components/AskAI';

/* ---------- bảng màu ---------- */
export const THEMES = {
  amaccao: { label: 'AMACCAO (tím thương hiệu)', pal: ['#302e6d', '#e07b39', '#2a9d8f', '#e9c46a', '#8d6cab', '#4c8bd6', '#d1495b', '#66a182', '#a0a4ab', '#c77dff'] },
  powerbi: { label: 'Power BI', pal: ['#118dff', '#12239e', '#e66c37', '#6b007b', '#e044a7', '#744ec2', '#d9b300', '#d64550', '#197278', '#1aab40'] },
  ocean: { label: 'Xanh dương', pal: ['#0b5394', '#3d85c6', '#00a5a8', '#6fa8dc', '#45818e', '#76a5af', '#1c4587', '#9fc5e8', '#134f5c', '#a2c4c9'] },
  warm: { label: 'Ấm (cam – đỏ)', pal: ['#c0392b', '#e67e22', '#f1c40f', '#8e5a2b', '#d35400', '#e59866', '#a04000', '#f5b041', '#7b241c', '#dc7633'] },
  dark: { label: 'Nền tối (chiếu màn hình lớn)', pal: ['#4cc9f0', '#f72585', '#ffd166', '#06d6a0', '#b5179e', '#4895ef', '#ef476f', '#90e0ef', '#f4a261', '#a0c4ff'] },
};
const PalCtx = createContext(THEMES.amaccao.pal);
/** hệ số phóng to biểu đồ (ô phóng to toàn màn hình) */
const BigCtx = createContext(1);
function RC({ height, className, ...p }) {
  const k = useContext(BigCtx);
  return <ResponsiveContainer {...p} className={className} height={className === 'fin-spark' ? height : Math.round(height * k)} />;
}
const usePal = () => useContext(PalCtx);
const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const fmt = (v) => (typeof v === 'number' ? nf.format(v) : '–');
const short = (v) => {
  if (typeof v !== 'number') return '–';
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf.format(+(v / 1e9).toFixed(1))} tỷ`;
  if (a >= 1e6) return `${nf.format(+(v / 1e6).toFixed(1))} tr`;
  if (a >= 1e3) return `${nf.format(+(v / 1e3).toFixed(1))}K`;
  return nf.format(+v.toFixed(1));
};
/** Số lớn đổi sang tỷ / triệu đồng theo ĐVT của báo cáo: { v: '7,51', u: 'tỷ đồng' } */
const bigNum = (v, unit) => {
  if (typeof v !== 'number') return { v: '–', u: unit || '' };
  const u = (unit || 'đồng').toLowerCase().trim();
  const base = /^(đồng|đ|vnđ|vnd|vn đồng)$/.test(u) ? 1 : /^(nghìn|ngàn)\s*(đồng|đ)?$/.test(u) ? 1e3 : /^triệu\s*(đồng|đ)?$/.test(u) ? 1e6 : /^tỷ\s*(đồng|đ)?$/.test(u) ? 1e9 : null;
  if (base == null) return { v: Math.abs(v) < 1e7 ? nf.format(Math.round(v)) : short(v), u: unit };
  const d = v * base; const a = Math.abs(d);
  const f2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 1e9) return { v: f2.format(d / 1e9), u: 'tỷ đồng' };
  if (a >= 1e6) return { v: f2.format(d / 1e6), u: 'triệu đồng' };
  return { v: nf.format(Math.round(d)), u: 'đồng' };
};
const pctOf = (a, b) => (typeof a === 'number' && typeof b === 'number' && b > 0 ? (a / b) * 100 : null); // kỳ gốc âm / bằng 0 → không tính %
const pctTxt = (p) => (p == null ? '–' : `${nf.format(+p.toFixed(1))}%`);
const cut = (s, n = 28) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
const isTotal = (r) => r.total || /^(tổng cộng|cộng)(\s|:|$)/i.test(r.label || '');
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- đọc giá trị (kể cả dòng / cột ảo) ---------- */
const VROW = { __top: 'Tổng các dòng' };
const VCOL = { __overdue: 'Nợ quá hạn', __bad: 'Nợ xấu / khó thu hồi', __buckets: 'Cơ cấu theo tuổi nợ' };
const bucketCols = (d) => d.columns.filter((c) => c.role === 'bucket' && c.type !== 'text');
const overdueCols = (d) => bucketCols(d).filter((c) => /quá hạn|xấu|không/i.test(c.label) && !/chưa/i.test(c.label));
const badCols = (d) => bucketCols(d).filter((c) => /nợ xấu|không thu|> ?24|12m ?- ?24m/i.test(c.label));
function topRows(d) {
  const rs = d.rows.filter((r) => !isTotal(r));
  const lv = Math.min(...rs.map((r) => r.level || 0), 9);
  return rs.filter((r) => (r.level || 0) === lv);
}
function val(d, values, row, col) {
  if (!d || !values || !row || !col) return null;
  if (row === '__top') {
    let s = 0; let any = false;
    for (const r of topRows(d)) { const x = val(d, values, r.key, col); if (x != null) { s += x; any = true; } }
    return any ? s : null;
  }
  if (col === '__overdue' || col === '__bad') {
    const cs = col === '__bad' ? badCols(d) : overdueCols(d); let s = 0; let any = false;
    for (const c of cs) { const x = values?.[row]?.[c.key]; if (typeof x === 'number') { s += x; any = true; } }
    return any ? s : null;
  }
  const x = values?.[row]?.[col];
  return typeof x === 'number' ? x : null;
}
const rowLabel = (d, k) => VROW[k] || d?.rows.find((r) => r.key === k)?.label || k;
const colLabel = (d, k) => VCOL[k] || d?.columns.find((c) => c.key === k)?.label || k || '';
const unitName = (c) => c.code || cut(c.name, 22);
/** giá trị kỳ trước (từ dãy xu hướng) */
function prevValues(d) {
  const i = d.trend.findIndex((t) => t.period === d.period);
  return i > 0 ? d.trend[i - 1] : null;
}

/* ---------- gợi ý chỉ số ---------- */
export const PRESETS = [
  { type: 'kpi', title: 'Doanh số lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '09', cmp: '08' },
  { type: 'kpi', title: 'Tiền về lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c200'], col: '09', cmp: '08' },
  { type: 'kpi', title: 'Công nợ phải thu', tpl: 'BMAMC-TC/M20B', rows: ['c300'], col: '09', invert: true },
  { type: 'kpi', title: 'Vay và nợ tài chính', tpl: 'BMAMC-TC/M20B', rows: ['c600'], col: '09', invert: true },
  { type: 'kpi', title: 'Hàng tồn kho', tpl: 'BMAMC-TC/M20B', rows: ['c430'], col: '09', invert: true },
  { type: 'kpi', title: 'Thu hồi vốn', tpl: 'BMAMC-TC/M20B', rows: ['c800'], col: '09', cmp: '08' },
  { type: 'kpi', title: 'Nợ phải thu quá hạn', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__overdue', cmp: '1', invert: true, ratio: true },
  { type: 'kpi', title: 'Nợ xấu phải thu', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__bad', cmp: '1', invert: true, ratio: true },
  { type: 'kpi', title: 'Tạm ứng quá hạn', tpl: 'BMAMC-TC/M22', rows: ['__top'], col: '__overdue', cmp: '1', invert: true, ratio: true },
  { type: 'kpi', title: 'Doanh thu thuần (BCTC)', tpl: 'B02-DN', rows: ['c10'], col: 'cur', cmp: 'prev' },
  { type: 'kpi', title: 'Lợi nhuận sau thuế', tpl: 'B02-DN', rows: ['c60'], col: 'cur', cmp: 'prev' },
  { type: 'kpi', title: 'Lưu chuyển tiền thuần', tpl: 'B03-DN', rows: ['c50'], col: 'cur', cmp: 'prev' },
  { type: 'kpi', title: 'Tổng tài sản', tpl: 'B01-DN', rows: ['c270'], col: 'cur', cmp: 'prev' },
  { type: 'kpi', title: 'Doanh số kỳ 10 ngày', tpl: 'BMAMC-TC/M10', rows: ['c100'], col: '06', cmp: '05' },
  { type: 'kpi', title: 'Lợi nhuận sau thuế (KQKD quản trị)', tpl: 'KQKD_TH1', rows: ['c80'], col: '3', cmp: '5' },
  { type: 'kpi', title: 'LNST + thu khấu hao', tpl: 'KQKD_TH1', rows: ['c100'], col: '3', cmp: '5' },
  { type: 'kpi', title: 'Nguyên giá TSCĐ', tpl: 'BC-TSCD', rows: ['__top'], col: 'c5' },
  { type: 'kpi', title: 'Giá trị còn lại TSCĐ', tpl: 'BC-TSCD', rows: ['__top'], col: 'c7', cmp: 'c5', ratio: true },
  { type: 'kpi', title: 'Khấu hao 1 tháng', tpl: 'BC-TSCD', rows: ['__top'], col: 'c8' },
  { type: 'bars', title: 'Cơ cấu chi phí quản lý (KQKD quản trị)', tpl: 'KQKD_TH1', rows: ['c36D', 'c36E', 'c36F', 'c36G', 'c36H', 'c36I'], col: '3', cmp: '5', invert: true, size: 2 },
  { type: 'compare', title: 'LNST theo đơn vị (KQKD quản trị)', tpl: 'KQKD_TH1', rows: ['c80'], col: '3', cmp: '5', size: 2 },
  { type: 'rank', title: 'Xếp hạng đơn vị – % KH doanh số lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '09', cmp: '08', size: 2 },
  { type: 'compare', title: 'Tiền về theo đơn vị', tpl: 'BMAMC-TC/M20B', rows: ['c200'], col: '09', cmp: '08', size: 2 },
  { type: 'trend', title: 'Xu hướng doanh số & tiền về', tpl: 'BMAMC-TC/M20B', rows: ['c100', 'c200'], col: '06', size: 2 },
  { type: 'pie', title: 'Cơ cấu tuổi nợ phải thu', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__buckets', size: 2 },
  { type: 'bars', title: 'Cơ cấu tài sản', tpl: 'BMAMC-TC/M20B', rows: ['c410', 'c420', 'c430', 'c440'], col: '09', size: 2 },
  { type: 'bars', title: 'Kết quả kinh doanh – kỳ này vs kỳ trước', tpl: 'B02-DN', rows: ['c10', 'c20', 'c30', 'c50', 'c60'], col: 'cur', cmp: 'prev', size: 2 },
  { type: 'compare', title: 'Nợ quá hạn theo đơn vị', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__overdue', invert: true, size: 2 },
  { type: 'insights', title: 'Cảnh báo & nhận xét tự động', size: 4 },
];

/* ---------- danh mục chỉ tiêu (lọc ô theo nhóm) ---------- */
export const CATS = [
  ['Doanh thu', /doanh (thu|số)|bán hàng|sản lượng/], ['Chi phí', /chi phí|giá vốn/], ['Lợi nhuận', /lợi nhuận|lãi|lỗ |biên|kết quả kinh doanh/],
  ['Công nợ', /công nợ|nợ|phải thu|phải trả|tuổi nợ|tạm ứng|vay|tín dụng/], ['Tài sản', /tài sản|tscđ|nguồn vốn|vốn chủ|tồn kho|nguyên giá|khấu hao/],
  ['Dòng tiền', /tiền về|dòng tiền|lưu chuyển|thu hồi|tiền và/],
];
const TPL_CAT = { 'B03-DN': 'Dòng tiền', 'BMAMC-TC/M21': 'Công nợ', 'BMAMC-TC/M22': 'Công nợ', 'BMAMC-TC/M23': 'Công nợ', 'B01-DN': 'Tài sản', 'BC-TSCD': 'Tài sản', 'B02-DN': 'Lợi nhuận', KQKD_TH1: 'Lợi nhuận' };
function catOf(w) {
  const t = String(w.title || '').toLowerCase();
  const c = CATS.filter(([, re]) => re.test(t)).map((x) => x[0]);
  return c.length ? c : TPL_CAT[w.tpl] ? [TPL_CAT[w.tpl]] : [];
}
/** các chỉ tiêu con trực tiếp của 1 dòng (để khoan sâu) */
function childrenOf(d, key) {
  if (key === '__top' || key === '__each') return topRows(d).map((r) => r.key);
  const i = d.rows.findIndex((r) => r.key === key); if (i < 0) return [];
  const lv = d.rows[i].level || 0; const kids = [];
  for (let j = i + 1; j < d.rows.length && (d.rows[j].level || 0) > lv; j++) kids.push(d.rows[j]);
  const m = Math.min(...kids.map((r) => r.level || 0));
  return kids.filter((r) => (r.level || 0) === m && !isTotal(r)).map((r) => r.key);
}
const endOf = (d, key) => d.periods.find((p) => p.key === key)?.end;

/* ---------- Bộ dashboard mẫu (1 cú bấm) ---------- */
const W = (o) => ({ size: 1, rows: [], col: '', cmp: '', ...o });
export const GALLERY = [
  { key: 'blank', name: 'Dashboard trống', desc: 'Tự chọn từng chỉ số', theme: 'amaccao', icon: 'plus', widgets: [W({ type: 'insights', title: 'Cảnh báo & nhận xét tự động', size: 4 })] },
  { key: 'ceo', name: 'Tổng quan điều hành (CEO)', desc: 'Số to, đồng hồ % kế hoạch, xếp hạng đơn vị, cảnh báo', theme: 'amaccao', icon: 'gauge', widgets: [
    W({ type: 'kpi', title: 'Doanh số lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '09', cmp: '08' }),
    W({ type: 'kpi', title: 'Tiền về lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c200'], col: '09', cmp: '08' }),
    W({ type: 'kpi', title: 'Lợi nhuận sau thuế', tpl: 'B02-DN', rows: ['c60'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Nợ phải thu quá hạn', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__overdue', cmp: '1', invert: true, ratio: true }),
    W({ type: 'gauge', title: '% kế hoạch năm – Doanh số', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '09', cmp: '01' }),
    W({ type: 'gauge', title: '% kế hoạch năm – Tiền về', tpl: 'BMAMC-TC/M20B', rows: ['c200'], col: '09', cmp: '01' }),
    W({ type: 'insights', title: 'Cảnh báo & nhận xét', size: 2 }),
    W({ type: 'rank', title: 'Xếp hạng đơn vị – % KH doanh số lũy kế', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '09', cmp: '08', size: 2 }),
    W({ type: 'trend', chart: 'combo', title: 'Doanh số trong kỳ: thực hiện & % kế hoạch', tpl: 'BMAMC-TC/M20B', rows: ['c100'], col: '06', cmp: '05', size: 2 }),
    W({ type: 'compare', chart: 'bar', title: 'Lợi nhuận sau thuế theo đơn vị', tpl: 'B02-DN', rows: ['c60'], col: 'cur', size: 2 }),
    W({ type: 'compare', chart: 'combo', title: 'Tiền về theo đơn vị (TH, KH và %)', tpl: 'BMAMC-TC/M20B', rows: ['c200'], col: '09', cmp: '08', size: 2 }),
  ] },
  { key: 'pl', name: 'Kết quả kinh doanh (P&L)', desc: 'Thác nước doanh thu → lợi nhuận, biên lợi nhuận, cơ cấu chi phí', theme: 'powerbi', icon: 'chart', widgets: [
    W({ type: 'kpi', title: 'Doanh thu thuần', tpl: 'B02-DN', rows: ['c10'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Lợi nhuận gộp', tpl: 'B02-DN', rows: ['c20'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Lợi nhuận trước thuế', tpl: 'B02-DN', rows: ['c50'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Lợi nhuận sau thuế', tpl: 'B02-DN', rows: ['c60'], col: 'cur', cmp: 'prev' }),
    W({ type: 'waterfall', title: 'Từ doanh thu đến lợi nhuận sau thuế', tpl: 'B02-DN', rows: ['c10', 'c11', 'c20', 'c21', 'c22', 'c25', 'c26', 'c30', 'c40', 'c50', 'c51', 'c60'], col: 'cur', size: 4 }),
    W({ type: 'treemap', title: 'Cơ cấu chi phí', tpl: 'B02-DN', rows: ['c11', 'c22', 'c25', 'c26', 'c32', 'c51'], col: 'cur', size: 2 }),
    W({ type: 'bars', chart: 'column', title: 'Kỳ này so với kỳ trước', tpl: 'B02-DN', rows: ['c10', 'c20', 'c30', 'c50', 'c60'], col: 'cur', cmp: 'prev', size: 2 }),
    W({ type: 'trend', chart: 'area', title: 'Xu hướng doanh thu & lợi nhuận', tpl: 'B02-DN', rows: ['c10', 'c60'], col: 'cur', size: 2 }),
    W({ type: 'radar', title: 'Tăng trưởng các chỉ tiêu theo đơn vị (% kỳ trước)', tpl: 'B02-DN', rows: ['c10', 'c20', 'c30', 'c50', 'c60'], col: 'cur', cmp: 'prev', size: 2 }),
    W({ type: 'compare', chart: 'column', title: 'Doanh thu thuần theo đơn vị', tpl: 'B02-DN', rows: ['c10'], col: 'cur', cmp: 'prev', size: 2 }),
    W({ type: 'insights', title: 'Cảnh báo & nhận xét', size: 2 }),
  ] },
  { key: 'debt', name: 'Công nợ & dòng tiền', desc: 'Tuổi nợ, nợ quá hạn theo đơn vị, phễu thu tiền, dòng tiền', theme: 'ocean', icon: 'wallet', widgets: [
    W({ type: 'kpi', title: 'Tổng phải thu', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '1', invert: true }),
    W({ type: 'kpi', title: 'Nợ quá hạn', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__overdue', cmp: '1', invert: true, ratio: true }),
    W({ type: 'kpi', title: 'Nợ xấu', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__bad', cmp: '1', invert: true, ratio: true }),
    W({ type: 'kpi', title: 'Lưu chuyển tiền thuần', tpl: 'B03-DN', rows: ['c50'], col: 'cur', cmp: 'prev' }),
    W({ type: 'pie', chart: 'half', title: 'Cơ cấu tuổi nợ phải thu', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__buckets', size: 2 }),
    W({ type: 'stack', chart: 'stacked100', title: 'Tuổi nợ theo đơn vị (100%)', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__buckets', size: 2 }),
    W({ type: 'compare', chart: 'bar', title: 'Nợ quá hạn theo đơn vị', tpl: 'BMAMC-TC/M21', rows: ['__top'], col: '__overdue', invert: true, size: 2 }),
    W({ type: 'funnel', title: 'Doanh số → tiền về → thu hồi vốn (lũy kế)', tpl: 'BMAMC-TC/M20B', rows: ['c100', 'c200', 'c800'], col: '09', size: 2 }),
    W({ type: 'waterfall', title: 'Dòng tiền trong kỳ (B03)', tpl: 'B03-DN', rows: ['c60', 'c20', 'c30', 'c40', 'c70'], col: 'cur', size: 2 }),
    W({ type: 'trend', chart: 'line', title: 'Tiền về & công nợ phải thu', tpl: 'BMAMC-TC/M20B', rows: ['c200', 'c300'], col: '06', size: 2 }),
    W({ type: 'insights', title: 'Cảnh báo & nhận xét', size: 4 }),
  ] },
  { key: 'bs', name: 'Tài sản & nguồn vốn', desc: 'Cơ cấu tài sản / nguồn vốn, TSCĐ, chỉ số thanh toán', theme: 'warm', icon: 'landmark', widgets: [
    W({ type: 'kpi', title: 'Tổng tài sản', tpl: 'B01-DN', rows: ['c270'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Nợ phải trả', tpl: 'B01-DN', rows: ['c300'], col: 'cur', cmp: 'prev', invert: true }),
    W({ type: 'kpi', title: 'Vốn chủ sở hữu', tpl: 'B01-DN', rows: ['c400'], col: 'cur', cmp: 'prev' }),
    W({ type: 'kpi', title: 'Giá trị còn lại TSCĐ', tpl: 'BC-TSCD', rows: ['__top'], col: 'c7', cmp: 'c5', ratio: true }),
    W({ type: 'pie', chart: 'donut', title: 'Cơ cấu tài sản', tpl: 'B01-DN', rows: ['c110', 'c120', 'c130', 'c140', 'c150', 'c220', 'c240', 'c250', 'c260'], col: 'cur', size: 2 }),
    W({ type: 'pie', chart: 'half', title: 'Cơ cấu nguồn vốn', tpl: 'B01-DN', rows: ['c310', 'c330', 'c400'], col: 'cur', size: 2 }),
    W({ type: 'stack', chart: 'stacked', orient: 'bar', title: 'TSCĐ: đã khấu hao / còn lại theo đơn vị', tpl: 'BC-TSCD', rows: ['__top'], cols: ['c6', 'c7'], size: 2 }),
    W({ type: 'treemap', title: 'Nguyên giá TSCĐ theo khu vực / nhà máy', tpl: 'BC-TSCD', rows: ['__each'], col: 'c5', size: 2 }),
    W({ type: 'bars', chart: 'bar', title: 'Tài sản & nguồn vốn: cuối kỳ vs đầu năm', tpl: 'B01-DN', rows: ['c100', 'c200', 'c300', 'c400'], col: 'cur', cmp: 'prev', size: 2 }),
    W({ type: 'compare', chart: 'column', title: 'Vốn chủ sở hữu theo đơn vị', tpl: 'B01-DN', rows: ['c400'], col: 'cur', size: 2 }),
  ] },
];

const TYPES = {
  kpi: ['Thẻ chỉ số (KPI)', 'Số to + % so với kế hoạch / kỳ trước + biểu đồ nhỏ'],
  gauge: ['Đồng hồ bán nguyệt', '% hoàn thành kế hoạch dạng đồng hồ'],
  compare: ['So sánh đơn vị', 'Mỗi công ty 1 cột (đứng / ngang / đường / cột + % )'],
  rank: ['Xếp hạng đơn vị', 'Bảng xếp hạng có thanh % hoàn thành'],
  trend: ['Xu hướng theo kỳ', 'Đường / miền / cột qua nhiều kỳ'],
  bars: ['So sánh chỉ tiêu', 'Nhiều chỉ tiêu: cột ngang / đứng'],
  pie: ['Biểu đồ tròn', 'Tròn đặc / tròn rỗng / bán nguyệt'],
  stack: ['Cột chồng / 100%', 'Cơ cấu theo từng đơn vị hoặc từng kỳ'],
  waterfall: ['Thác nước', 'Doanh thu → chi phí → lợi nhuận, dòng tiền đầu → cuối kỳ'],
  treemap: ['Treemap', 'Ô vuông theo tỷ trọng (cơ cấu chi phí, tài sản)'],
  funnel: ['Phễu', 'Các bước giảm dần: doanh số → tiền về → thu hồi'],
  radar: ['Radar (mạng nhện)', 'So sánh nhiều chỉ tiêu giữa các đơn vị'],
  table: ['Bảng nhỏ', 'Bảng các chỉ tiêu đã chọn'],
  insights: ['Cảnh báo & nhận xét tự động', 'Tự phân tích các chỉ số trên dashboard'],
};
/** kiểu vẽ của từng loại ô */
const CHARTS = {
  compare: [['column', 'Cột đứng'], ['bar', 'Cột ngang'], ['line', 'Đường'], ['combo', 'Cột + đường %']],
  trend: [['line', 'Đường'], ['area', 'Miền'], ['column', 'Cột nhóm'], ['combo', 'Cột + đường %']],
  bars: [['bar', 'Cột ngang'], ['column', 'Cột đứng'], ['line', 'Đường']],
  pie: [['donut', 'Tròn rỗng'], ['pie', 'Tròn đặc'], ['half', 'Bán nguyệt']],
  stack: [['stacked', 'Cột chồng'], ['stacked100', 'Cột chồng 100%']],
};
/** số dòng tối đa chọn cho từng loại */
const SINGLE = ['kpi', 'compare', 'rank', 'gauge'];


/* ---------- phân tích tự động ---------- */
function analyze(widgets, data, companies) {
  const out = []; const seen = new Set();
  const push = (lvl, text, key) => { if (key && seen.has(key)) return; if (key) seen.add(key); out.push({ lvl, text }); };
  const cname = (id) => { const c = companies.find((x) => x.id === Number(id)); return c ? unitName(c) : id; };
  for (const w of widgets) {
    const d = data[w.tpl]?.d; if (!d || !d.period || !w.rows?.length || !w.col || w.col === '__buckets') continue;
    const per = d.periods.find((p) => p.key === d.period)?.label;
    for (const row of w.rows.slice(0, 1)) {
      const name = w.rows.length > 1 || !w.title ? rowLabel(d, row) : w.title;
      const k = `${w.tpl}|${row}|${w.col}`;
      const a = val(d, d.values, row, w.col); if (a == null) continue;
      const c = w.cmp ? val(d, d.values, row, w.cmp) : null;
      if (w.ratio) {
        const p = w.invert ? pctOf(a, c) : null;
        if (p != null) push(p > 20 ? 'red' : p > 10 ? 'amber' : 'green', `${name} chiếm ${pctTxt(p)} tổng dư nợ (${short(a)}) – ${per}`, k);
      } else if (c != null && c !== 0) {
        const p = pctOf(a, c); const cl = cut(colLabel(d, w.cmp), 30);
        if (!w.invert) push(p < 80 ? 'red' : p < 100 ? 'amber' : 'green', `${name}: ${p >= 100 ? 'vượt' : 'mới đạt'} ${pctTxt(p)} so với ${cl} – ${per}`, k);
        else push(p > 110 ? 'red' : p > 100 ? 'amber' : 'green', `${name}: bằng ${pctTxt(p)} so với ${cl} ${p > 100 ? '(tăng, cần lưu ý)' : '(trong ngưỡng)'}`, k);
      }
      const pv = prevValues(d); const b = pv ? val(d, pv.values, row, w.col) : null;
      if (b != null && b !== 0) {
        const ch = ((a - b) / Math.abs(b)) * 100;
        if (Math.abs(ch) >= 15) {
          const good = w.invert ? ch < 0 : ch > 0;
          push(good ? 'green' : 'red', `${name} ${ch > 0 ? 'tăng' : 'giảm'} ${pctTxt(Math.abs(ch))} so với ${pv.label}`, `${k}|chg`);
        }
      }
      // từng đơn vị
      if (d.company === 'all' && w.cmp && !w.ratio) {
        const list = Object.entries(d.by_company).map(([id, v]) => ({ id, p: pctOf(val(d, v, row, w.col), val(d, v, row, w.cmp)) })).filter((x) => x.p != null);
        if (list.length > 1) {
          list.sort((x, y) => y.p - x.p);
          const best = w.invert ? list[list.length - 1] : list[0];
          push('info', `${name}: đơn vị tốt nhất ${cname(best.id)} (${pctTxt(best.p)})`, `${k}|best`);
          const weak = list.filter((x) => (w.invert ? x.p > 110 : x.p < 80));
          if (weak.length) push('red', `${name}: ${weak.length} đơn vị ${w.invert ? 'vượt ngưỡng' : 'dưới 80%'} – ${weak.slice(0, 5).map((x) => `${cname(x.id)} ${pctTxt(x.p)}`).join(', ')}${weak.length > 5 ? '…' : ''}`, `${k}|weak`);
        }
      }
    }
  }
  const missing = Object.values(data).filter((x) => x.d && x.d.company === 'all' && x.d.period);
  for (const x of missing) {
    const n = x.d.companies.filter((c) => c.submitted).length;
    if (n < x.d.companies.length && n / x.d.companies.length < 0.5) push('amber', `${x.d.template.code}: mới ${n}/${x.d.companies.length} đơn vị nộp ${x.d.periods.find((p) => p.key === x.d.period)?.label} – số hợp nhất chưa đầy đủ`, `miss|${x.d.template.code}`);
  }
  const ord = { red: 0, amber: 1, info: 2, green: 3 };
  return out.sort((a, b) => ord[a.lvl] - ord[b.lvl]);
}

/* ================================ component chính ================================ */
/** Bảng số liệu đang xem -> văn bản gửi AI (chỉ số liệu người dùng được xem) */
function finContext(data, companies) {
  const f = (v) => (typeof v === 'number' ? Math.round(v).toLocaleString('vi-VN') : '');
  const cname = (id) => companies.find((c) => c.id === Number(id))?.name || id;
  const out = [];
  for (const [code, x] of Object.entries(data || {})) {
    const d = x?.d; if (!d?.template) continue;
    const cols = (d.columns || []).filter((c) => (d.rows || []).some((r) => typeof d.values?.[r.key]?.[c.key] === 'number'));
    const rows = (d.rows || []).filter((r) => cols.some((c) => typeof d.values?.[r.key]?.[c.key] === 'number'));
    const per = d.periods?.find((p) => p.key === d.period)?.label || d.period;
    out.push(`\n### ${code} – ${d.template.name} · kỳ ${per} · đơn vị tính ${d.unit || ''}${d.view ? ` · ${d.view === 'ytd' ? 'lũy kế' : 'trong kỳ'}` : ''} · ${d.company && d.company !== 'all' ? cname(d.company) : 'hợp nhất các đơn vị'}`);
    out.push(`Chỉ tiêu | ${cols.map((c) => c.label).join(' | ')}`);
    rows.forEach((r) => out.push(`${r.label} | ${cols.map((c) => f(d.values[r.key]?.[c.key])).join(' | ')}`));
    const main = cols[cols.length - 1];
    const bc = Object.entries(d.by_company || {});
    if (main && bc.length > 1) {
      out.push(`Theo đơn vị (cột "${main.label}"): đơn vị | ${rows.slice(0, 25).map((r) => r.label).join(' | ')}`);
      bc.forEach(([cid, v]) => out.push(`${cname(cid)} | ${rows.slice(0, 25).map((r) => f(v?.[r.key]?.[main.key])).join(' | ')}`));
    }
    if (main && d.trend?.length > 1) {
      out.push(`Xu hướng theo kỳ (cột "${main.label}"): kỳ | ${rows.slice(0, 20).map((r) => r.label).join(' | ')}`);
      d.trend.forEach((t) => out.push(`${t.label || t.period} | ${rows.slice(0, 20).map((r) => f(t.values?.[r.key]?.[main.key])).join(' | ')}`));
    }
    if (d.cmp?.has && main) {
      out.push(`So sánh với ${d.cmp.label} (cột "${main.label}"): ${rows.slice(0, 25).map((r) => `${r.label}: ${f(d.cmp.values?.[r.key]?.[main.key])}`).join('; ')}`);
    }
    const miss = (d.companies || []).filter((c) => !c.submitted).map((c) => c.name);
    if (miss.length) out.push(`Đơn vị chưa nộp kỳ này: ${miss.join(', ')}`);
  }
  return out.join('\n').slice(0, 150000);
}

export default function FinDashboard({ meta }) {
  const toast = useToast();
  const list = useFetch(() => api.get('/fin-reports/dashboards'), []);
  const tpls = useFetch(() => api.get('/fin-reports/templates'), []);
  const [id, setId] = useState(() => Number(localStorage.getItem('fin_dash')) || null);
  const [company, setCompany] = useState(meta.can_group || meta.companies.length > 1 ? 'all' : String(meta.companies[0]?.id || ''));
  const [range, setRange] = useState({ from: '', to: '' }); // khoảng thời gian
  const [cmpMode, setCmpMode] = useState(''); // so sánh 2 kỳ: prev | yoy
  const [cat, setCat] = useState(''); // danh mục chỉ tiêu
  const [xf, setXf] = useState(null); // lọc chéo khi nhấn biểu đồ: { kind: 'company'|'period', id|end, label }
  const [zoom, setZoom] = useState(null); const [detail, setDetail] = useState(null);
  const [view, setView] = useState(() => localStorage.getItem('fin_view') || '');
  const [edit, setEdit] = useState(null); // bản nháp khi đang sửa
  const [wModal, setWModal] = useState(null);
  const [data, setData] = useState({}); const [loading, setLoading] = useState(false);
  const [drag, setDrag] = useState(null);
  const [coList, setCoList] = useState(meta.companies); // cập nhật khi đổi khối
  useEffect(() => setCoList(meta.companies), [meta.companies]);
  const [scope, setScope] = useState(false); // hộp chọn đơn vị hiển thị
  const [temp, setTemp] = useState({}); // thay đổi nhanh trên dashboard không có quyền lưu

  const dash = list.data?.find((d) => d.id === id) || list.data?.[0];
  useEffect(() => { if (dash && dash.id !== id) setId(dash.id); }, [dash, id]);
  const cur = edit || dash;
  const widgets = (!edit && dash && temp[dash.id]) || cur?.widgets || [];
  // nhóm đơn vị của dashboard + khối
  const dashComps = cur?.company_ids?.length ? coList.filter((c) => cur.company_ids.includes(c.id)) : coList;
  const blocks = [...new Set(dashComps.map((c) => c.block).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'))
    .map((b) => ({ key: `block:${b}`, name: b, ids: dashComps.filter((c) => c.block === b).map((c) => c.id) }));
  const isBlock = company.startsWith('block:'); const isMulti = company.startsWith('multi:');
  const multiIds = isMulti ? company.slice(6).split(',').map(Number) : [];
  const viewComps = isBlock ? dashComps.filter((c) => `block:${c.block}` === company) : isMulti ? dashComps.filter((c) => multiIds.includes(c.id)) : dashComps;
  const onlyIds = isBlock || isMulti || cur?.company_ids?.length ? viewComps.map((c) => c.id).join(',') : '';
  // lọc chéo: công ty / kỳ được nhấn trên biểu đồ ghi đè bộ lọc chung
  const effCompany = xf?.kind === 'company' ? String(xf.id) : isBlock || isMulti ? 'all' : company;
  const asOf = xf?.kind === 'period' ? xf.end : range.to;
  const act = {
    company: xf?.kind === 'company' ? xf.id : null, period: xf?.kind === 'period' ? xf.label : null,
    onCompany: (id, label) => setXf((x) => (x?.kind === 'company' && x.id === id ? null : { kind: 'company', id, label })),
    onPeriod: (end, label) => end && setXf((x) => (x?.kind === 'period' && x.end === end ? null : { kind: 'period', end, label })),
    onDetail: (w, row, pack) => setDetail({ w, row, pack }),
  };
  /** đổi nhanh 1 ô ngay trên dashboard: có quyền thì lưu luôn, không thì chỉ áp dụng tạm cho mình */
  const quick = async (w2) => {
    if (!dash) return;
    const ws = widgets.map((x) => (x.id === w2.id ? w2 : x));
    if (dash.can_edit) {
      list.setData(list.data.map((d) => (d.id === dash.id ? { ...d, widgets: ws } : d)));
      try { await api.put(`/fin-reports/dashboards/${dash.id}`, { ...dash, widgets: ws }); } catch (e) { toast(e.message, 'error'); }
    } else setTemp({ ...temp, [dash.id]: ws });
  };
  const codeId = useMemo(() => Object.fromEntries((tpls.data || []).map((t) => [t.code, t.id])), [tpls.data]);
  const codes = useMemo(() => [...new Set(widgets.map((w) => w.tpl).filter(Boolean))].sort().join(','), [widgets]);

  useEffect(() => {
    if (!tpls.data || !codes) { setData({}); return; }
    let live = true; setLoading(true);
    Promise.all(codes.split(',').map(async (code) => {
      if (!codeId[code]) return [code, { err: `Không có mẫu ${code}` }];
      try { return [code, { d: await api.get(`/fin-reports/data${qs({ template_id: codeId[code], company: effCompany, as_of: asOf, from: range.from, view, only: onlyIds, cmp: cmpMode })}`) }]; } catch (e) { return [code, { err: e.message }]; }
    })).then((r) => { if (live) { setData(Object.fromEntries(r)); setLoading(false); } });
    return () => { live = false; };
  }, [codes, effCompany, asOf, range.from, view, codeId, tpls.data, onlyIds, cmpMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // danh sách tháng cho bộ lọc từ – đến (36 tháng gần nhất)
  const months = useMemo(() => {
    const out = []; const d = new Date(); const p2 = (n) => String(n).padStart(2, '0');
    for (let i = 0; i < 36; i++) {
      const dt = new Date(d.getFullYear(), d.getMonth() - i + 1, 0);
      out.push({ first: `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-01`, last: `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`, label: `T${dt.getMonth() + 1}/${dt.getFullYear()}` });
    }
    return out;
  }, []);
  const quickRange = (k) => {
    const y = new Date().getFullYear();
    if (k === 'all') return setRange({ from: '', to: '' });
    if (k === 'ty') return setRange({ from: `${y}-01-01`, to: `${y}-12-31` });
    if (k === 'ly') return setRange({ from: `${y - 1}-01-01`, to: `${y - 1}-12-31` });
    const n = Number(k); setRange({ from: months[n - 1].first, to: '' });
  };
  const visible = (w) => edit || !cat || w.type === 'insights' || catOf(w).includes(cat);

  const pick = (v) => { setId(v); localStorage.setItem('fin_dash', v); setEdit(null); };
  const save = async () => {
    try {
      let newId = null;
      if (edit.id) await api.put(`/fin-reports/dashboards/${edit.id}`, edit);
      else newId = (await api.post('/fin-reports/dashboards', edit)).id;
      await list.reload(); // tải lại danh sách trước rồi mới chọn, tránh bị nhảy về dashboard đầu tiên
      if (newId) pick(newId);
      toast('Đã lưu dashboard'); setEdit(null);
    } catch (e) { toast(e.message, 'error'); }
  };
  const [gallery, setGallery] = useState(false);
  const [fo, setFo] = useState(false); // mở bộ lọc trên điện thoại
  const create = () => setGallery(true);
  const fromGallery = (g) => { setGallery(false); setEdit({ name: g.key === 'blank' ? 'Dashboard của tôi' : g.name, shared: false, theme: g.theme, widgets: g.widgets.map((w) => ({ ...w, id: uid() })) }); };
  const theme = cur?.theme || 'amaccao';
  const copy = async () => { try { const r = await api.post(`/fin-reports/dashboards/${dash.id}/copy`); await list.reload(); pick(r.id); toast('Đã tạo bản riêng – bấm "Tùy chỉnh" để sửa'); } catch (e) { toast(e.message, 'error'); } };
  const del = async () => { if (!window.confirm(`Xóa dashboard "${dash.name}"?`)) return; try { await api.del(`/fin-reports/dashboards/${dash.id}`); setId(null); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  const setW = (ws) => setEdit({ ...edit, widgets: ws });
  const upsertW = (w) => { setW(widgets.some((x) => x.id === w.id) ? widgets.map((x) => (x.id === w.id ? w : x)) : [...widgets, w]); setWModal(null); };
  const move = (from, to) => { if (from == null || from === to) return; const ws = [...widgets]; const [x] = ws.splice(from, 1); ws.splice(to, 0, x); setW(ws); };
  const insights = useMemo(() => analyze(widgets.filter((w) => w.type !== 'insights'), data, coList), [widgets, data, coList]);

  if (list.loading || tpls.loading) return <Loading />;
  if (list.error) return <div className="card"><Empty>{list.error}</Empty></div>;
  const mine = list.data.filter((d) => !d.shared); const shared = list.data.filter((d) => d.shared);

  return (
    <>
      <button type="button" className="fin-filter-tg fin-noprint" onClick={() => setFo(!fo)}><I n="settings" size={14} />{fo ? 'Thu gọn bộ lọc' : 'Bộ lọc & thao tác'}<I n={fo ? 'up' : 'down'} size={14} /></button>
      <div className={`fin-slicers card fin-noprint ${fo ? 'open' : ''}`}>
        {edit ? (
          <>
            <label style={{ flex: '1 1 260px' }}><span>Tên dashboard</span><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label style={{ minWidth: 0 }}><span>Bảng màu</span><select value={edit.theme || 'amaccao'} onChange={(e) => setEdit({ ...edit, theme: e.target.value })}>{Object.entries(THEMES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></label>
            {meta.can_manage && <label style={{ minWidth: 0 }}><span>Chia sẻ</span><span className="fin-chk"><input type="checkbox" checked={!!edit.shared} onChange={(e) => setEdit({ ...edit, shared: e.target.checked })} />Dashboard chung</span></label>}
            <div className="fin-acts">
              <button type="button" className="btn btn-ghost" onClick={() => setWModal({})}><I n="plus" />Thêm chỉ số</button>
              <button type="button" className="btn btn-ghost" onClick={() => setWModal({ suggest: true })}><I n="zap" />Gợi ý nhanh</button>
              <button type="button" className="btn btn-ghost" onClick={() => setGallery(true)} title="Thay toàn bộ ô bằng 1 bộ dashboard mẫu"><I n="dashboard" />Bộ mẫu</button>
              <button type="button" className="btn btn-ghost" onClick={() => setScope(true)}><I n="building" />Đơn vị hiển thị{edit.company_ids?.length ? ` (${edit.company_ids.length})` : ''}</button>
              <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>Hủy</button>
              <button type="button" className="btn" onClick={save}><I n="check" />Lưu dashboard</button>
            </div>
          </>
        ) : (
          <>
            <label style={{ flex: '1 1 260px' }}><span>Dashboard</span>
              <select value={dash?.id || ''} onChange={(e) => pick(Number(e.target.value))}>
                {shared.length > 0 && <optgroup label="Dashboard chung">{shared.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>}
                {mine.length > 0 && <optgroup label="Của tôi">{mine.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>}
                {!list.data.length && <option value="">Chưa có dashboard</option>}
              </select></label>
            <label><span>Đơn vị</span>
              <select value={company} onChange={(e) => setCompany(e.target.value)}>
                {(meta.can_group || dashComps.length > 1) && <option value="all">Hợp nhất ({dashComps.length} đơn vị)</option>}
                {isMulti && <option value={company}>Nhóm {multiIds.length} đơn vị đã chọn</option>}
                {blocks.length > 0 && <optgroup label="Hợp nhất theo khối">{blocks.map((b) => <option key={b.key} value={b.key}>Khối {b.name} ({b.ids.length} đơn vị)</option>)}</optgroup>}
                <optgroup label="Từng đơn vị">{dashComps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              </select></label>
            <label><span>Từ tháng</span>
              <select value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })}><option value="">Từ đầu</option>{months.map((m) => <option key={m.first} value={m.first}>{m.label}</option>)}</select></label>
            <label><span>Đến tháng</span>
              <select value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })}><option value="">Kỳ mới nhất</option>{months.map((m) => <option key={m.last} value={m.last}>{m.label}</option>)}</select></label>
            <label><span>So sánh 2 kỳ</span>
              <select value={cmpMode} onChange={(e) => setCmpMode(e.target.value)}><option value="">— Không —</option><option value="prev">Với kỳ liền trước</option><option value="yoy">Với cùng kỳ năm trước</option></select></label>
            <label><span>Chỉ tiêu phát sinh</span>
              <select value={view} onChange={(e) => { setView(e.target.value); localStorage.setItem('fin_view', e.target.value); }}>
                <option value="">Theo cách nộp của mẫu</option><option value="ytd">Lũy kế từ đầu năm</option><option value="period">Số trong kỳ</option>
              </select></label>
            <div className="fin-acts">
              {dash?.can_edit && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(JSON.parse(JSON.stringify(dash)))}><I n="edit" />Tùy chỉnh</button>}
              {dash && <button type="button" className="btn btn-ghost btn-sm" onClick={copy} title="Tạo bản riêng để tự chọn chỉ số"><I n="copy" />Sao chép</button>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={create}><I n="plus" />Tạo mới</button>
              {dash?.can_edit && <button type="button" className="btn btn-ghost btn-sm" onClick={del}><I n="trash" /></button>}
              <AskAI className="btn btn-ghost btn-sm" title={`Báo cáo tài chính${dash?.name ? ` – ${dash.name}` : ''}`} endpoint="/fin-reports/ai-ask"
                extra={() => ({ title: `Báo cáo tài chính${dash?.name ? ` – dashboard ${dash.name}` : ''}`, context: finContext(data, meta.companies || []) || 'Chưa có số liệu' })}
                suggestions={['Nhận xét tổng quan tình hình tài chính kỳ này', 'Chỉ tiêu nào biến động mạnh nhất so với kỳ trước?', 'Đơn vị nào kết quả tốt nhất / kém nhất?', 'Những rủi ro tài chính cần lưu ý', 'Viết đoạn tóm tắt 5 ý để báo cáo lãnh đạo']} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()}><I n="print" />In</button>
            </div>
          </>
        )}
      </div>
      {!edit && cur && (
        <div className="fin-fbar fin-noprint">
          <div className="fin-qr">{[['3', '3 tháng'], ['6', '6 tháng'], ['12', '12 tháng'], ['ty', 'Năm nay'], ['ly', 'Năm trước'], ['all', 'Tất cả']].map(([k, l]) => <button key={k} type="button" onClick={() => quickRange(k)}>{l}</button>)}</div>
          <div className="fin-cats">{[['', 'Tất cả chỉ tiêu'], ...CATS.map((c) => [c[0], c[0]])].map(([k, l]) => <button key={l} type="button" className={cat === k ? 'on' : ''} onClick={() => setCat(k)}>{l}</button>)}</div>
        </div>
      )}
      {!edit && xf && (
        <div className="fin-xf fin-noprint"><I n="zap" size={14} /> Đang lọc theo {xf.kind === 'company' ? 'đơn vị' : 'kỳ'}: <b>{xf.label}</b> – nhấn lại vào biểu đồ hoặc <button type="button" className="link" onClick={() => setXf(null)}>bỏ lọc</button></div>
      )}
      {edit && <div className="fin-hint fin-noprint"><I n="info" size={14} /> Kéo thả các ô để sắp xếp · dùng nút <b>⇔</b> để đổi độ rộng · <I n="edit" size={12} /> để chọn lại chỉ số</div>}
      {!cur ? <div className="card"><Empty>Chưa có dashboard. Bấm <b>Tạo mới</b> để chọn các chỉ số muốn theo dõi.</Empty></div> : (
        <>
          {!edit && <FinBanner companies={isBlock || isMulti ? viewComps : dashComps} pickList={dashComps} blocks={blocks} value={xf?.kind === 'company' ? String(xf.id) : company} onChange={(v) => { setXf(null); setCompany(v); }} canAll={meta.can_group || dashComps.length > 1}
            withData={new Set(Object.values(data).flatMap((x) => Object.keys(x.d?.by_company || {}).map(Number)))}
            sub={`${cur.name}${range.from ? ` · từ ${range.from.split('-').reverse().join('/')}` : ''}${asOf ? ` · đến ${asOf.split('-').reverse().join('/')}` : ' · kỳ mới nhất của từng báo cáo'}${cmpMode ? (cmpMode === 'yoy' ? ' · so cùng kỳ năm trước' : ' · so kỳ liền trước') : ''}${cat ? ` · nhóm ${cat}` : ''}${view ? (view === 'ytd' ? ' · lũy kế' : ' · số trong kỳ') : ''}${loading ? ' · đang tải…' : ''}`} />}
          {!widgets.length && <div className="card"><Empty>Dashboard trống – bấm <b>Thêm chỉ số</b> hoặc <b>Gợi ý nhanh</b>.</Empty></div>}
          <PalCtx.Provider value={THEMES[theme]?.pal || THEMES.amaccao.pal}>
          <div className={`fin-board fin-th-${theme}`}>
            {widgets.map((w, i) => visible(w) && (
              <div key={w.id} className={`fin-w s${w.size || 1} ${edit ? 'editing' : ''} ${drag === i ? 'dragging' : ''}`}
                draggable={!!edit} onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={(e) => edit && e.preventDefault()} onDrop={() => { move(drag, i); setDrag(null); }}>
                {edit && (
                  <div className="fin-w-tools">
                    <button type="button" title="Đổi độ rộng" onClick={() => setW(widgets.map((x) => (x.id === w.id ? { ...x, size: ((x.size || 1) % 4) + 1 } : x)))}>⇔ {w.size || 1}/4</button>
                    {w.type !== 'insights' && <button type="button" title="Sửa" onClick={() => setWModal({ w })}><I n="edit" size={13} /></button>}
                    <button type="button" title="Xóa" onClick={() => setW(widgets.filter((x) => x.id !== w.id))}><I n="x" size={13} /></button>
                  </div>
                )}
                <Widget w={w} pack={data[w.tpl]} insights={insights} companies={coList} onQuick={!edit ? quick : null} canSave={!!dash?.can_edit} act={!edit ? act : null} onZoom={!edit ? () => setZoom(w) : null} />
              </div>
            ))}
          </div>
          {zoom && (
            <Modal title={zoom.title || 'Biểu đồ'} onClose={() => setZoom(null)} wide>
              <BigCtx.Provider value={2}><div className={`fin-zoom fin-th-${theme}`}><div className="fin-w"><Widget w={zoom} pack={data[zoom.tpl]} insights={insights} companies={coList} act={act} /></div></div></BigCtx.Provider>
            </Modal>
          )}
          {detail && <FinDetail {...detail} companies={coList} onClose={() => setDetail(null)} onCompany={(id, l) => { setDetail(null); act.onCompany(id, l); }} />}
          </PalCtx.Provider>
        </>
      )}
      {scope && <ScopeModal companies={coList} value={edit?.company_ids || []} canManage={meta.can_manage} onClose={() => setScope(false)}
        onSave={(ids, list2) => { setEdit({ ...edit, company_ids: ids }); if (list2) setCoList(list2); setScope(false); }} />}
      {gallery && (
        <Modal title="Chọn bộ dashboard mẫu" onClose={() => setGallery(false)} wide>
          <div className="fin-gal">{GALLERY.map((g) => {
            const missing = [...new Set(g.widgets.map((w) => w.tpl).filter(Boolean))].filter((c) => !codeId[c]);
            return (
              <button key={g.key} type="button" className={`fin-gal-i fin-gal-${g.theme}`} onClick={() => (edit ? setEdit({ ...edit, theme: g.theme, widgets: g.widgets.map((w) => ({ ...w, id: uid() })) }) || setGallery(false) : fromGallery(g))}>
                <div className="fin-gal-sw">{THEMES[g.theme].pal.slice(0, 5).map((c) => <i key={c} style={{ background: c }} />)}</div>
                <b><I n={g.icon} size={15} /> {g.name}</b><small>{g.desc}</small>
                <div className="fin-gal-types">{[...new Set(g.widgets.map((w) => TYPES[w.type][0]))].slice(0, 6).join(' · ')}</div>
                {missing.length > 0 && <div className="fr-amber" style={{ fontSize: 11.5 }}>Chưa có mẫu: {missing.join(', ')}</div>}
              </button>
            );
          })}</div>
        </Modal>
      )}
      {wModal && <WidgetModal init={wModal.w} suggest={wModal.suggest} tpls={tpls.data} has={widgets} onClose={() => setWModal(null)} onSave={upsertW} onAddMany={(ws) => { setW([...widgets, ...ws]); setWModal(null); }} />}
    </>
  );
}

/* ================================ các loại ô ================================ */
const TT = ({ active, payload, label }) => (active && payload?.length ? (
  <div className="fin-tt"><b>{label ?? payload[0]?.payload?.name}</b>{payload.map((p, i) => <div key={`${p.dataKey}${i}`}><i style={{ background: p.color || p.payload?.fill }} />{p.name}: <b>{p.unit === '%' ? pctTxt(p.value) : fmt(p.value)}</b></div>)}</div>
) : null);
const AX = { tick: { fontSize: 11, fill: 'var(--fin-axis, #667085)' } };

const ROW_TYPES = ['bars', 'pie', 'treemap', 'table', 'funnel', 'waterfall'];
function Widget({ w: w0, pack, insights, companies, onQuick, canSave, act, onZoom }) {
  const [menu, setMenu] = useState(false);
  const [path, setPath] = useState([]); // khoan sâu: chỉ tiêu cha đang mở
  if (w0.type === 'insights') return <InsightsW w={w0} items={insights} />;
  const d = pack?.d;
  const kids = d && path.length ? childrenOf(d, path[path.length - 1]) : null;
  const w = kids?.length ? { ...w0, rows: kids } : w0;
  const per = d?.periods.find((p) => p.key === d.period)?.label;
  const detail = (row) => act?.onDetail(w, row, pack);
  // nhấn vào chỉ tiêu: có chỉ tiêu con thì khoan sâu, không thì mở chi tiết
  const pick = (row) => { if (!row) return; if (d && ROW_TYPES.includes(w.type) && row !== '__top' && childrenOf(d, row).length) setPath([...path, row]); else detail(row); };
  const head = (
    <div className="fin-w-h"><b title={w0.title}>{w0.title || rowLabel(d, w0.rows?.[0])}</b>
      <span className="fin-w-hr">{per && <small>{d.accumulate === 'flow' ? (d.view === 'ytd' ? 'LK ' : 'TK ') : ''}{per}</small>}
        {onZoom && d && <button type="button" className="fin-w-menu fin-noprint" title="Phóng to" onClick={onZoom}>⤢</button>}
        {onQuick && d && <button type="button" className="fin-w-menu fin-noprint" title="Đổi chỉ tiêu / số liệu / biểu đồ" onClick={() => setMenu(!menu)}>⋮</button>}</span>
      {menu && d && <QuickMenu w={w0} d={d} canSave={canSave} onClose={() => setMenu(false)} onChange={(w2) => onQuick(w2)} />}
    </div>
  );
  if (!pack) return <>{head}<div className="fin-w-empty">Đang tải…</div></>;
  if (pack.err) return <>{head}<div className="fin-w-empty">{pack.err}</div></>;
  if (!d.period) return <>{head}<div className="fin-w-empty">Chưa có dữ liệu {d.template.code}</div></>;
  if (d.incomplete?.length && !Object.keys(d.by_company || {}).length) {
    return <>{head}<div className="fin-w-empty">Chưa tính được số {d.view === 'ytd' ? 'lũy kế' : 'trong kỳ'} vì thiếu báo cáo các kỳ trước trong năm.<br />Đổi “Chỉ tiêu phát sinh” sang <b>{d.view === 'ytd' ? 'Số trong kỳ' : 'Lũy kế'}</b> hoặc nộp bổ sung kỳ trước.</div></>;
  }
  const C = { kpi: KpiW, compare: CompareW, rank: RankW, trend: TrendW, bars: BarsW, pie: PieW, table: TableW, gauge: GaugeW, waterfall: WaterfallW, treemap: TreemapW, funnel: FunnelW, radar: RadarW, stack: StackW }[w.type] || TableW;
  return (
    <>{head}
      {path.length > 0 && <div className="fin-crumb fin-noprint"><button type="button" className="link" onClick={() => setPath(path.slice(0, -1))}>← Quay lại</button>{path.map((k) => <span key={k}> › {cut(rowLabel(d, k), 30)}</span>)}</div>}
      <C w={w} d={d} companies={companies} act={act || {}} pick={pick} detail={detail} />
    </>
  );
}
/** Khung chi tiết: số từng đơn vị, so cột so sánh / kỳ so sánh, xu hướng, file gốc */
export function FinDetail({ w, row, pack, companies, onClose, onCompany }) {
  const P = usePal();
  const d = pack?.d; if (!d) return null;
  const col = w.col === '__buckets' ? (d.columns.find((c) => c.role === 'total')?.key || w.col) : w.col;
  const a = val(d, d.values, row, col); const c = w.cmp ? val(d, d.values, row, w.cmp) : null;
  const x = d.cmp?.has ? val(d, d.cmp.values, row, col) : null;
  const list = companies.filter((co) => d.by_company[co.id]).map((co) => {
    const v = val(d, d.by_company[co.id], row, col);
    return { co, v, c: w.cmp ? val(d, d.by_company[co.id], row, w.cmp) : null, x: d.cmp?.has ? val(d, d.cmp.by_company[co.id] || {}, row, col) : null };
  }).filter((r) => r.v != null).sort((p, q) => Math.abs(q.v) - Math.abs(p.v));
  const tot = list.reduce((t, r) => t + Math.abs(r.v || 0), 0);
  const trend = d.trend.map((t) => ({ name: t.label, [cut(colLabel(d, col), 24)]: val(d, t.values, row, col), ...(w.cmp ? { [cut(colLabel(d, w.cmp), 24)]: val(d, t.values, row, w.cmp) } : {}) }));
  const ch = x ? ((a - x) / Math.abs(x)) * 100 : null;
  return (
    <Modal title={`${rowLabel(d, row)} – ${d.template.code}`} onClose={onClose} wide>
      <div className="fin-det-k">
        <div><small>{cut(colLabel(d, col), 40)} · {d.periods.find((p) => p.key === d.period)?.label}</small><b>{fmt(a)}</b><small>{d.unit}</small></div>
        {w.cmp && <div><small>{cut(colLabel(d, w.cmp), 40)}</small><b>{fmt(c)}</b><small className={pctOf(a, c) >= 100 ? 'fr-green' : 'fr-red'}>{pctTxt(pctOf(a, c))}</small></div>}
        {d.cmp?.has && <div><small>{d.cmp.label}</small><b>{fmt(x)}</b><small className={(w.invert ? ch < 0 : ch > 0) ? 'fr-green' : 'fr-red'}>{ch == null ? '–' : `${ch > 0 ? '▲' : '▼'} ${pctTxt(Math.abs(ch))}`}</small></div>}
        <div><small>Số đơn vị có số liệu</small><b>{list.length}</b><small>/{d.companies.length}</small></div>
      </div>
      {trend.length > 1 && (
        <RC width="100%" height={200}>
          <LineChart data={trend} margin={{ left: 0, right: 12, top: 8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" {...AX} /><YAxis tickFormatter={short} {...AX} width={50} /><Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
            {Object.keys(trend[0]).filter((k) => k !== 'name').map((k, i) => <Line key={k} dataKey={k} stroke={P[i]} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />)}</LineChart>
        </RC>
      )}
      <div className="table-wrap" style={{ marginTop: 8 }}><table className="fin-table">
        <thead><tr><th>Đơn vị</th><th className="num">{cut(colLabel(d, col), 24)}</th><th className="num">Tỷ trọng</th>{w.cmp && <><th className="num">{cut(colLabel(d, w.cmp), 22)}</th><th className="num">%</th></>}{d.cmp?.has && <><th className="num">{d.cmp.label}</th><th className="num">+/-</th></>}<th>File gốc</th></tr></thead>
        <tbody>{list.map((r) => { const dx = r.x ? ((r.v - r.x) / Math.abs(r.x)) * 100 : null; return (
          <tr key={r.co.id}>
            <td><button type="button" className="link" title="Lọc dashboard theo đơn vị này" onClick={() => onCompany(r.co.id, r.co.name)}>{r.co.name}</button></td>
            <td className="num">{fmt(r.v)}</td><td className="num">{tot ? pctTxt((Math.abs(r.v) / tot) * 100) : '–'}</td>
            {w.cmp && <><td className="num">{fmt(r.c)}</td><td className={`num ${pctOf(r.v, r.c) == null ? '' : pctOf(r.v, r.c) >= 100 ? 'fr-green' : pctOf(r.v, r.c) >= 80 ? 'fr-amber' : 'fr-red'}`}>{pctTxt(pctOf(r.v, r.c))}</td></>}
            {d.cmp?.has && <><td className="num">{fmt(r.x)}</td><td className={`num ${dx == null ? '' : (w.invert ? dx < 0 : dx > 0) ? 'fr-green' : 'fr-red'}`}>{dx == null ? '–' : `${dx > 0 ? '+' : ''}${pctTxt(dx)}`}</td></>}
            <td>{d.sub_ids?.[r.co.id] ? <button type="button" className="link" onClick={() => download(`/fin-reports/submissions/${d.sub_ids[r.co.id]}/file`, `${r.co.code || 'bao-cao'}-${d.template.code.replace(/[/\\]/g, '-')}`)}><I n="download" size={13} />Tải</button> : '–'}</td>
          </tr>); })}</tbody>
      </table></div>
    </Modal>
  );
}

/** Menu đổi nhanh ngay trên ô: chỉ tiêu, cột số liệu, so sánh, kiểu biểu đồ */
function QuickMenu({ w, d, canSave, onClose, onChange }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    setTimeout(() => document.addEventListener('mousedown', h), 0); return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  const single = SINGLE.includes(w.type);
  const cols = d.columns.filter((c) => c.type !== 'text' && c.role !== 'note');
  const aging = d.template.kind === 'aging';
  const rows = [{ key: '__top', label: 'Tổng các dòng cấp cao nhất', level: 0 }, ...d.rows];
  // đổi chỉ tiêu: tiêu đề đổi theo tên chỉ tiêu mới
  const setRow = (k) => {
    onChange({ ...w, rows: single ? [k] : w.rows.includes(k) ? w.rows.filter((x) => x !== k) : [...w.rows, k], ...(single ? { title: rowLabel(d, k) } : {}) });
  };
  return (
    <div className="fin-qm" ref={ref}>
      <div className="fin-qm-h"><b>Đổi nhanh</b><button type="button" onClick={onClose}><I n="x" size={14} /></button></div>
      <label>Chỉ tiêu{!single && ' (chọn nhiều)'}
        {single ? (
          <select value={w.rows[0] || ''} onChange={(e) => setRow(e.target.value)}>{rows.map((r) => <option key={r.key} value={r.key}>{'\u00a0\u00a0'.repeat(r.level || 0)}{cut(r.label, 60)}</option>)}</select>
        ) : (
          <div className="fin-qm-rows">{rows.map((r) => <label key={r.key} style={{ paddingLeft: 4 + (r.level || 0) * 10 }}><input type="checkbox" checked={w.rows.includes(r.key)} onChange={() => setRow(r.key)} />{cut(r.label, 50)}</label>)}</div>
        )}
      </label>
      <label>Số liệu hiển thị
        <select value={w.col || ''} onChange={(e) => onChange({ ...w, col: e.target.value })}>
          {aging && <><option value="__overdue">Nợ quá hạn</option><option value="__bad">Nợ xấu</option>{['pie', 'stack'].includes(w.type) && <option value="__buckets">Cơ cấu tuổi nợ</option>}</>}
          {cols.map((c) => <option key={c.key} value={c.key}>{cut(c.label, 50)}</option>)}
        </select></label>
      {w.type !== 'pie' && <label>So sánh với
        <select value={w.cmp || ''} onChange={(e) => onChange({ ...w, cmp: e.target.value })}>
          <option value="">— Không so sánh —</option>{cols.filter((c) => c.key !== w.col).map((c) => <option key={c.key} value={c.key}>{cut(c.label, 50)}</option>)}
        </select></label>}
      {CHARTS[w.type] && <div className="fin-chartpick">{CHARTS[w.type].map(([k, l]) => <button key={k} type="button" title={l} className={(w.chart || CHARTS[w.type][0][0]) === k ? 'on' : ''} onClick={() => onChange({ ...w, chart: k })}><ChartIcon k={k} /></button>)}</div>}
      <div className="fin-qm-f">{canSave ? 'Tự lưu vào dashboard' : 'Chỉ áp dụng tạm cho bạn – bấm “Sao chép” để lưu thành dashboard riêng'}</div>
    </div>
  );
}

/** Chọn đơn vị hiển thị trên dashboard + sắp xếp khối công ty */
function ScopeModal({ companies, value, canManage, onClose, onSave }) {
  const toast = useToast();
  const [sel, setSel] = useState(new Set(value));
  const [blk, setBlk] = useState(Object.fromEntries(companies.map((c) => [c.id, c.block || ''])));
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const n = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const groups = {};
  for (const c of companies.filter((x) => !q || n(`${x.name} ${x.code} ${blk[x.id]}`).includes(n(q)))) (groups[blk[c.id] || 'Chưa xếp khối'] ||= []).push(c);
  const names = [...new Set(Object.values(blk).filter(Boolean))].sort();
  const toggle = (ids, on) => { const s2 = new Set(sel); ids.forEach((i) => (on ? s2.add(i) : s2.delete(i))); setSel(s2); };
  const changed = companies.some((c) => (c.block || '') !== (blk[c.id] || ''));
  const save = async () => {
    setBusy(true);
    try {
      let list2 = null;
      if (changed) {
        await api.put('/fin-reports/company-blocks', { items: companies.filter((c) => (c.block || '') !== (blk[c.id] || '')).map((c) => ({ id: c.id, block: blk[c.id] || null })) });
        list2 = companies.map((c) => ({ ...c, block: blk[c.id] || null }));
        toast('Đã lưu khối công ty');
      }
      onSave([...sel], list2);
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Đơn vị hiển thị trên dashboard" onClose={onClose} wide
      footer={<><span className="muted" style={{ marginRight: 'auto', fontSize: 12.5 }}>{sel.size ? `Đã chọn ${sel.size} đơn vị` : 'Không chọn = tất cả đơn vị (công ty mới tự có mặt)'}</span><button type="button" className="btn btn-ghost" onClick={onClose}>Hủy</button><button type="button" className="btn" disabled={busy} onClick={save}>Áp dụng</button></>}>
      <div className="fin-hint" style={{ margin: '0 0 10px' }}><I n="info" size={14} /> Tích các đơn vị muốn theo dõi trên dashboard này (vd chỉ khối Môi trường). {canManage && 'Gõ tên khối ở ô bên phải để xếp công ty vào khối – dùng cho “Hợp nhất theo khối”.'}</div>
      <div className="wp-search" style={{ marginBottom: 8 }}><I n="search" size={15} /><input placeholder="Tìm đơn vị / khối…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <datalist id="fin-blocks">{names.map((b) => <option key={b} value={b} />)}</datalist>
      <div className="fin-scope">{Object.entries(groups).sort(([a], [b]) => (a === 'Chưa xếp khối') - (b === 'Chưa xếp khối') || a.localeCompare(b, 'vi')).map(([g, cs]) => {
        const all = cs.every((c) => sel.has(c.id));
        return (
          <div key={g} className="fin-scope-g">
            <label className="fin-scope-gh"><input type="checkbox" checked={all} onChange={(e) => toggle(cs.map((c) => c.id), e.target.checked)} /><b>{g}</b><small>{cs.length} đơn vị</small></label>
            {cs.map((c) => (
              <div key={c.id} className={`fin-scope-i ${sel.has(c.id) ? 'on' : ''}`}>
                <label><input type="checkbox" checked={sel.has(c.id)} onChange={(e) => toggle([c.id], e.target.checked)} /><span>{c.name}</span><small>{c.code}</small></label>
                {canManage && <input list="fin-blocks" className="fin-scope-b" placeholder="Khối…" value={blk[c.id]} onChange={(e) => setBlk({ ...blk, [c.id]: e.target.value })} />}
              </div>
            ))}
          </div>
        );
      })}</div>
    </Modal>
  );
}

/** dòng của ô: "__each" = tất cả dòng cấp cao nhất của báo cáo */
const rowsOf = (w, d) => (w.rows?.includes('__each') ? topRows(d).map((r) => r.key) : w.rows || []);

function KpiW({ w, d, detail }) {
  const P = usePal();
  const row = w.rows[0];
  const cv = d.cmp?.has ? val(d, d.cmp.values, row, w.col) : null;
  const cch = cv && val(d, d.values, row, w.col) != null ? ((val(d, d.values, row, w.col) - cv) / Math.abs(cv)) * 100 : null;
  const a = val(d, d.values, row, w.col); const c = w.cmp ? val(d, d.values, row, w.cmp) : null;
  const p = pctOf(a, c);
  const pv = prevValues(d); const b = pv ? val(d, pv.values, row, w.col) : null;
  const ch = b && a != null ? ((a - b) / Math.abs(b)) * 100 : null;
  const tone = p == null || (w.ratio && !w.invert) ? '' : w.ratio ? (p > 20 ? 'fr-red' : p > 10 ? 'fr-amber' : 'fr-green') : w.invert ? (p > 110 ? 'fr-red' : p > 100 ? 'fr-amber' : 'fr-green') : p < 80 ? 'fr-red' : p < 100 ? 'fr-amber' : 'fr-green';
  const spark = d.trend.map((t) => ({ name: t.label, v: val(d, t.values, row, w.col) }));
  return (
    <div className="fin-wk">
      {(() => { const bn = bigNum(a, d.unit); return (
        <div className="fin-wk-v fin-click" title={`${fmt(a)} ${d.unit || ''} – nhấn để xem chi tiết`} onClick={() => detail(row)}>{bn.v}{bn.u && <small> {bn.u}</small>}</div>
      ); })()}
      {typeof a === 'number' && <div className="fin-wk-x">{fmt(a)} {d.unit || 'đồng'}</div>}
      <div className="fin-wk-s">
        {p != null && <span className={`fin-pill ${tone}`}>{pctTxt(p)}</span>}
        {p != null && <span>{w.ratio ? 'trên tổng' : `so với ${cut(colLabel(d, w.cmp), 22)}`}</span>}
        {cch != null ? <span className={`fin-chg ${(w.invert ? cch < 0 : cch > 0) ? 'fr-green' : 'fr-red'}`}>{cch > 0 ? '▲' : '▼'} {pctTxt(Math.abs(cch))} vs {d.cmp.label}</span>
          : ch != null && <span className={`fin-chg ${(w.invert ? ch < 0 : ch > 0) ? 'fr-green' : 'fr-red'}`}>{ch > 0 ? '▲' : '▼'} {pctTxt(Math.abs(ch))} vs {pv.label}</span>}
      </div>
      {spark.filter((x) => x.v != null).length > 1 && (
        <RC className="fin-spark" width="100%" height={46}><AreaChart data={spark}><defs><linearGradient id={`g${w.id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={P[0]} stopOpacity={0.35} /><stop offset="1" stopColor={P[0]} stopOpacity={0} /></linearGradient></defs><Area dataKey="v" name={cut(colLabel(d, w.col), 20)} stroke={P[0]} strokeWidth={2} fill={`url(#g${w.id})`} connectNulls /><Tooltip content={<TT />} /></AreaChart></RC>
      )}
    </div>
  );
}

/** cột đứng / ngang / đường cho một chuỗi nhóm (tên → giá trị, so sánh) */
function SeriesChart({ data, aL, cL, chart = 'column', invert, height = 260, onPick, hl, xL }) {
  const click = onPick ? (st) => st?.activePayload?.[0] && onPick(st.activePayload[0].payload) : undefined;
  const dim = (x) => (hl && x.name !== hl ? 0.35 : 1);
  const P = usePal();
  const many = data.length > 5;
  if (chart === 'line' || chart === 'area') {
    return (
      <RC width="100%" height={height}>
        <ComposedChart data={data} margin={{ left: 0, right: 12, top: 8 }} onClick={click} style={{ cursor: onPick ? 'pointer' : undefined }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--fin-grid, #e9ecf2)" /><XAxis dataKey="name" {...AX} interval={0} angle={many ? -30 : 0} textAnchor={many ? 'end' : 'middle'} height={many ? 56 : 30} />
          <YAxis tickFormatter={short} {...AX} width={50} /><Tooltip content={<TT />} />{(cL || xL) && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {chart === 'area' ? <Area dataKey={aL} stroke={P[0]} fill={P[0]} fillOpacity={0.18} strokeWidth={2.5} /> : <Line dataKey={aL} stroke={P[0]} strokeWidth={2.5} dot={{ r: 3 }} />}
          {cL && <Line dataKey={cL} stroke={P[1]} strokeDasharray="5 4" strokeWidth={2} dot={false} />}
          {xL && <Line dataKey={xL} stroke={P[3]} strokeDasharray="2 3" strokeWidth={2} dot={false} />}
        </ComposedChart>
      </RC>
    );
  }
  if (chart === 'combo') {
    const rows = data.map((x) => ({ ...x, '% so sánh': pctOf(x[aL], x[cL]) }));
    return (
      <RC width="100%" height={height}>
        <ComposedChart data={rows} margin={{ left: 0, right: 0, top: 8 }} onClick={click} style={{ cursor: onPick ? 'pointer' : undefined }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--fin-grid, #e9ecf2)" /><XAxis dataKey="name" {...AX} interval={0} angle={many ? -30 : 0} textAnchor={many ? 'end' : 'middle'} height={many ? 56 : 30} />
          <YAxis yAxisId="l" tickFormatter={short} {...AX} width={50} /><YAxis yAxisId="r" orientation="right" tickFormatter={(x) => `${Math.round(x)}%`} {...AX} width={40} />
          <Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
          {cL && <Bar yAxisId="l" dataKey={cL} fill={P[2]} fillOpacity={0.35} radius={[3, 3, 0, 0]} />}<Bar yAxisId="l" dataKey={aL} fill={P[0]} radius={[3, 3, 0, 0]}>{rows.map((x, i) => <Cell key={i} fillOpacity={dim(x)} />)}</Bar>
          {cL && <Line yAxisId="r" dataKey="% so sánh" unit="%" stroke={P[1]} strokeWidth={2.5} dot={{ r: 3 }} />}
        </ComposedChart>
      </RC>
    );
  }
  const horiz = chart === 'bar';
  return (
    <RC width="100%" height={horiz ? Math.max(200, data.length * (cL ? 40 : 30)) : height}>
      <BarChart data={data} layout={horiz ? 'vertical' : 'horizontal'} margin={{ left: horiz ? 8 : 0, right: 16, top: 8 }} onClick={click} style={{ cursor: onPick ? 'pointer' : undefined }}>
        <CartesianGrid strokeDasharray="3 3" vertical={horiz} horizontal={!horiz} stroke="var(--fin-grid, #e9ecf2)" />
        {horiz ? <><XAxis type="number" tickFormatter={short} {...AX} /><YAxis type="category" dataKey="name" width={150} {...AX} /></>
          : <><XAxis dataKey="name" {...AX} interval={0} angle={many ? -30 : 0} textAnchor={many ? 'end' : 'middle'} height={many ? 56 : 30} /><YAxis tickFormatter={short} {...AX} width={50} /></>}
        <Tooltip content={<TT />} />{(cL || xL) && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {cL && <Bar dataKey={cL} fill={P[2]} fillOpacity={0.35} radius={horiz ? [0, 3, 3, 0] : [3, 3, 0, 0]} barSize={horiz ? 12 : undefined} />}
        {xL && <Bar dataKey={xL} fill={P[3]} fillOpacity={0.55} radius={horiz ? [0, 3, 3, 0] : [3, 3, 0, 0]} barSize={horiz ? 10 : undefined} />}
        <Bar dataKey={aL} fill={invert ? P[6] : P[0]} radius={horiz ? [0, 3, 3, 0] : [3, 3, 0, 0]} barSize={horiz ? 12 : undefined}>{data.map((x, i) => <Cell key={i} fillOpacity={dim(x)} />)}</Bar>
      </BarChart>
    </RC>
  );
}

function CompareW({ w, d, companies, act }) {
  const row = w.rows[0]; const aL = cut(colLabel(d, w.col), 26); const cL = w.cmp ? cut(colLabel(d, w.cmp), 26) : '';
  const xL = !w.cmp && d.cmp?.has ? d.cmp.label : '';
  if (d.company !== 'all' && !act.company) return <div className="fin-w-empty">Chọn “Hợp nhất” để so sánh các đơn vị</div>;
  const rows = companies.filter((c) => d.by_company[c.id]).map((c) => ({ name: unitName(c), _id: c.id, _n: c.name, [aL]: val(d, d.by_company[c.id], row, w.col), ...(w.cmp ? { [cL]: val(d, d.by_company[c.id], row, w.cmp) } : {}), ...(xL ? { [xL]: val(d, d.cmp.by_company[c.id], row, w.col) } : {}) }))
    .filter((x) => x[aL] != null).sort((x, y) => (w.invert ? x[aL] - y[aL] : y[aL] - x[aL]));
  if (!rows.length) return <div className="fin-w-empty">Chưa có đơn vị nào có số liệu</div>;
  const hl = act.company ? unitName(companies.find((c) => c.id === act.company) || {}) : null;
  return <SeriesChart data={rows} aL={aL} cL={cL} xL={xL} chart={w.chart || 'column'} invert={w.invert} hl={hl} onPick={(x) => act.onCompany?.(x._id, x._n)} />;
}

function RankW({ w, d, companies, act }) {
  const row = w.rows[0];
  if (d.company !== 'all' && !act.company) return <div className="fin-w-empty">Chọn “Hợp nhất” để xếp hạng</div>;
  const list = companies.filter((c) => d.by_company[c.id]).map((c) => {
    const a = val(d, d.by_company[c.id], row, w.col); const b = w.cmp ? val(d, d.by_company[c.id], row, w.cmp) : null;
    return { c, a, b, p: pctOf(a, b) };
  }).filter((x) => x.a != null).sort((x, y) => ((w.cmp ? (y.p ?? -1e9) - (x.p ?? -1e9) : y.a - x.a) * (w.invert ? -1 : 1)));
  if (!list.length) return <div className="fin-w-empty">Chưa có số liệu</div>;
  const max = Math.max(...list.map((x) => (w.cmp ? x.p ?? 0 : Math.abs(x.a))), w.cmp ? 100 : 1);
  return (
    <div className="table-wrap fin-rank"><table><tbody>{list.map((x, i) => {
      const pv = w.cmp ? x.p : Math.abs(x.a);
      return (
        <tr key={x.c.id} className={`fin-click ${act.company === x.c.id ? 'fin-sel' : ''}`} title="Nhấn để lọc cả dashboard theo đơn vị này" onClick={() => act.onCompany?.(x.c.id, x.c.name)}>
          <td className="fin-rank-n">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</td>
          <td title={x.c.name}>{cut(x.c.name, 34)}</td>
          <td className="num">{short(x.a)}</td>
          <td style={{ width: '34%' }}><div className="fin-bar"><span className={!w.cmp ? 'n' : x.p < 80 ? 'r' : x.p < 100 ? 'a' : 'g'} style={{ width: `${Math.min(100, ((pv || 0) / max) * 100)}%` }} /><em>{w.cmp ? pctTxt(x.p) : ''}</em></div></td>
        </tr>
      );
    })}</tbody></table></div>
  );
}

function TrendW({ w, d, act }) {
  const rows0 = rowsOf(w, d);
  const series = rows0.length > 1 || !w.cmp ? rows0.map((r) => ({ key: cut(rowLabel(d, r), 26), row: r, col: w.col })) : [{ key: cut(colLabel(d, w.col), 26), row: rows0[0], col: w.col }, { key: cut(colLabel(d, w.cmp), 26), row: rows0[0], col: w.cmp }];
  const rows = d.trend.map((t) => ({ name: t.label, _end: endOf(d, t.period), ...Object.fromEntries(series.map((s) => [s.key, val(d, t.values, s.row, s.col)])) }));
  if (rows.length < 2) return <div className="fin-w-empty">Cần dữ liệu từ 2 kỳ trở lên</div>;
  const onPick = (x) => act.onPeriod?.(x._end, x.name);
  if (w.chart === 'combo' && series.length === 2 && w.cmp) return <SeriesChart data={rows} aL={series[0].key} cL={series[1].key} chart="combo" onPick={onPick} hl={act.period} />;
  return <MultiSeries data={rows} keys={series.map((s) => s.key)} chart={w.chart || 'line'} onPick={onPick} />;
}
/** nhiều chuỗi theo trục (kỳ / chỉ tiêu): đường, miền, cột nhóm, cột chồng */
function MultiSeries({ data, keys, chart, horiz, height = 260, onPick }) {
  const click = onPick ? (st) => st?.activePayload?.[0] && onPick(st.activePayload[0].payload) : undefined;
  const P = usePal();
  const stacked = chart === 'stacked' || chart === 'stacked100' || chart === 'area';
  const Chart = chart === 'line' || chart === 'area' ? ComposedChart : BarChart;
  const many = data.length > 6;
  return (
    <RC width="100%" height={horiz ? Math.max(220, data.length * 30) : height}>
      <Chart data={data} layout={horiz ? 'vertical' : 'horizontal'} stackOffset={chart === 'stacked100' ? 'expand' : undefined} margin={{ left: horiz ? 8 : 0, right: 14, top: 8 }} onClick={click} style={{ cursor: onPick ? 'pointer' : undefined }}>
        <CartesianGrid strokeDasharray="3 3" vertical={!!horiz} horizontal={!horiz} stroke="var(--fin-grid, #e9ecf2)" />
        {horiz ? <><XAxis type="number" tickFormatter={chart === 'stacked100' ? (x) => `${Math.round(x * 100)}%` : short} {...AX} /><YAxis type="category" dataKey="name" width={140} {...AX} /></>
          : <><XAxis dataKey="name" {...AX} interval={0} angle={many ? -30 : 0} textAnchor={many ? 'end' : 'middle'} height={many ? 56 : 30} /><YAxis tickFormatter={chart === 'stacked100' ? (x) => `${Math.round(x * 100)}%` : short} {...AX} width={50} /></>}
        <Tooltip content={<TT />} /><Legend wrapperStyle={{ fontSize: 12 }} />
        {keys.map((k, i) => (chart === 'line' ? <Line key={k} dataKey={k} stroke={P[i % P.length]} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
          : chart === 'area' ? <Area key={k} dataKey={k} stackId={stacked ? 'a' : undefined} stroke={P[i % P.length]} fill={P[i % P.length]} fillOpacity={0.25} strokeWidth={2} connectNulls />
            : <Bar key={k} dataKey={k} stackId={stacked ? 'a' : undefined} fill={P[i % P.length]} radius={stacked ? 0 : horiz ? [0, 3, 3, 0] : [3, 3, 0, 0]} />))}
      </Chart>
    </RC>
  );
}

function BarsW({ w, d, pick }) {
  const aL = cut(colLabel(d, w.col), 26); const cL = w.cmp ? cut(colLabel(d, w.cmp), 26) : '';
  const xL = !w.cmp && d.cmp?.has ? d.cmp.label : '';
  const rows = rowsOf(w, d).map((r) => ({ name: cut(rowLabel(d, r), 24), _row: r, [aL]: val(d, d.values, r, w.col), ...(w.cmp ? { [cL]: val(d, d.values, r, w.cmp) } : {}), ...(xL ? { [xL]: val(d, d.cmp.values, r, w.col) } : {}) }));
  return <SeriesChart data={rows} aL={aL} cL={cL} xL={xL} chart={w.chart || 'bar'} onPick={(x) => pick(x._row)} />;
}

function PieW({ w, d, pick }) {
  const P = usePal();
  const slices = w.col === '__buckets'
    ? bucketCols(d).map((c) => ({ name: c.label.replace(/^Trong đó: – /, ''), value: val(d, d.values, w.rows[0], c.key) }))
    : (w.cols?.length ? w.cols.map((c) => ({ name: colLabel(d, c), value: val(d, d.values, w.rows[0], c) })) : rowsOf(w, d).map((r) => ({ name: rowLabel(d, r), _row: r, value: val(d, d.values, r, w.col) })));
  const data = slices.filter((x) => x.value && x.value > 0);
  if (!data.length) return <div className="fin-w-empty">Chưa có số liệu dương để vẽ</div>;
  const total = data.reduce((s, x) => s + x.value, 0);
  const half = w.chart === 'half'; const full = w.chart === 'pie';
  return (
    <div style={{ position: 'relative' }}>
      <RC width="100%" height={half ? 220 : 270}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" cy={half ? '78%' : '45%'} startAngle={half ? 180 : 90} endAngle={half ? 0 : -270}
            onClick={(x) => pick(x?._row || x?.payload?._row || w.rows[0])} style={{ cursor: 'pointer' }}
            innerRadius={full ? 0 : half ? '70%' : '55%'} outerRadius={half ? '125%' : '85%'} paddingAngle={full ? 0 : 2} stroke="var(--fin-card, #fff)"
            label={full ? ({ percent }) => (percent > 0.05 ? `${Math.round(percent * 100)}%` : '') : false} labelLine={false}>
            {data.map((x, i) => <Cell key={x.name} fill={P[i % P.length]} />)}
          </Pie>
          <Tooltip formatter={(x) => `${fmt(x)} (${pctTxt((x / total) * 100)})`} /><Legend wrapperStyle={{ fontSize: 11 }} />
        </PieChart>
      </RC>
      {!full && <div className={`fin-pie-c ${half ? 'half' : ''}`}><b>{short(total)}</b><small>Tổng</small></div>}
    </div>
  );
}

/** Đồng hồ bán nguyệt: % hoàn thành */
function GaugeW({ w, d, detail }) {
  const P = usePal();
  const a = val(d, d.values, w.rows[0], w.col); const c = w.cmp ? val(d, d.values, w.rows[0], w.cmp) : null;
  const p = pctOf(a, c);
  if (p == null) return <div className="fin-w-empty">Cần cột so sánh (kế hoạch) để tính %</div>;
  const good = w.invert ? p <= 100 : p >= 100; const mid = w.invert ? p <= 110 : p >= 80;
  const color = good ? '#2a9d8f' : mid ? '#e9a23b' : '#d1495b';
  const shown = Math.min(p, 150);
  const data = [{ v: shown, fill: color }, { v: 150 - shown, fill: 'var(--fin-track, #eef0f4)' }];
  return (
    <div style={{ position: 'relative', cursor: 'pointer' }} onClick={() => detail(w.rows[0])} title="Nhấn để xem chi tiết">
      <RC width="100%" height={150}>
        <PieChart><Pie data={data} dataKey="v" cy="88%" startAngle={180} endAngle={0} innerRadius="95%" outerRadius="135%" stroke="none" isAnimationActive={false}>{data.map((x, i) => <Cell key={i} fill={x.fill} />)}</Pie></PieChart>
      </RC>
      <div className="fin-gauge-c"><b style={{ color }}>{pctTxt(p)}</b><small>{short(a)} / {short(c)} · {cut(colLabel(d, w.cmp), 24)}</small></div>
      <div className="fin-gauge-s"><span>0%</span><span style={{ color: P[0] }}>100% = mốc {Math.round((100 / 150) * 100)}% cung</span><span>150%</span></div>
    </div>
  );
}

/** Thác nước: từ doanh thu → lợi nhuận (dòng chi phí trừ đi, dòng lợi nhuận / tổng là cột đầy) */
const WF_TOTAL = /^(doanh thu thuan|loi nhuan|tong loi nhuan|lai|lo |tien .*(dau|cuoi) ky|tong cong|tong tai san|luu chuyen tien thuan trong ky)/;
const WF_NEG = /(chi phi|gia von|giam tru|thue|khau hao|tra |chi tra)/;
const nrm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/^\s*[\dIVXivx]+[.)]\s*/, '').trim();
function WaterfallW({ w, d, detail }) {
  const P = usePal();
  let run = 0; const data = [];
  rowsOf(w, d).forEach((r, i) => {
    const x = val(d, d.values, r, w.col); if (x == null) return;
    const lab = nrm(rowLabel(d, r));
    const total = i === 0 || WF_TOTAL.test(lab);
    if (total) { run = x; data.push({ _row: r, name: cut(rowLabel(d, r), 18), base: Math.min(0, x), v: Math.abs(x), raw: x, kind: 'total' }); return; }
    const delta = WF_NEG.test(lab) ? -Math.abs(x) : x;
    const from = run; run += delta;
    data.push({ _row: r, name: cut(rowLabel(d, r), 18), base: Math.min(from, run), v: Math.abs(delta), raw: delta, kind: delta >= 0 ? 'up' : 'down' });
  });
  if (data.length < 2) return <div className="fin-w-empty">Chọn ít nhất 2 chỉ tiêu có số liệu</div>;
  const col = { total: P[0], up: '#2a9d8f', down: '#d1495b' };
  return (
    <RC width="100%" height={300}>
      <BarChart data={data} margin={{ left: 0, right: 10, top: 18 }} onClick={(st) => st?.activePayload?.[0] && detail(st.activePayload[0].payload._row)} style={{ cursor: 'pointer' }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--fin-grid, #e9ecf2)" />
        <XAxis dataKey="name" {...AX} interval={0} angle={data.length > 6 ? -28 : 0} textAnchor={data.length > 6 ? 'end' : 'middle'} height={data.length > 6 ? 70 : 30} />
        <YAxis tickFormatter={short} {...AX} width={52} /><ReferenceLine y={0} stroke="#a0a4ab" />
        <Tooltip content={({ active, payload }) => (active && payload?.length ? <div className="fin-tt"><b>{payload[0].payload.name}</b><div>{fmt(payload[0].payload.raw)}</div></div> : null)} />
        <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
        <Bar dataKey="v" stackId="w" radius={[3, 3, 0, 0]}>
          {data.map((x, i) => <Cell key={i} fill={col[x.kind]} />)}
          <LabelList dataKey="raw" position="top" formatter={short} style={{ fontSize: 10.5, fill: 'var(--fin-axis, #667085)' }} />
        </Bar>
      </BarChart>
    </RC>
  );
}

/** Treemap cơ cấu */
function TreemapW({ w, d, pick }) {
  const P = usePal();
  const data = rowsOf(w, d).map((r, i) => ({ _row: r, name: cut(rowLabel(d, r), 30), size: Math.abs(val(d, d.values, r, w.col) || 0), fill: P[i % P.length] })).filter((x) => x.size > 0);
  if (!data.length) return <div className="fin-w-empty">Chưa có số liệu</div>;
  const total = data.reduce((s, x) => s + x.size, 0);
  const Box = (props) => {
    const { x, y, width, height, name, size, fill } = props;
    if (!name || width < 2) return null;
    return (
      <g><rect x={x} y={y} width={width} height={height} fill={fill} stroke="var(--fin-card, #fff)" strokeWidth={2} rx={4} />
        {width > 70 && height > 34 && <><text x={x + 7} y={y + 17} fill="#fff" fontSize={11.5} fontWeight={600}>{cut(name, Math.floor(width / 7))}</text>
          <text x={x + 7} y={y + 32} fill="#fff" fontSize={11} opacity={0.9}>{short(size)} · {pctTxt((size / total) * 100)}</text></>}
      </g>
    );
  };
  return <RC width="100%" height={280}><Treemap data={data} dataKey="size" isAnimationActive={false} content={<Box />} onClick={(n) => n?._row && pick(n._row)} style={{ cursor: 'pointer' }}><Tooltip content={({ active, payload }) => (active && payload?.length ? <div className="fin-tt"><b>{payload[0].payload.name}</b><div>{fmt(payload[0].payload.size)} · {pctTxt((payload[0].payload.size / total) * 100)}</div></div> : null)} /></Treemap></RC>;
}

/** Phễu: các bước giảm dần (doanh số → tiền về → thu hồi…) */
function FunnelW({ w, d, detail }) {
  const P = usePal();
  const data = rowsOf(w, d).map((r, i) => ({ _row: r, name: cut(rowLabel(d, r), 26), value: Math.abs(val(d, d.values, r, w.col) || 0), fill: P[i % P.length] })).filter((x) => x.value > 0);
  if (!data.length) return <div className="fin-w-empty">Chưa có số liệu</div>;
  return (
    <RC width="100%" height={260}>
      <FunnelChart><Tooltip content={<TT />} />
        <Funnel data={data} dataKey="value" nameKey="name" isAnimationActive={false} onClick={(x) => detail(x?._row || x?.payload?._row)} style={{ cursor: 'pointer' }}>
          <LabelList position="center" fill="#fff" stroke="none" fontSize={11.5} formatter={short} />
          <LabelList position="right" dataKey="name" fill="var(--fin-axis, #667085)" stroke="none" fontSize={11.5} />
        </Funnel>
      </FunnelChart>
    </RC>
  );
}

/** Radar: so sánh nhiều chỉ tiêu giữa các đơn vị (% so với cột so sánh, hoặc % so với đơn vị lớn nhất) */
function RadarW({ w, d, companies }) {
  const P = usePal();
  const rows = rowsOf(w, d);
  const units = d.company === 'all' ? companies.filter((c) => d.by_company[c.id]).slice(0, 5).map((c) => ({ key: unitName(c), v: d.by_company[c.id] })) : [{ key: 'Đơn vị', v: d.values }];
  if (!units.length || rows.length < 3) return <div className="fin-w-empty">Cần ít nhất 3 chỉ tiêu và có số liệu</div>;
  const data = rows.map((r) => {
    const o = { name: cut(rowLabel(d, r), 18) };
    const max = Math.max(...units.map((u) => Math.abs(val(d, u.v, r, w.col) || 0)), 1);
    for (const u of units) { const a = val(d, u.v, r, w.col); o[u.key] = w.cmp ? pctOf(a, val(d, u.v, r, w.cmp)) ?? 0 : ((Math.abs(a || 0)) / max) * 100; }
    return o;
  });
  return (
    <RC width="100%" height={290}>
      <RadarChart data={data} outerRadius="72%"><PolarGrid stroke="var(--fin-grid, #e3e7ed)" /><PolarAngleAxis dataKey="name" tick={{ fontSize: 10.5, fill: 'var(--fin-axis, #667085)' }} />
        <Tooltip formatter={(x) => pctTxt(x)} /><Legend wrapperStyle={{ fontSize: 12 }} />
        {units.map((u, i) => <Radar key={u.key} dataKey={u.key} stroke={P[i % P.length]} fill={P[i % P.length]} fillOpacity={0.15} strokeWidth={2} />)}
      </RadarChart>
    </RC>
  );
}

/** Cột chồng: mỗi đơn vị (hoặc mỗi kỳ) là 1 cột, các phần là chỉ tiêu / cột số liệu */
function StackW({ w, d, companies, act }) {
  const segs = w.col === '__buckets' ? bucketCols(d).map((c) => ({ key: cut(c.label.replace(/^Trong đó: – /, ''), 22), row: w.rows[0], col: c.key }))
    : w.cols?.length ? w.cols.map((c) => ({ key: cut(colLabel(d, c), 22), row: w.rows[0], col: c }))
      : rowsOf(w, d).map((r) => ({ key: cut(rowLabel(d, r), 22), row: r, col: w.col }));
  const byPeriod = w.axis === 'period' || d.company !== 'all';
  const groups = byPeriod ? d.trend.map((t) => ({ name: t.label, v: t.values, _end: endOf(d, t.period) })) : companies.filter((c) => d.by_company[c.id]).map((c) => ({ name: unitName(c), v: d.by_company[c.id], _id: c.id, _n: c.name }));
  const data = groups.map((g) => ({ name: g.name, _id: g._id, _n: g._n, _end: g._end, ...Object.fromEntries(segs.map((s) => [s.key, Math.max(0, val(d, g.v, s.row, s.col) || 0)])) }));
  if (!data.length) return <div className="fin-w-empty">Chưa có số liệu</div>;
  return <MultiSeries data={data} keys={segs.map((s) => s.key)} chart={w.chart === 'stacked100' ? 'stacked100' : 'stacked'} horiz={w.orient === 'bar'}
    onPick={(x) => (x._id ? act.onCompany?.(x._id, x._n) : act.onPeriod?.(x._end, x.name))} />;
}

function TableW({ w, d, pick }) {
  const xc = d.cmp?.has;
  return (
    <div className="table-wrap"><table className="fin-table"><thead><tr><th>Chỉ tiêu</th><th className="num">{cut(colLabel(d, w.col), 22)}</th>{xc && <th className="num">{d.cmp.label}</th>}{w.cmp && <><th className="num">{cut(colLabel(d, w.cmp), 22)}</th><th className="num">%</th></>}</tr></thead>
      <tbody>{rowsOf(w, d).map((r) => { const a = val(d, d.values, r, w.col); const c = w.cmp ? val(d, d.values, r, w.cmp) : null; const p = pctOf(a, c); return (
        <tr key={r} className="fin-click" onClick={() => pick(r)}><td>{rowLabel(d, r)}{childrenOf(d, r).length > 0 && r !== '__top' ? ' ›' : ''}</td><td className="num">{fmt(a)}</td>{xc && <td className="num">{fmt(val(d, d.cmp.values, r, w.col))}</td>}{w.cmp && <><td className="num">{fmt(c)}</td><td className={`num ${p == null ? '' : (w.invert ? p > 100 : p < 80) ? 'fr-red' : p < 100 ? 'fr-amber' : 'fr-green'}`}>{pctTxt(p)}</td></>}</tr>); })}</tbody></table></div>
  );
}

function InsightsW({ w, items }) {
  const [all, setAll] = useState(false);
  const alerts0 = items.filter((x) => x.lvl === 'red' || x.lvl === 'amber');
  const notes0 = items.filter((x) => x.lvl === 'green' || x.lvl === 'info');
  const alerts = all ? alerts0 : alerts0.slice(0, 4); const notes = all ? notes0 : notes0.slice(0, 3);
  const more = alerts0.length + notes0.length - alerts.length - notes.length;
  return (
    <>
      <div className="fin-w-h"><b>{w.title || 'Cảnh báo & nhận xét tự động'}</b><small>{alerts0.length} cảnh báo · {notes0.length} nhận xét</small></div>
      {!items.length ? <div className="fin-w-empty">Chưa đủ số liệu để phân tích – thêm các chỉ số có cột so sánh (kế hoạch / kỳ trước)</div> : (
        <div className="fin-ins">
          <div><div className="fin-ins-h r"><I n="warn" size={14} /> Cảnh báo</div>{alerts.length ? alerts.map((x, i) => <div key={i} className={`fin-ins-i ${x.lvl}`}>{x.text}</div>) : <div className="muted">Không có cảnh báo</div>}</div>
          <div><div className="fin-ins-h g"><I n="trending" size={14} /> Nhận xét</div>{notes.length ? notes.map((x, i) => <div key={i} className={`fin-ins-i ${x.lvl}`}>{x.text}</div>) : <div className="muted">–</div>}</div>
        </div>
      )}
      {(more > 0 || all) && <button type="button" className="link fin-noprint" style={{ marginTop: 4 }} onClick={() => setAll(!all)}>{all ? 'Thu gọn' : `Xem thêm ${more} mục`}</button>}
    </>
  );
}

/* ================================ chọn chỉ số ================================ */
/** biểu tượng nhỏ cho kiểu biểu đồ */
function ChartIcon({ k }) {
  const c = 'currentColor';
  const P = { column: <><rect x="2" y="9" width="3" height="7" /><rect x="7" y="5" width="3" height="11" /><rect x="12" y="2" width="3" height="14" /></>,
    bar: <><rect x="1" y="2" width="9" height="3" /><rect x="1" y="7" width="14" height="3" /><rect x="1" y="12" width="6" height="3" /></>,
    line: <polyline points="1,14 5,8 9,10 15,3" fill="none" stroke={c} strokeWidth="2" />,
    area: <polygon points="1,16 1,12 5,7 9,9 15,3 15,16" />,
    combo: <><rect x="2" y="9" width="3" height="7" /><rect x="7" y="7" width="3" height="9" /><rect x="12" y="10" width="3" height="6" /><polyline points="1,6 6,3 11,5 16,1" fill="none" stroke={c} strokeWidth="1.6" /></>,
    donut: <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke={c} strokeWidth="4" />,
    pie: <><circle cx="8.5" cy="8.5" r="7" /></>,
    half: <path d="M1.5 13 A7 7 0 0 1 15.5 13" fill="none" stroke={c} strokeWidth="4" />,
    stacked: <><rect x="2" y="8" width="4" height="8" /><rect x="2" y="3" width="4" height="4" opacity=".5" /><rect x="10" y="10" width="4" height="6" /><rect x="10" y="5" width="4" height="4" opacity=".5" /></>,
    stacked100: <><rect x="2" y="1" width="4" height="15" opacity=".5" /><rect x="2" y="8" width="4" height="8" /><rect x="10" y="1" width="4" height="15" opacity=".5" /><rect x="10" y="5" width="4" height="11" /></> };
  return <svg width="17" height="17" viewBox="0 0 17 17" fill={c}>{P[k]}</svg>;
}

const tplCache = {};
function WidgetModal({ init, suggest, tpls, has, onClose, onSave, onAddMany }) {
  const [tab, setTab] = useState(suggest ? 'suggest' : 'custom');
  const [w, setW] = useState(() => init || { id: uid(), type: 'kpi', title: '', tpl: tpls.find((t) => t.sub_count > 0)?.code || tpls[0]?.code, rows: [], col: '', cmp: '', invert: false, size: 1 });
  const [t, setT] = useState(null);
  const [picked, setPicked] = useState([]);
  const tplRow = tpls.find((x) => x.code === w.tpl);
  useEffect(() => {
    if (!tplRow) return;
    if (tplCache[tplRow.id]) { setT(tplCache[tplRow.id]); return; }
    api.get(`/fin-reports/templates/${tplRow.id}`).then((x) => { tplCache[x.id] = x; setT(x); });
  }, [tplRow]);
  const single = SINGLE.includes(w.type);
  const aging = t?.kind === 'aging';
  const cols = t ? t.columns.filter((c) => c.type !== 'text') : [];
  const set = (k, v) => setW((x) => ({ ...x, [k]: v }));
  const toggleRow = (k) => set('rows', single ? [k] : w.rows.includes(k) ? w.rows.filter((x) => x !== k) : [...w.rows, k].slice(0, 12));
  const presets = PRESETS.filter((p) => tpls.some((x) => x.code === p.tpl) || p.type === 'insights');
  const used = (p) => has.some((x) => x.type === p.type && x.tpl === p.tpl && x.col === p.col && JSON.stringify(x.rows) === JSON.stringify(p.rows));
  const ok = w.tpl && w.rows.length && (w.col || w.cols?.length);
  const autoTitle = () => w.title || (single || w.rows.length === 1 ? rowLabel(t, w.rows[0]) : TYPES[w.type][0]);

  return (
    <Modal title={init ? 'Sửa chỉ số' : 'Thêm chỉ số vào dashboard'} onClose={onClose} wide
      footer={tab === 'suggest'
        ? <><button type="button" className="btn btn-ghost" onClick={onClose}>Đóng</button><button type="button" className="btn" disabled={!picked.length} onClick={() => onAddMany(picked.map((i) => ({ size: 1, ...presets[i], id: uid() })))}>Thêm {picked.length} chỉ số</button></>
        : <><button type="button" className="btn btn-ghost" onClick={onClose}>Hủy</button><button type="button" className="btn" disabled={!ok} onClick={() => onSave({ ...w, title: autoTitle() })}>{init ? 'Cập nhật' : 'Thêm vào dashboard'}</button></>}>
      {!init && <div className="tabs"><button type="button" className={`tab ${tab === 'suggest' ? 'active' : ''}`} onClick={() => setTab('suggest')}><I n="zap" size={14} /> Gợi ý nhanh</button><button type="button" className={`tab ${tab === 'custom' ? 'active' : ''}`} onClick={() => setTab('custom')}><I n="settings" size={14} /> Tự chọn chỉ số</button></div>}
      {tab === 'suggest' ? (
        <div className="fin-sugg">{presets.map((p, i) => {
          const on = picked.includes(i); const u = used(p);
          return (
            <label key={i} className={`${on ? 'on' : ''} ${u ? 'used' : ''}`}>
              <input type="checkbox" checked={on} disabled={u} onChange={() => setPicked(on ? picked.filter((x) => x !== i) : [...picked, i])} />
              <div><b>{p.title}</b><small>{TYPES[p.type][0]}{p.tpl ? ` · ${p.tpl}` : ''}{u ? ' · đã có' : ''}</small></div>
            </label>
          );
        })}</div>
      ) : (
        <>
          <div className="fin-types">{Object.entries(TYPES).filter(([k]) => k !== 'insights').map(([k, [l, desc]]) => (
            <button key={k} type="button" className={w.type === k ? 'on' : ''} onClick={() => setW((x) => ({ ...x, type: k, chart: CHARTS[k]?.[0][0] || null, rows: SINGLE.includes(k) ? x.rows.slice(0, 1) : x.rows, size: ['kpi', 'gauge'].includes(k) ? 1 : k === 'waterfall' ? 4 : Math.max(2, x.size || 1) }))}><b>{l}</b><small>{desc}</small></button>
          ))}</div>
          <div className="grid grid-2">
            <Field label="Báo cáo nguồn">
              <select value={w.tpl || ''} onChange={(e) => setW((x) => ({ ...x, tpl: e.target.value, rows: [], col: '', cmp: '' }))}>
                {tpls.map((x) => <option key={x.id} value={x.code}>{x.code} – {x.name}{x.sub_count ? '' : ' (chưa có dữ liệu)'}</option>)}
              </select>
            </Field>
            <Field label="Tiêu đề (để trống = tự đặt)"><input value={w.title} onChange={(e) => set('title', e.target.value)} placeholder={t ? autoTitle() : ''} /></Field>
            <Field label="Giá trị hiển thị (cột)">
              <select value={w.col || ''} onChange={(e) => set('col', e.target.value)}>
                <option value="">— Chọn cột —</option>
                {aging && <optgroup label="Chỉ số công nợ tự tính"><option value="__overdue">Nợ quá hạn (cộng các cột quá hạn)</option><option value="__bad">Nợ xấu / khó thu hồi</option>{['pie', 'stack'].includes(w.type) && <option value="__buckets">Cơ cấu theo tuổi nợ (các cột quá hạn)</option>}</optgroup>}
                {cols.map((c) => <option key={c.key} value={c.key}>{cut(c.label, 70)}</option>)}
              </select>
            </Field>
            <Field label="So sánh với (kế hoạch / kỳ trước / tổng)">
              <select value={w.cmp || ''} onChange={(e) => set('cmp', e.target.value)} disabled={w.type === 'pie'}>
                <option value="">— Không so sánh —</option>
                {cols.filter((c) => c.key !== w.col).map((c) => <option key={c.key} value={c.key}>{cut(c.label, 70)}</option>)}
              </select>
            </Field>
          </div>
          {CHARTS[w.type] && (
            <Field label="Kiểu biểu đồ">
              <div className="fin-chartpick">{CHARTS[w.type].map(([k, l]) => <button key={k} type="button" className={(w.chart || CHARTS[w.type][0][0]) === k ? 'on' : ''} onClick={() => set('chart', k)}><ChartIcon k={k} />{l}</button>)}</div>
            </Field>
          )}
          {w.type === 'stack' && (
            <div className="grid grid-2">
              <Field label="Mỗi cột là"><select value={w.axis || 'company'} onChange={(e) => set('axis', e.target.value)}><option value="company">Một đơn vị (khi xem Hợp nhất)</option><option value="period">Một kỳ báo cáo</option></select></Field>
              <Field label="Hướng"><select value={w.orient || 'column'} onChange={(e) => set('orient', e.target.value)}><option value="column">Cột đứng</option><option value="bar">Thanh ngang</option></select></Field>
            </div>
          )}
          {['stack', 'pie'].includes(w.type) && w.col !== '__buckets' && (
            <Field label="Hoặc chia phần theo nhiều cột số liệu (để trống = chia theo các chỉ tiêu đã chọn)">
              <div className="fin-colpick">{cols.map((c) => <label key={c.key} className={(w.cols || []).includes(c.key) ? 'on' : ''}><input type="checkbox" checked={(w.cols || []).includes(c.key)} onChange={() => set('cols', (w.cols || []).includes(c.key) ? w.cols.filter((x) => x !== c.key) : [...(w.cols || []), c.key])} />{cut(c.label, 40)}</label>)}</div>
            </Field>
          )}
          <div className="fin-opts">
            <label><input type="checkbox" checked={!!w.invert} onChange={(e) => set('invert', e.target.checked)} />Chỉ số càng thấp càng tốt (chi phí, nợ, tồn kho…)</label>
            <label><input type="checkbox" checked={!!w.ratio} onChange={(e) => set('ratio', e.target.checked)} />Hiển thị % là tỷ trọng (giá trị / cột so sánh)</label>
            <label>Độ rộng <select value={w.size} onChange={(e) => set('size', Number(e.target.value))} style={{ width: 'auto' }}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}/4</option>)}</select></label>
          </div>
          <Field label={single ? 'Chỉ tiêu (chọn 1)' : `Chỉ tiêu (chọn nhiều – đã chọn ${w.rows.length})`}>
            <div className="fin-rowlist">
              {!t ? <Loading /> : [{ key: '__top', label: 'Tổng các dòng cấp cao nhất', level: 0, tt: 'Σ' }, ...(single ? [] : [{ key: '__each', label: 'Tự lấy tất cả dòng cấp cao nhất (hợp với danh sách mỗi đơn vị khác nhau)', level: 0, tt: '∀' }]), ...t.rows].map((r) => (
                <label key={r.key} className={w.rows.includes(r.key) ? 'on' : ''} style={{ paddingLeft: 6 + (r.level || 0) * 14 }}>
                  <input type={single ? 'radio' : 'checkbox'} checked={w.rows.includes(r.key)} onChange={() => toggleRow(r.key)} />
                  <span className="muted">{r.tt || r.code}</span> {r.label}
                </label>
              ))}
            </div>
          </Field>
        </>
      )}
    </Modal>
  );
}
