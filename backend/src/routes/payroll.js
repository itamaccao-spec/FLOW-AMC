/**
 * Chấm công (nhập file theo TÊN / mã) và Bảng lương
 *  - Nhập file công: bảng công tháng (cột 1..31), file máy chấm công (mỗi dòng 1 lần quẹt / 1 ngày), hoặc bảng tổng công.
 *    Tự khớp nhân viên theo mã NV / mã chấm công / CCCD / HỌ TÊN (không dấu, có xét phòng ban khi trùng tên).
 *  - Bảng lương: lương theo ngày công, phụ cấp, làm thêm, thưởng, khấu trừ, BHXH-BHYT-BHTN, thuế TNCN (biểu 5 bậc 2026), thực lĩnh.
 */
const router = require('express').Router();
const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError, getSettings } = require('../lib/util');
const { can, need, scopeSql, inScope } = require('../lib/perm');
const hrm = require('./hrm');

router.use(requireAuth);
router.use(requireApp('hrm'));

const nrm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const monthOk = z.string().regex(/^\d{4}-\d{2}$/);

/* =================================================================== NHẬP FILE CÔNG */
const SYM = { x: 'x', '+': 'x', v: 'x', '1': 'x', p: 'leave', pl: 'leave', f: 'leave', ro: 'unpaid', kl: 'unpaid', o: 'leave', ô: 'leave', ts: 'leave', k: 'absent', vk: 'absent', kp: 'absent',
  ct: 'business', l: 'holiday', le: 'holiday', h: 'half', '1/2': 'half', 'x/2': 'half', '0.5': 'half', '0,5': 'half', n: 'half', m: 'late', tx: 'remote', wfh: 'remote', cn: 'off', '-': null };
const HEAD = {
  code: /^(ma\s*(nv|nhan vien|so nv|cham cong|cc|the)|ma$|employee|ac-?no|id nhan vien|so the|user ?id)/,
  name: /^(ho\s*(va)?\s*ten|ten nhan vien|ten nv|ten$|nhan vien|name|full ?name)/,
  cccd: /(cccd|cmnd|can cuoc)/,
  dept: /^(phong|bo phan|don vi|department|phong ban)/,
  date: /^(ngay$|ngay cham|ngay cong|ngay lam|date|ngay\/thang)/,
  time: /^(gio$|thoi gian$|time$|gio cham|gio quet)/,
  in: /^(gio vao|vao$|check ?in|gio den|vao ca)/,
  out: /^(gio ra|ra$|check ?out|gio ve|ra ca)/,
  sym: /^(ky hieu|loai cong|trang thai|code$)/,
  total: /^(tong cong|ngay cong|so cong|cong thuc te|tong ngay cong|cong lam viec|tong so cong|cong hc|cong$)/,
  leave: /^(nghi phep|phep|nghi co luong|cong phep|le, ?phep|nghi le)/,
  unpaid: /^(nghi khong luong|khong luong|ro)/,
  ot: /^(gio lam them|lam them|tang ca|ot|gio tang ca|gio ot)/,
  note: /^(ghi chu|note)/,
};
const cellStr = (v) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v)).trim();
function toDate(v, month) {
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = XLSX.SSF.parse_date_code(v); return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`; }
  const s = cellStr(v);
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})$/); if (m && month) return `${month.slice(0, 4)}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
function toTime(v) {
  if (v instanceof Date && !isNaN(v)) return `${String(v.getHours()).padStart(2, '0')}:${String(v.getMinutes()).padStart(2, '0')}`;
  if (typeof v === 'number' && v >= 0 && v < 1) { const mins = Math.round(v * 1440); return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; }
  if (typeof v === 'number' && v > 20000) { const f = v % 1; if (f) return toTime(f); }
  const m = cellStr(v).match(/(\d{1,2})[:h](\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
const num = (v) => { if (v == null || v === '') return null; const n = Number(String(v).replace(',', '.').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };

/** Đọc file -> danh sách người trong file, mỗi người: {key, code, name, dept, cccd, days:{date:{code,in,out}}, total, leave, unpaid, ot} */
function parseTimesheet(buf, month) {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const people = new Map();
  let layout = null;
  const get = (k, o) => { if (!people.has(k)) people.set(k, { key: k, ...o, days: {}, punches: {} }); return people.get(k); };
  for (const sn of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: null, blankrows: false });
    // dòng tiêu đề: có cột tên hoặc mã
    const hi = aoa.slice(0, 15).findIndex((r) => (r || []).some((c) => HEAD.name.test(nrm(c)) || HEAD.code.test(nrm(c))));
    if (hi < 0) continue;
    const head = aoa[hi].map((c) => nrm(c));
    // dòng ngay dưới có thể là số ngày 1..31 (tiêu đề 2 tầng)
    const head2 = (aoa[hi + 1] || []).map((c) => cellStr(c));
    const col = (re) => head.findIndex((h) => re.test(h));
    const C = Object.fromEntries(Object.entries(HEAD).map(([k, re]) => [k, col(re)]));
    if (C.code >= 0 && C.code === C.name) C.code = -1;
    const dayColsOf = (row) => row.map((v, i) => (/^\d{1,2}$/.test(String(v ?? '').trim()) && Number(v) >= 1 && Number(v) <= 31 && i !== C.code ? [i, Number(v)] : null)).filter(Boolean);
    let dayCols = dayColsOf(aoa[hi].map((c) => cellStr(c)));
    let start = hi + 1;
    if (dayCols.length < 20 && dayColsOf(head2).length >= 20) { dayCols = dayColsOf(head2); start = hi + 2; }
    // cột là ngày dạng 01/11 hoặc ngày đầy đủ
    if (dayCols.length < 20) {
      const dc = aoa[hi].map((v, i) => { const d = toDate(v, month); return d && i !== C.date ? [i, Number(d.slice(8)), d.slice(0, 7)] : null; }).filter(Boolean);
      if (dc.length >= 20) { dayCols = dc.map(([i, d]) => [i, d]); if (!month) month = dc[0][2]; }
    }
    for (const r of aoa.slice(start)) {
      const name = C.name >= 0 ? cellStr(r[C.name]) : '';
      const code = C.code >= 0 ? cellStr(r[C.code]) : '';
      if (!name && !code) continue;
      if (/^(tong|cong|stt|ky hieu|ghi chu|nguoi lap)/.test(nrm(name))) continue;
      const key = code ? `c:${nrm(code)}` : `n:${nrm(name)}|${C.dept >= 0 ? nrm(r[C.dept]) : ''}`;
      const p = get(key, { code, name, dept: C.dept >= 0 ? cellStr(r[C.dept]) : '', cccd: C.cccd >= 0 ? cellStr(r[C.cccd]).replace(/\D/g, '') : '', line: aoa.indexOf(r) + 1, sheet: sn });
      if (!p.name && name) p.name = name;
      if (dayCols.length >= 20) {
        layout = layout || 'grid';
        for (const [i, d] of dayCols) {
          const raw = cellStr(r[i]);
          if (!raw) continue;
          const s = nrm(raw);
          let c = SYM[s] !== undefined ? SYM[s] : null;
          if (c === null && /^\d+([.,]\d+)?$/.test(s)) { const n = num(s); c = n >= 1 ? 'x' : n >= 0.5 ? 'half' : n > 0 ? 'half' : 'absent'; }
          if (c === null && /\d{1,2}:\d{2}/.test(raw)) c = 'x';              // ô ghi giờ vào-ra
          if (c === null && s.includes('/')) c = SYM[s.split('/')[0]] || 'half';
          if (c === null) { (p.unknown ||= new Set()).add(raw); continue; }
          p.days[d] = { code: c };
        }
        if (C.total >= 0) p.total = num(r[C.total]);
        if (C.ot >= 0) p.ot = num(r[C.ot]);
      } else if (C.date >= 0) {
        layout = layout || 'daily';
        const d = toDate(r[C.date], month);
        if (!d) continue;
        if (!month) month = d.slice(0, 7);
        const tin = C.in >= 0 ? toTime(r[C.in]) : null; const tout = C.out >= 0 ? toTime(r[C.out]) : null;
        const tt = C.time >= 0 ? toTime(r[C.time]) : (r[C.date] instanceof Date && (r[C.date].getHours() || r[C.date].getMinutes()) ? toTime(r[C.date]) : null);
        const sym = C.sym >= 0 ? SYM[nrm(r[C.sym])] : undefined;
        const pd = (p.punches[d] ||= []);
        [tin, tout, tt].filter(Boolean).forEach((t) => pd.push(t));
        if (sym !== undefined) p.days[d] = { code: sym };
        else if (!p.days[d]) p.days[d] = { code: 'x' };
      } else if (C.total >= 0) {
        layout = layout || 'summary';
        p.total = num(r[C.total]); p.leave = C.leave >= 0 ? num(r[C.leave]) : null; p.unpaid = C.unpaid >= 0 ? num(r[C.unpaid]) : null; p.ot = C.ot >= 0 ? num(r[C.ot]) : null;
      }
    }
  }
  // giờ vào = lần quẹt sớm nhất, giờ ra = muộn nhất
  for (const p of people.values()) {
    for (const [d, list] of Object.entries(p.punches)) {
      const s = [...new Set(list)].sort();
      if (p.days[d]) { p.days[d].in = s[0] || null; p.days[d].out = s.length > 1 ? s[s.length - 1] : null; }
    }
    delete p.punches;
    if (p.unknown) p.unknown = [...p.unknown].slice(0, 10);
  }
  if (!people.size) throw httpError(400, 'Không đọc được file công: cần cột Họ tên (hoặc Mã NV) và các cột ngày 1…31 / cột Ngày / cột Tổng công');
  return { layout: layout || 'summary', month, people: [...people.values()] };
}

async function matchPeople(list, user) {
  const sc = can(user, 'attendance', 'import') || can(user, 'attendance', 'edit');
  const { rows } = await query(`SELECT u.id, u.full_name, u.employee_code, u.company_id, u.department_id, d.name AS department_name, c.name AS company_name,
      p.timesheet_code, p.old_employee_code, p.id_number FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id
      LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
     WHERE u.username <> 'admin' AND (u.is_active OR p.work_status IS DISTINCT FROM 'resigned' OR p.resign_date > NOW() - INTERVAL '90 days')`);
  const vis = rows.filter((u) => inScope(user, sc, u));
  const byCode = new Map(); const byName = new Map();
  for (const u of vis) {
    for (const k of [u.employee_code, u.timesheet_code, u.old_employee_code, u.id_number]) if (k) byCode.set(nrm(k), u);
    const n = nrm(u.full_name); if (!byName.has(n)) byName.set(n, []); byName.get(n).push(u);
  }
  return list.map((p) => {
    let m = null; let how = null; let cands = [];
    if (p.code && byCode.has(nrm(p.code))) { m = byCode.get(nrm(p.code)); how = 'mã'; }
    else if (p.cccd && byCode.has(p.cccd)) { m = byCode.get(p.cccd); how = 'CCCD'; }
    else if (p.name) {
      cands = byName.get(nrm(p.name)) || [];
      if (cands.length > 1 && p.dept) { const f = cands.filter((u) => nrm(u.department_name).includes(nrm(p.dept)) || nrm(p.dept).includes(nrm(u.department_name))); if (f.length) cands = f; }
      if (cands.length === 1) { m = cands[0]; how = 'tên'; }
    }
    const days = Object.values(p.days);
    const work = days.reduce((s, d) => s + (['x', 'late', 'business', 'remote'].includes(d.code) ? 1 : d.code === 'half' ? 0.5 : 0), 0);
    return { key: p.key, name: p.name, code: p.code, dept: p.dept, sheet: p.sheet, line: p.line, user_id: m?.id || null, how,
      matched: m ? { id: m.id, full_name: m.full_name, department_name: m.department_name, company_name: m.company_name, employee_code: m.employee_code } : null,
      candidates: !m ? cands.map((u) => ({ id: u.id, full_name: u.full_name, department_name: u.department_name, company_name: u.company_name })) : [],
      days_count: days.length, work_days: p.total ?? work, ot: p.ot ?? null, unknown: p.unknown || [] };
  });
}

router.post('/attendance/import', ah(async (req, res, next) => {
  if (req.body?.content && !req.body?.data) return next();   // định dạng cũ (theo mã NV, ghi ngay) – để bộ xử lý cũ làm
  if (!can(req.user, 'attendance', 'import') && !can(req.user, 'attendance', 'edit')) throw httpError(403, 'Bạn không có quyền nhập chấm công');
  const b = validate(z.object({ data: z.string().min(10), month: monthOk.optional(), mode: z.enum(['preview', 'commit']).default('preview'),
    map: z.record(z.string(), z.union([z.number(), z.null()])).default({}) }), req.body);
  const parsed = parseTimesheet(Buffer.from(b.data, 'base64'), b.month);
  const month = b.month || parsed.month;
  if (!month) throw httpError(400, 'Chọn tháng chấm công');
  const rows = await matchPeople(parsed.people, req.user);
  for (const r of rows) if (b.map[r.key] !== undefined) { r.user_id = b.map[r.key]; r.how = r.user_id ? 'anh chọn' : null; }
  if (b.mode === 'preview') {
    return res.json({ layout: parsed.layout, month, total: rows.length, matched: rows.filter((r) => r.user_id).length, rows });
  }
  // ghi
  const cells = []; let summaries = 0;
  const last = hrm.helpers.monthDays(month).length;
  await tx(async (c) => {
    for (const r of rows) {
      if (!r.user_id) continue;
      const p = parsed.people.find((x) => x.key === r.key);
      if (parsed.layout === 'summary' || (p.total != null && !Object.keys(p.days).length)) {
        await c.query(`INSERT INTO attendance_summary(user_id, month, work_days, paid_leave, unpaid, ot_hours, source_name, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (user_id, month) DO UPDATE SET work_days=EXCLUDED.work_days, paid_leave=EXCLUDED.paid_leave, unpaid=EXCLUDED.unpaid, ot_hours=EXCLUDED.ot_hours,
            source_name=EXCLUDED.source_name, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
        [r.user_id, month, p.total || 0, p.leave || 0, p.unpaid || 0, p.ot || 0, (p.name || p.code).slice(0, 255), req.user.id]);
        summaries++;
        continue;
      }
      if (p.ot != null || p.total != null) {
        await c.query(`INSERT INTO attendance_summary(user_id, month, work_days, ot_hours, source_name, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (user_id, month) DO UPDATE SET ot_hours=EXCLUDED.ot_hours, source_name=EXCLUDED.source_name, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
        [r.user_id, month, 0, p.ot || 0, (p.name || p.code).slice(0, 255), req.user.id]);
      }
      for (const [d, v] of Object.entries(p.days)) {
        const date = /^\d{4}-/.test(d) ? d : Number(d) <= last ? `${month}-${String(d).padStart(2, '0')}` : null;
        if (!date || date.slice(0, 7) !== month) continue;
        cells.push({ user_id: r.user_id, work_date: date, code: v.code, check_in: v.in || null, check_out: v.out || null, note: null });
      }
    }
  });
  const saved = cells.length ? await hrm.helpers.upsertCells(req.user, cells, 'excel') : { saved: 0 };
  res.json({ month, saved: saved.saved, summaries, people: rows.filter((r) => r.user_id).length, unmatched: rows.filter((r) => !r.user_id).map((r) => r.name || r.code) });
}));

/* =================================================================== BẢNG LƯƠNG */
async function payrollConfig() {
  const s = await getSettings();
  let cfg = {};
  try { cfg = JSON.parse(s.payroll_config || '{}'); } catch { /* mặc định */ }
  return { emp_bhxh: 8, emp_bhyt: 1.5, emp_bhtn: 1, emp_union: 0, com_bhxh: 17.5, com_bhyt: 3, com_bhtn: 1, com_union: 2, insurance_cap: 46800000, ot_rate: 150,
    pit_brackets: [[10000000, 5], [30000000, 10], [60000000, 20], [100000000, 30], [null, 35]], short_contract_pit: 10, ...cfg,
    personal_deduction: Number(s.pit_personal_deduction || 15500000), dependent_deduction: Number(s.pit_dependent_deduction || 6200000) };
}
function pit(taxable, brackets) {
  let t = 0; let prev = 0;
  for (const [cap, rate] of brackets) {
    const top = cap == null ? Infinity : cap;
    if (taxable > prev) t += (Math.min(taxable, top) - prev) * rate / 100;
    prev = top;
    if (taxable <= top) break;
  }
  return Math.round(t);
}
const R = (x) => Math.round(Number(x) || 0);

/** Tính lương 1 người */
function calcOne(e, att, cfg, std, manual) {
  const m = manual || {};
  const base = Number(m.base_salary ?? e.base_salary ?? e.salary_total ?? 0) || 0;
  const allowance = Number(m.allowance ?? e.allowance ?? 0) || 0;
  const insSalary = Number(m.insurance_salary ?? e.insurance_salary ?? base) || 0;
  const work = Number(m.work_days ?? att.work ?? 0);
  const paidLeave = Number(m.paid_leave ?? att.paid_leave ?? 0);
  const paidDays = work + paidLeave;
  const salary = std ? R(base * paidDays / std) : 0;
  const allowancePaid = std ? R(allowance * Math.min(1, paidDays / std)) : 0;
  const otHours = Number(m.ot_hours ?? att.ot ?? 0);
  const otPay = m.ot_pay != null && m.ot_pay !== '' ? R(m.ot_pay) : (std ? R(base / std / 8 * otHours * cfg.ot_rate / 100) : 0);
  const bonus = R(m.bonus); const other = R(m.other_income);
  const gross = salary + allowancePaid + otPay + bonus + other;
  const shortTerm = ['probation', 'seasonal', 'service', 'intern'].includes(e.base_type);
  const noIns = shortTerm || !!m.no_insurance;
  const insBase = Math.min(insSalary, cfg.insurance_cap);
  const ins = noIns ? 0 : R(insBase * (cfg.emp_bhxh + cfg.emp_bhyt + cfg.emp_bhtn) / 100);
  const union = noIns ? 0 : R(insBase * (cfg.emp_union || 0) / 100);
  const dependents = Number(m.dependents ?? e.dependents ?? 0);
  const nonTax = R(m.non_taxable);
  let taxable = 0; let tax = 0;
  if (shortTerm) { tax = gross >= 2000000 ? R(gross * cfg.short_contract_pit / 100) : 0; }
  else {
    taxable = Math.max(0, gross - nonTax - ins - cfg.personal_deduction - dependents * cfg.dependent_deduction);
    tax = pit(taxable, cfg.pit_brackets);
  }
  const advance = R(m.advance); const deduction = R(m.deduction);
  const net = gross - ins - union - tax - advance - deduction;
  const comIns = noIns ? 0 : R(insBase * (cfg.com_bhxh + cfg.com_bhyt + cfg.com_bhtn + (cfg.com_union || 0)) / 100);
  return { base, allowance, insurance_salary: insSalary, standard: std, work_days: work, paid_leave: paidLeave, paid_days: paidDays, salary, allowance_paid: allowancePaid,
    ot_hours: otHours, ot_pay: otPay, bonus, other_income: other, gross, insurance: ins, union_fee: union, dependents, non_taxable: nonTax, taxable, pit: tax, short_term: shortTerm,
    advance, deduction, net, company_insurance: comIns, company_cost: gross + comIns };
}

async function attendanceOf(userIds, month) {
  const days = hrm.helpers.monthDays(month);
  const a = (await query(`SELECT user_id, code, work_value, source FROM attendance WHERE user_id = ANY($1) AND work_date BETWEEN $2 AND $3`, [userIds, days[0], days[days.length - 1]])).rows;
  const s = (await query('SELECT * FROM attendance_summary WHERE user_id = ANY($1) AND month = $2', [userIds, month])).rows;
  const out = {};
  for (const x of a) {
    const o = (out[x.user_id] ||= { work: 0, paid_leave: 0, ot: 0, days: 0 });
    o.work += ['leave', 'holiday', 'unpaid', 'absent', 'off'].includes(x.code) ? 0 : Number(x.work_value);
    if (x.code === 'leave' || x.code === 'holiday') o.paid_leave += 1;
    o.days++;
  }
  for (const x of s) {
    const o = (out[x.user_id] ||= { work: 0, paid_leave: 0, ot: 0, days: 0 });
    if (!o.days) { o.work = Number(x.work_days); o.paid_leave = Number(x.paid_leave); }
    o.ot = Number(x.ot_hours);
  }
  return out;
}
async function standardDays(month) {
  const s = await getSettings();
  const sat = Number(s.work_saturday ?? 0.5);
  return hrm.helpers.monthDays(month).reduce((n, d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return n + (w === 0 ? 0 : w === 6 ? sat : 1); }, 0);
}

const canPay = (u, action) => can(u, 'payroll', action) || u.role === 'admin' || (u.app_admin || []).includes('hrm') || ['group_director', 'company_director'].includes(u.role) && action === 'view';
async function periodRows(period, user) {
  const sc = user.role === 'admin' || (user.app_admin || []).includes('hrm') ? 'group' : can(user, 'hrm_contract', 'view') || 'own';
  const params = [];
  const where = [scopeSql(user, sc, params), `u.username <> 'admin'`];
  params.push(`${period.month}-01`);
  where.push(`(u.is_active OR p.resign_date >= $${params.length}::date)`);
  if (period.company_id) { params.push(period.company_id); where.push(`u.company_id = $${params.length}`); }
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.employee_code, u.position, u.company_id, u.department_id, d.name AS department_name, c.name AS company_name,
            p.dependents, p.bank_account, p.bank_name, k.base_salary, k.allowance, k.insurance_salary, k.salary_total, t.base_type, t.name AS contract_type
       FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN LATERAL (SELECT ec.* FROM employee_contracts ec WHERE ec.user_id = u.id AND ec.status = 'active' AND ec.contract_type <> 'appendix'
                           AND ec.start_date <= ($${params.length + 1}::date + INTERVAL '1 month') ORDER BY ec.start_date DESC LIMIT 1) k ON TRUE
       LEFT JOIN contract_types t ON t.id = k.type_id
      WHERE ${where.join(' AND ')} ORDER BY c.name NULLS FIRST, d.name NULLS FIRST, u.full_name`, [...params, `${period.month}-01`]);
  return rows;
}

router.get('/payroll/config', ah(async (req, res) => res.json(await payrollConfig())));
router.put('/payroll/config', ah(async (req, res) => {
  if (req.user.role !== 'admin' && !(req.user.app_admin || []).includes('hrm')) throw httpError(403, 'Chỉ quản trị được sửa cấu hình lương');
  const b = validate(z.object({
    emp_bhxh: z.number(), emp_bhyt: z.number(), emp_bhtn: z.number(), emp_union: z.number().default(0), com_bhxh: z.number(), com_bhyt: z.number(), com_bhtn: z.number(),
    com_union: z.number().default(2), insurance_cap: z.number(), ot_rate: z.number(), short_contract_pit: z.number(),
    pit_brackets: z.array(z.tuple([z.number().nullable(), z.number()])).min(1).max(10),
    personal_deduction: z.number().optional(), dependent_deduction: z.number().optional(),
  }), req.body);
  const { personal_deduction: pd, dependent_deduction: dd, ...cfg } = b;
  await query(`INSERT INTO settings(key, value) VALUES ('payroll_config', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(cfg)]);
  if (pd) await query(`INSERT INTO settings(key, value) VALUES ('pit_personal_deduction', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(pd)]);
  if (dd) await query(`INSERT INTO settings(key, value) VALUES ('pit_dependent_deduction', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(dd)]);
  require('../lib/util').clearSettingsCache();
  res.json(await payrollConfig());
}));

router.get('/payroll/periods', ah(async (req, res) => {
  if (!canPay(req.user, 'view')) throw httpError(403, 'Bạn không có quyền xem bảng lương');
  const { rows } = await query(`SELECT pp.*, c.name AS company_name, (SELECT COUNT(*)::int FROM payroll_items i WHERE i.period_id = pp.id) AS people,
      (SELECT COALESCE(SUM((i.calc->>'net')::numeric),0) FROM payroll_items i WHERE i.period_id = pp.id) AS total_net
      FROM payroll_periods pp LEFT JOIN companies c ON c.id = pp.company_id ORDER BY pp.month DESC, c.name NULLS FIRST`);
  res.json(rows.filter((p) => !p.company_id || req.user.role === 'admin' || ['group_director'].includes(req.user.role) || (req.user.app_admin || []).includes('hrm')
    || [req.user.company_id, ...(req.user.scope_company_ids || [])].includes(p.company_id)));
}));

/** Tạo / tính lại bảng lương tháng (giữ phần nhập tay) */
router.post('/payroll/compute', ah(async (req, res) => {
  if (!canPay(req.user, 'edit')) throw httpError(403, 'Bạn không có quyền lập bảng lương');
  const b = validate(z.object({ month: monthOk, company_id: z.coerce.number().int().optional().nullable() }), req.body);
  let period = (await query('SELECT * FROM payroll_periods WHERE month=$1 AND COALESCE(company_id,0)=COALESCE($2::int,0)', [b.month, b.company_id || null])).rows[0];
  if (period?.status === 'locked') throw httpError(400, 'Bảng lương đã chốt — mở chốt trước khi tính lại');
  const cfg = await payrollConfig();
  const std = await standardDays(b.month);
  if (!period) {
    period = (await query('INSERT INTO payroll_periods(month, company_id, title, standard_days, config, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [b.month, b.company_id || null, `Bảng lương tháng ${b.month.slice(5)}/${b.month.slice(0, 4)}`, std, cfg, req.user.id])).rows[0];
  } else await query('UPDATE payroll_periods SET standard_days=$1, config=$2 WHERE id=$3', [std, cfg, period.id]);
  const emps = await periodRows(period, req.user);
  const att = await attendanceOf(emps.map((e) => e.id), b.month);
  const manual = new Map((await query('SELECT user_id, manual FROM payroll_items WHERE period_id=$1', [period.id])).rows.map((r) => [r.user_id, r.manual]));
  await tx(async (c) => {
    for (const e of emps) {
      const calc = calcOne(e, att[e.id] || {}, cfg, std, manual.get(e.id));
      await c.query(`INSERT INTO payroll_items(period_id, user_id, calc, manual) VALUES ($1,$2,$3,$4)
        ON CONFLICT (period_id, user_id) DO UPDATE SET calc = EXCLUDED.calc`, [period.id, e.id, calc, manual.get(e.id) || {}]);
    }
  });
  res.json({ id: period.id, people: emps.length });
}));

async function loadPeriod(id, user) {
  const p = (await query('SELECT pp.*, c.name AS company_name FROM payroll_periods pp LEFT JOIN companies c ON c.id = pp.company_id WHERE pp.id=$1', [id])).rows[0];
  if (!p) throw httpError(404, 'Không tìm thấy bảng lương');
  return p;
}
router.get('/payroll/periods/:id(\\d+)', ah(async (req, res) => {
  const p = await loadPeriod(req.params.id, req.user);
  const mine = !canPay(req.user, 'view');
  const params = [p.id];
  const { rows } = await query(
    `SELECT i.user_id, i.calc, i.manual, u.full_name, u.employee_code, u.position, u.company_id, u.department_id, d.name AS department_name, c.name AS company_name,
            ep.bank_account, ep.bank_name
       FROM payroll_items i JOIN users u ON u.id = i.user_id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
       LEFT JOIN employee_profiles ep ON ep.user_id = u.id WHERE i.period_id = $1 ${mine ? `AND i.user_id = $${params.push(req.user.id)}` : ''}
      ORDER BY c.name NULLS FIRST, d.name NULLS FIRST, u.full_name`, params);
  if (mine && p.status !== 'locked') return res.json({ ...p, rows: [], mine: true });
  const sc = req.user.role === 'admin' || (req.user.app_admin || []).includes('hrm') ? 'group' : can(req.user, 'hrm_contract', 'view') || 'own';
  const vis = mine ? rows : rows.filter((r) => inScope(req.user, sc, { id: r.user_id, company_id: r.company_id, department_id: r.department_id }));
  res.json({ ...p, rows: vis, mine, can_edit: canPay(req.user, 'edit') && p.status === 'draft' });
}));
/** Nhập tay: thưởng, khấu trừ, tạm ứng, giờ làm thêm, công… */
router.put('/payroll/periods/:id(\\d+)/items/:uid(\\d+)', ah(async (req, res) => {
  if (!canPay(req.user, 'edit')) throw httpError(403, 'Bạn không có quyền sửa bảng lương');
  const p = await loadPeriod(req.params.id, req.user);
  if (p.status === 'locked') throw httpError(400, 'Bảng lương đã chốt');
  const nOpt = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().nullable()).optional();
  const b = validate(z.object({ bonus: nOpt, deduction: nOpt, advance: nOpt, other_income: nOpt, non_taxable: nOpt, ot_hours: nOpt, ot_pay: nOpt, work_days: nOpt, paid_leave: nOpt,
    base_salary: nOpt, allowance: nOpt, insurance_salary: nOpt, dependents: nOpt, note: z.string().max(500).optional().nullable() }), req.body);
  const cur = (await query('SELECT manual FROM payroll_items WHERE period_id=$1 AND user_id=$2', [p.id, req.params.uid])).rows[0];
  if (!cur) throw httpError(404, 'Không có nhân viên này trong bảng lương');
  const manual = { ...cur.manual };
  for (const [k, v] of Object.entries(b)) { if (v === null || v === undefined || v === '') delete manual[k]; else manual[k] = v; }
  const e = (await periodRows(p, { ...req.user, role: 'admin' })).find((x) => x.id === Number(req.params.uid));
  const att = (await attendanceOf([Number(req.params.uid)], p.month))[req.params.uid] || {};
  const calc = calcOne(e || {}, att, { ...(await payrollConfig()), ...p.config }, Number(p.standard_days), manual);
  await query('UPDATE payroll_items SET manual=$1, calc=$2 WHERE period_id=$3 AND user_id=$4', [manual, calc, p.id, req.params.uid]);
  res.json({ calc, manual });
}));
router.post('/payroll/periods/:id(\\d+)/lock', ah(async (req, res) => {
  if (!canPay(req.user, 'edit')) throw httpError(403, 'Bạn không có quyền chốt bảng lương');
  const b = validate(z.object({ locked: z.boolean() }), req.body);
  await query(`UPDATE payroll_periods SET status=$1::varchar, locked_by=$2, locked_at=CASE WHEN $1::varchar='locked' THEN NOW() ELSE NULL END WHERE id=$3`, [b.locked ? 'locked' : 'draft', req.user.id, req.params.id]);
  res.json({ ok: true });
}));
router.delete('/payroll/periods/:id(\\d+)', ah(async (req, res) => {
  if (!canPay(req.user, 'edit')) throw httpError(403, 'Bạn không có quyền xóa bảng lương');
  const p = await loadPeriod(req.params.id, req.user);
  if (p.status === 'locked') throw httpError(400, 'Bảng lương đã chốt, mở chốt trước khi xóa');
  await query('DELETE FROM payroll_periods WHERE id=$1', [p.id]);
  res.json({ ok: true });
}));
/** Phiếu lương của tôi (đã chốt) */
router.get('/payroll/my', ah(async (req, res) => {
  const { rows } = await query(`SELECT pp.id, pp.month, pp.title, i.calc FROM payroll_items i JOIN payroll_periods pp ON pp.id = i.period_id
      WHERE i.user_id = $1 AND pp.status = 'locked' ORDER BY pp.month DESC LIMIT 24`, [req.user.id]);
  res.json(rows);
}));
router.get('/payroll/periods/:id(\\d+)/export', ah(async (req, res) => {
  if (!canPay(req.user, 'view')) throw httpError(403, 'Bạn không có quyền xuất bảng lương');
  const p = await loadPeriod(req.params.id, req.user);
  const { rows } = await query(`SELECT i.calc, i.manual, u.full_name, u.employee_code, u.position, d.name AS department_name, c.name AS company_name, ep.bank_account, ep.bank_name
      FROM payroll_items i JOIN users u ON u.id = i.user_id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
      LEFT JOIN employee_profiles ep ON ep.user_id = u.id WHERE i.period_id = $1 ORDER BY c.name NULLS FIRST, d.name NULLS FIRST, u.full_name`, [p.id]);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Bảng lương');
  const cols = [['STT', 5], ['Mã NV', 14], ['Họ tên', 24], ['Phòng ban', 20], ['Chức danh', 16], ['Lương cơ bản', 13, 'base'], ['Phụ cấp', 11, 'allowance'], ['Công chuẩn', 8, 'standard'],
    ['Ngày công', 8, 'work_days'], ['Phép/lễ', 7, 'paid_leave'], ['Lương theo công', 13, 'salary'], ['Phụ cấp thực', 12, 'allowance_paid'], ['Giờ làm thêm', 8, 'ot_hours'], ['Tiền làm thêm', 12, 'ot_pay'],
    ['Thưởng', 12, 'bonus'], ['Thu nhập khác', 12, 'other_income'], ['Tổng thu nhập', 14, 'gross'], ['BHXH+BHYT+BHTN (NLĐ)', 14, 'insurance'], ['Người phụ thuộc', 8, 'dependents'],
    ['TN tính thuế', 13, 'taxable'], ['Thuế TNCN', 12, 'pit'], ['Tạm ứng', 11, 'advance'], ['Khấu trừ khác', 11, 'deduction'], ['THỰC LĨNH', 15, 'net'], ['BH công ty đóng', 13, 'company_insurance'],
    ['Số tài khoản', 18], ['Ngân hàng', 18], ['Ghi chú', 20]];
  ws.mergeCells(1, 1, 1, cols.length);
  ws.getCell(1, 1).value = `${p.title || 'BẢNG LƯƠNG'}${p.company_name ? ` – ${p.company_name}` : ''}`.toUpperCase();
  ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FF302E6D' } }; ws.getCell(1, 1).alignment = { horizontal: 'center' };
  ws.columns = cols.map(([, w]) => ({ width: w }));
  const hr = ws.getRow(3); hr.values = cols.map(([h]) => h); hr.height = 32;
  hr.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF302E6D' } }; c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }; });
  rows.forEach((r, i) => {
    const row = ws.addRow([i + 1, r.employee_code, r.full_name, r.department_name, r.position, ...cols.slice(5, 25).map(([, , k]) => r.calc[k] ?? 0), r.bank_account, r.bank_name, r.manual?.note || '']);
    row.eachCell((c, n) => { if (n >= 6 && n <= 25) c.numFmt = '#,##0'; });
  });
  const tot = ws.addRow(['', '', 'TỔNG CỘNG', '', '', ...cols.slice(5, 25).map(([, , k]) => (['standard', 'dependents'].includes(k) ? '' : rows.reduce((s, r) => s + Number(r.calc[k] || 0), 0)))]);
  tot.font = { bold: true }; tot.eachCell((c, n) => { if (n >= 6) c.numFmt = '#,##0'; });
  ws.views = [{ state: 'frozen', ySplit: 3, xSplit: 3 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="bang-luong-${p.month}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));

module.exports = router;
module.exports.calcOne = calcOne;
module.exports.pit = pit;
module.exports.parseTimesheet = parseTimesheet;
