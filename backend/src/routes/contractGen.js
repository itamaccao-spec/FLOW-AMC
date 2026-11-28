/**
 * Tạo hợp đồng lao động hàng loạt:
 *  1. Kho mẫu: tải mẫu Word (.docx/.doc) hoặc Excel; mẫu là 1 hợp đồng đã điền sẵn cũng được — hệ thống tự chèn trường
 *  2. Người lao động: chọn từ hồ sơ nhân sự / dán thông tin / scan
 *  3. Sinh file hợp đồng cho từng người (tải về 1 file .zip), tùy chọn lưu vào mục Hợp đồng của từng nhân sự
 */
const router = require('express').Router();
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { z } = require('zod');
const { query, tx } = require('../db');
const { requireAuth, requireApp } = require('../lib/auth');
const { ah, validate, httpError } = require('../lib/util');
const { can, inScope } = require('../lib/perm');
const DF = require('../lib/docFill');

router.use(requireAuth);
router.use(requireApp('hrm'));
const needContract = (req, res, next) => (can(req.user, 'hrm_contract', 'create') ? next() : next(httpError(403, 'Bạn không có quyền tạo hợp đồng')));
router.use(needContract);

const idOpt = z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null);

router.get('/fields', (req, res) => res.json(DF.FIELDS.map(([key, label]) => ({ key, label }))));

/* ---------- Kho mẫu ---------- */
router.get('/templates', ah(async (req, res) => {
  const { rows } = await query(
    `SELECT t.id, t.name, t.format, t.file_name, t.fields, t.samples, t.doc_prefix, t.type_id, t.company_id, t.created_at,
            ct.name AS type_name, c.name AS company_name, u.full_name AS created_by_name
       FROM contract_doc_templates t LEFT JOIN contract_types ct ON ct.id = t.type_id LEFT JOIN companies c ON c.id = t.company_id
       LEFT JOIN users u ON u.id = t.created_by ORDER BY t.name`);
  res.json(rows);
}));

async function prepareTemplate(name, b64, auto = true) {
  let buf = Buffer.from(b64, 'base64');
  const lower = name.toLowerCase();
  let format;
  if (lower.endsWith('.doc')) { buf = await DF.docToDocx(buf); format = 'docx'; } else if (lower.endsWith('.docx')) format = 'docx';
  else if (/\.xlsx?$/.test(lower)) format = 'xlsx';
  else throw httpError(400, `${name}: chỉ nhận mẫu Word (.docx, .doc) hoặc Excel (.xlsx)`);
  if (format === 'xlsx') {
    if (lower.endsWith('.xls')) { const XLSX = require('xlsx'); buf = XLSX.write(XLSX.read(buf, { type: 'buffer' }), { type: 'buffer', bookType: 'xlsx' }); }
    const fields = await DF.xlsxFields(buf);
    if (!fields.length) throw httpError(400, `${name}: mẫu Excel cần có trường dạng {{ho_ten}} trong ô — xem danh sách trường để chèn`);
    return { format, data: buf, fields, samples: {}, prefix: null };
  }
  if (!auto) return { format, data: buf, fields: DF.docxFields(buf), samples: {}, prefix: null };
  const r = DF.autoTemplateDocx(buf);
  const prefix = r.samples._prefix || null; delete r.samples._prefix;
  return { format, data: r.buffer, fields: r.fields, samples: r.samples, prefix };
}
router.post('/templates', ah(async (req, res) => {
  const b = validate(z.object({
    files: z.array(z.object({ name: z.string().max(255), data: z.string().min(1) })).min(1).max(30),
    auto: z.boolean().default(true), type_id: idOpt, company_id: idOpt,
  }), req.body);
  const out = [];
  for (const f of b.files) {
    const t = await prepareTemplate(f.name, f.data, b.auto);
    const fname = f.name.replace(/\.(doc|xls)$/i, (m) => `${m}x`);
    const name = f.name.replace(/\.[^.]+$/, '').replace(/^\d+[.\s_-]+/, '').trim();
    const typeId = b.type_id || (await query(`SELECT id FROM contract_types WHERE code = $1`, [/hđtv|thu viec|thử việc/i.test(f.name) || t.prefix === 'HĐTV' ? 'HĐTV' : 'HĐLĐ'])).rows[0]?.id || null;
    const { rows } = await query(
      `INSERT INTO contract_doc_templates(name, format, file_name, data, original, fields, samples, doc_prefix, type_id, company_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [name, t.format, fname, t.data, Buffer.from(f.data, 'base64'), t.fields, t.samples, t.prefix, typeId, b.company_id, req.user.id]);
    out.push({ id: rows[0].id, name, fields: t.fields, samples: t.samples });
  }
  res.status(201).json(out);
}));
router.put('/templates/:id(\\d+)', ah(async (req, res) => {
  const b = validate(z.object({ name: z.string().trim().min(1).max(255), type_id: idOpt, company_id: idOpt, doc_prefix: z.string().max(20).optional().nullable() }), req.body);
  await query('UPDATE contract_doc_templates SET name=$1, type_id=$2, company_id=$3, doc_prefix=COALESCE($4, doc_prefix) WHERE id=$5', [b.name, b.type_id, b.company_id, b.doc_prefix || null, req.params.id]);
  res.json({ ok: true });
}));
/** Thay file mẫu (anh sửa trong Word rồi tải lên lại) – không tự chèn trường nữa */
router.post('/templates/:id(\\d+)/replace', ah(async (req, res) => {
  const b = validate(z.object({ name: z.string().max(255), data: z.string().min(1), auto: z.boolean().default(false) }), req.body);
  const t = await prepareTemplate(b.name, b.data, b.auto);
  await query('UPDATE contract_doc_templates SET data=$1, format=$2, fields=$3, file_name=$4, original=$6 WHERE id=$5', [t.data, t.format, t.fields, b.name.replace(/\.(doc|xls)$/i, (m) => `${m}x`), req.params.id, Buffer.from(b.data, 'base64')]);
  res.json({ fields: t.fields });
}));
router.get('/templates/:id(\\d+)/file', ah(async (req, res) => {
  const t = (await query('SELECT file_name, format, CASE WHEN $2 THEN original ELSE data END AS data FROM contract_doc_templates WHERE id=$1', [req.params.id, !!req.query.original])).rows[0];
  if (!t?.data) throw httpError(404, 'Không tìm thấy mẫu');
  res.setHeader('Content-Type', t.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(t.file_name)}`);
  res.send(t.data);
}));
router.delete('/templates/:id(\\d+)', ah(async (req, res) => {
  await query('DELETE FROM contract_doc_templates WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------- Dữ liệu người lao động ---------- */
const P2V = {
  full_name: 'ho_ten', employee_code: 'ma_nv', id_number: 'so_cccd', birth_date: 'ngay_sinh', birth_place: 'noi_sinh', hometown: 'que_quan', permanent_address: 'thuong_tru',
  current_address: 'tam_tru', id_issue_date: 'ngay_cap_cccd', id_issue_place: 'noi_cap_cccd', phone: 'dien_thoai', personal_email: 'email', ethnicity: 'dan_toc',
  nationality: 'quoc_tich', religion: 'ton_giao', education_level: 'trinh_do', major: 'chuyen_nganh', school: 'noi_dao_tao', personal_tax_code: 'mst',
  social_insurance_no: 'so_bhxh', bank_account: 'so_tai_khoan', bank_name: 'ngan_hang', position: 'chuc_danh', department_name: 'phong_ban', work_location: 'dia_diem_lam_viec',
};
const GENDER = { male: 'Nam', female: 'Nữ', other: 'Khác' };
function profileToValues(p) {
  const v = {};
  for (const [a, k] of Object.entries(P2V)) if (p[a] != null && p[a] !== '') v[k] = p[a];
  if (p.gender) v.gioi_tinh = GENDER[p.gender] || p.gender;
  if (!v.quoc_tich) v.quoc_tich = 'Việt Nam';
  return v;
}
async function loadPeople(ids) {
  if (!ids.length) return [];
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.employee_code, u.email, u.phone, u.position, u.company_id, u.department_id, d.name AS department_name, p.*
       FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ANY($1::int[])`, [ids]);
  return rows.map((r) => ({ ...r, id: r.user_id || r.id }));
}
router.post('/people', ah(async (req, res) => {
  const b = validate(z.object({ user_ids: z.array(z.coerce.number().int()).max(1000) }), req.body);
  const sc = can(req.user, 'hrm_profile', 'view');
  const rows = (await loadPeople(b.user_ids)).filter((r) => inScope(req.user, sc, r));
  res.json(rows.map((r) => ({ user_id: r.id, company_id: r.company_id, values: profileToValues(r) })));
}));

/** Dán thông tin: bảng copy từ Excel (có dòng tiêu đề) hoặc đoạn văn mỗi người cách nhau 1 dòng trống */
router.post('/parse', ah(async (req, res) => {
  const b = validate(z.object({ text: z.string().min(1).max(500000) }), req.body);
  const text = b.text.replace(/\r/g, '');
  const people = [];
  const lines = text.split('\n').filter((l) => l.trim());
  const FW = require('../lib/fastwork');
  if (lines.length >= 2 && lines[0].includes('\t')) {
    // bảng: tiêu đề cột -> trường
    const head = lines[0].split('\t').map((h) => h.trim());
    const fwIdx = new Map(); FW.FIELDS.forEach(([k, l, , , al]) => [l, ...al].forEach((x) => fwIdx.set(FW.norm(x), k)));
    const keyOfHead = (h) => {
      const n = FW.norm(h);
      const dk = DF.FIELDS.find(([, l]) => DF.nrm(l) === DF.nrm(h))?.[0];
      if (dk) return { doc: dk };
      const pk = fwIdx.get(n);
      if (pk) return { prof: pk === 'source_department' ? 'department_name' : pk };
      return null;
    };
    const keys = head.map(keyOfHead);
    for (const l of lines.slice(1)) {
      const cells = l.split('\t');
      const prof = {}; const doc = {};
      keys.forEach((k, i) => {
        const v = (cells[i] || '').trim(); if (!k || !v) return;
        if (k.doc) doc[k.doc] = v; else prof[k.prof] = /date/.test(k.prof) ? FW.toDate(v) || v : k.prof === 'gender' ? FW.convert('gender', v) : v;
      });
      people.push({ ...profileToValues(prof), ...doc });
    }
  } else {
    const { parseProfileText } = require('../lib/profileParse');
    const blocks = text.split(/\n\s*\n|\n-{3,}\n/).map((x) => x.trim()).filter(Boolean);
    for (const bl of blocks) {
      const f = parseProfileText(bl);
      if (!f.full_name && !f.id_number) continue;
      const v = profileToValues({ ...f, position: f.position, department_name: f.department_name });
      people.push(v);
    }
  }
  // khớp với hồ sơ có sẵn theo CCCD
  const ids = people.map((p) => String(p.so_cccd || '').replace(/\D/g, '')).filter(Boolean);
  const found = ids.length ? (await query('SELECT id, employee_code, company_id FROM users WHERE employee_code = ANY($1)', [ids])).rows : [];
  res.json(people.map((v) => {
    const u = found.find((x) => x.employee_code === String(v.so_cccd || '').replace(/\D/g, ''));
    return { user_id: u?.id || null, company_id: u?.company_id || null, values: v };
  }));
}));

/* ---------- Sinh hợp đồng ---------- */
const store = new Map(); // token -> {buf, name, at}
setInterval(() => { for (const [k, v] of store) if (Date.now() - v.at > 30 * 60 * 1000) store.delete(k); }, 5 * 60 * 1000).unref();

const fmtD = (d) => (d ? d.split('-').reverse().join('/') : '');
const addMonths = (d, m) => { const x = new Date(d + 'T00:00:00'); x.setMonth(x.getMonth() + Number(m)); x.setDate(x.getDate() - 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const safe = (s) => String(s || '').normalize('NFC').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

router.post('/generate', ah(async (req, res) => {
  const b = validate(z.object({
    template_id: z.coerce.number().int(),
    common: z.record(z.string(), z.any()).default({}),         // thông tin chung: loại HĐ, ngày ký, từ ngày, số tháng, lương, đại diện…
    people: z.array(z.object({ user_id: idOpt, company_id: idOpt, values: z.record(z.string(), z.any()).default({}) })).min(1).max(1000),
    save: z.boolean().default(false),
  }), req.body);
  const t = (await query('SELECT * FROM contract_doc_templates WHERE id=$1', [b.template_id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu hợp đồng');
  const C = b.common;
  const type = C.type_id || t.type_id ? (await query('SELECT * FROM contract_types WHERE id=$1', [C.type_id || t.type_id])).rows[0] : null;
  const months = C.months !== undefined && C.months !== '' ? Number(C.months) : type?.default_months;
  const year = String(C.ngay_ky || new Date().toISOString()).slice(0, 4);
  const prefix = C.doc_prefix || t.doc_prefix || (type?.base_type === 'probation' ? 'HĐTV' : 'HĐLĐ');
  const users = await loadPeople(b.people.map((p) => p.user_id).filter(Boolean));
  const companies = new Map((await query('SELECT * FROM companies')).rows.map((c) => [c.id, c]));
  const nextStt = {};
  const getStt = async (cid) => {
    const key = cid || 0;
    if (nextStt[key] == null) {
      if (C.stt_start) nextStt[key] = Number(C.stt_start);
      else {
        const r = await query(`SELECT COALESCE(MAX(NULLIF(substring(k.contract_no from '^\\s*(\\d+)'), '')::int), 0) + 1 AS n
          FROM employee_contracts k JOIN users u ON u.id = k.user_id WHERE COALESCE(u.company_id,0) = $1 AND k.contract_no LIKE '%/' || $2 || '/%'`, [key, year]);
        nextStt[key] = r.rows[0].n;
      }
    }
    return nextStt[key]++;
  };
  const zip = new AdmZip();
  const result = { count: 0, saved: 0, not_saved: [], files: [] };
  const usedNames = new Set();
  const editSc = can(req.user, 'hrm_contract', 'create');
  for (const p of b.people) {
    const u = p.user_id ? users.find((x) => x.id === p.user_id) : null;
    const v = { ...(u ? profileToValues(u) : {}) };
    for (const [k, x] of Object.entries(p.values)) if (x !== '' && x != null) v[k] = x;
    const cid = Number(C.company_id) || p.company_id || u?.company_id || null;
    const co = companies.get(cid);
    if (co) {
      v.cong_ty = v.cong_ty || co.name; v.dia_chi_cong_ty = v.dia_chi_cong_ty || co.address || ''; v.mst_cong_ty = v.mst_cong_ty || co.tax_code || '';
      v.nguoi_dai_dien = v.nguoi_dai_dien || co.representative || ''; v.chuc_vu_dai_dien = v.chuc_vu_dai_dien || co.representative_title || '';
      v.dien_thoai_cong_ty = v.dien_thoai_cong_ty || co.phone || ''; v.ma_cong_ty = v.ma_cong_ty || co.contract_symbol || co.code;
    }
    for (const k of ['nguoi_dai_dien', 'chuc_vu_dai_dien', 'dia_diem_lam_viec', 'thoi_gio_lam_viec', 'ma_cong_ty', 'luong_co_ban', 'phu_cap', 'luong_bhxh', 'chuc_danh', 'phong_ban'])
      if (C[k] !== undefined && C[k] !== '' && (v[k] === undefined || v[k] === '' || ['nguoi_dai_dien', 'chuc_vu_dai_dien', 'ma_cong_ty'].includes(k))) v[k] = C[k];
    v.ngay_ky = v.ngay_ky || C.ngay_ky || new Date().toISOString().slice(0, 10);
    v.tu_ngay = v.tu_ngay || C.tu_ngay || v.ngay_ky;
    v.den_ngay = v.den_ngay || C.den_ngay || (months ? addMonths(v.tu_ngay, months) : '');
    v.loai_hd = v.loai_hd || type?.name || '';
    v.thoi_han = v.thoi_han || (months ? `${months} tháng` : type?.base_type === 'indefinite' ? 'Không xác định thời hạn' : '');
    v.nam_ky = String(v.ngay_ky).slice(0, 4);
    if (!v.stt) v.stt = String(await getStt(cid));
    v.so_hd = v.so_hd || `${v.stt}/${v.nam_ky}/${prefix}-${v.ma_cong_ty || ''}`;
    const isoStart = v.tu_ngay; const isoEnd = v.den_ngay; const isoSign = v.ngay_ky;
    const buf = t.format === 'docx' ? DF.fillDocx(t.data, v) : await DF.fillXlsx(t.data, v);
    let fname = `${safe(v.so_hd).replace(/\//g, '-')} - ${safe(v.ho_ten || 'nguoi lao dong')}.${t.format}`;
    while (usedNames.has(fname)) fname = fname.replace(/(\.\w+)$/, ` (${usedNames.size})$1`);
    usedNames.add(fname);
    zip.addFile(fname, buf);
    result.count++; result.files.push(fname);
    if (b.save) {
      if (!u) { result.not_saved.push(`${v.ho_ten || '?'}: chưa có hồ sơ nhân sự (thêm nhân sự trước để lưu hợp đồng)`); continue; }
      if (!inScope(req.user, editSc, u)) { result.not_saved.push(`${v.ho_ten}: ngoài phạm vi được phép`); continue; }
      const num = (x) => (x === undefined || x === '' || x == null ? null : Number(String(x).replace(/[^\d]/g, '')) || null);
      await tx(async (c) => {
        const { rows } = await c.query(
          `INSERT INTO employee_contracts(user_id, contract_no, contract_type, type_id, sign_date, start_date, end_date, position, base_salary, allowance, insurance_salary,
             status, sign_status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active','unsigned',$12) RETURNING id`,
          [u.id, v.so_hd.slice(0, 60), type?.base_type === 'appendix' ? 'definite' : type?.base_type || 'definite', type?.id || null, /^\d{4}-/.test(isoSign) ? isoSign : null,
           /^\d{4}-/.test(isoStart) ? isoStart : new Date().toISOString().slice(0, 10), /^\d{4}-/.test(isoEnd) ? isoEnd : null, (v.chuc_danh || '').slice(0, 120) || null,
           num(v.luong_co_ban), num(v.phu_cap), num(v.luong_bhxh), req.user.id]);
        await c.query('INSERT INTO contract_files(contract_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
          [rows[0].id, fname, t.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buf.length, buf, req.user.id]);
      });
      result.saved++;
    }
  }
  // nhớ người đại diện cho công ty
  if (C.company_id && (C.nguoi_dai_dien || C.chuc_vu_dai_dien || C.ma_cong_ty)) {
    await query('UPDATE companies SET representative=COALESCE(NULLIF($1,\'\'), representative), representative_title=COALESCE(NULLIF($2,\'\'), representative_title), contract_symbol=COALESCE(NULLIF($3,\'\'), contract_symbol) WHERE id=$4',
      [C.nguoi_dai_dien || '', C.chuc_vu_dai_dien || '', C.ma_cong_ty || '', C.company_id]);
  }
  const token = crypto.randomBytes(16).toString('hex');
  const single = result.count === 1;
  store.set(token, { at: Date.now(), name: single ? result.files[0] : `Hop-dong-${t.name}-${new Date().toISOString().slice(0, 10)}.zip`, buf: single ? zip.getEntries()[0].getData() : zip.toBuffer(), uid: req.user.id, format: single ? t.format : 'zip' });
  res.json({ ...result, token });
}));
router.get('/download/:token', ah(async (req, res) => {
  const f = store.get(req.params.token);
  if (!f || f.uid !== req.user.id) throw httpError(404, 'File đã hết hạn, anh bấm tạo lại');
  res.setHeader('Content-Type', f.format === 'zip' ? 'application/zip' : 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.buf);
}));
router.get('/company/:id(\\d+)', ah(async (req, res) => {
  const c = (await query('SELECT id, code, name, address, tax_code, representative, representative_title, phone, contract_symbol FROM companies WHERE id=$1', [req.params.id])).rows[0];
  if (!c) throw httpError(404, 'Không tìm thấy công ty');
  res.json(c);
}));

/* ---------- Trộn thư từ file Excel tổng hợp nhân sự ---------- */
const EM = require('../lib/excelMerge');
const xlsCache = new Map(); // id -> dữ liệu đã đọc
async function loadSource(id) {
  const r = (await query(`SELECT s.id, s.file_name, s.data, s.sheet_name, s.uploaded_at, u.full_name AS uploaded_by_name FROM hr_excel_sources s LEFT JOIN users u ON u.id = s.uploaded_by
     WHERE ${id ? 's.id = $1' : 'TRUE'} ORDER BY s.id DESC LIMIT 1`, id ? [id] : [])).rows[0];
  if (!r) return null;
  if (!xlsCache.has(r.id)) { xlsCache.clear(); xlsCache.set(r.id, EM.readWorkbook(r.data, r.sheet_name || undefined)); }
  return { ...r, data: undefined, wb: xlsCache.get(r.id) };
}
const digits = (s) => String(s || '').replace(/\D/g, '');
/** File mẫu dùng để trộn thư: bản gốc nếu có trường trộn thư (MERGEFIELD / «TÊN»), không thì bản đã chuyển */
function mergeBuf(t) {
  try { if (t.original && DF.hasMergeFields(t.original)) return t.original; } catch { /* bản gốc .doc */ }
  return t.data;
}
/** Ghép người trong Excel với hồ sơ nhân sự theo số CCCD (= mã NV) */
async function matchUsers(list) {
  const ids = [...new Set(list.map((x) => digits(x.so_cccd)).filter((x) => x.length >= 9))];
  if (!ids.length) return new Map();
  const { rows } = await query(`SELECT u.id, u.company_id, u.department_id, regexp_replace(COALESCE(NULLIF(p.id_number,''), u.employee_code), '[^0-9]', '', 'g') AS cccd
     FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id
    WHERE regexp_replace(COALESCE(NULLIF(p.id_number,''), u.employee_code), '[^0-9]', '', 'g') = ANY($1) OR regexp_replace(u.employee_code, '[^0-9]', '', 'g') = ANY($1)`, [ids]);
  const m = new Map();
  for (const r of rows) m.set(r.cccd, r);
  return m;
}
async function sourceInfo(src) {
  if (!src) return { source: null };
  const list = src.wb.rows.map((r) => EM.summary(src.wb.headers, r));
  const users = await matchUsers(list);
  return {
    source: { id: src.id, file_name: src.file_name, sheet: src.wb.sheet, sheets: src.wb.sheets, uploaded_at: src.uploaded_at, uploaded_by: src.uploaded_by_name, rows: list.length, headers: src.wb.headers },
    people: list.map((x) => ({ ...x, user_id: users.get(digits(x.so_cccd))?.id || null })),
  };
}
router.get('/excel', ah(async (req, res) => res.json(await sourceInfo(await loadSource()))));
router.post('/excel', ah(async (req, res) => {
  const b = validate(z.object({ name: z.string().max(255), data: z.string().min(1), sheet: z.string().max(120).optional() }), req.body);
  if (!/\.xls[xm]?$/i.test(b.name)) throw httpError(400, 'Chỉ nhận file Excel (.xlsx, .xls)');
  const buf = Buffer.from(b.data, 'base64');
  if (buf.length > 30 * 1024 * 1024) throw httpError(400, 'File quá lớn (tối đa 30MB)');
  let wb;
  try { wb = EM.readWorkbook(buf, b.sheet); } catch (e) { throw httpError(400, e.message); }
  const { rows } = await query('INSERT INTO hr_excel_sources(file_name, data, sheet_name, row_count, uploaded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [b.name.slice(0, 255), buf, wb.sheet, wb.rows.length, req.user.id]);
  xlsCache.clear(); xlsCache.set(rows[0].id, wb);
  res.json(await sourceInfo(await loadSource(rows[0].id)));
}));
router.get('/excel/file', ah(async (req, res) => {
  const r = (await query('SELECT file_name, data FROM hr_excel_sources ORDER BY id DESC LIMIT 1')).rows[0];
  if (!r) throw httpError(404, 'Chưa có file');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(r.file_name)}`);
  res.send(r.data);
}));
/** Xem trước cách ghép trường của mẫu với cột Excel */
router.get('/excel/match/:tid(\\d+)', ah(async (req, res) => {
  const t = (await query('SELECT data, original, format FROM contract_doc_templates WHERE id=$1', [req.params.tid])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  const src = await loadSource();
  if (!src) throw httpError(400, 'Chưa tải file Excel nhân sự');
  if (t.format !== 'docx') throw httpError(400, 'Trộn thư từ Excel dùng mẫu Word (.docx)');
  const buf = mergeBuf(t);
  const names = DF.mergeNames(buf);
  const m = EM.matchFields(names, src.wb.headers);
  res.json({ merge: DF.hasMergeFields(buf), fields: names.map((n) => ({ field: n, column: m.get(n) })) });
}));
router.post('/excel/generate', ah(async (req, res) => {
  const b = validate(z.object({ template_id: z.coerce.number().int(), rows: z.array(z.coerce.number().int()).min(1).max(1000), save: z.boolean().default(false) }), req.body);
  const t = (await query('SELECT * FROM contract_doc_templates WHERE id=$1', [b.template_id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu hợp đồng');
  if (t.format !== 'docx') throw httpError(400, 'Trộn thư từ Excel dùng mẫu Word (.docx)');
  const src = await loadSource();
  if (!src) throw httpError(400, 'Chưa tải file Excel nhân sự');
  const tbuf = mergeBuf(t);
  const names = DF.mergeNames(tbuf);
  const map = EM.matchFields(names, src.wb.headers);
  const pick = new Set(b.rows);
  const rows = src.wb.rows.filter((r) => pick.has(r.__row));
  const list = rows.map((r) => EM.summary(src.wb.headers, r));
  const users = await matchUsers(list);
  const type = t.type_id ? (await query('SELECT * FROM contract_types WHERE id=$1', [t.type_id])).rows[0] : null;
  const prefix = t.doc_prefix || (type?.base_type === 'probation' ? 'HĐTV' : 'HĐLĐ');
  const zip = new AdmZip();
  const result = { count: 0, saved: 0, not_saved: [], files: [], missing: names.filter((n) => !map.get(n)) };
  const usedNames = new Set();
  const editSc = can(req.user, 'hrm_contract', 'create');
  const kxd = (v) => (v == null || v === '' ? '…………' : v);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]; const info = list[i];
    const buf = DF.mergeDocx(tbuf, (name) => { const c = map.get(name); return c ? kxd(row[c]) : '…………'; });
    let fname = `${prefix} - ${safe(info.ho_ten || 'nguoi lao dong')}${info.ma_cong_ty ? ` - ${safe(info.ma_cong_ty)}` : ''}.docx`;
    while (usedNames.has(fname)) fname = fname.replace(/(\.\w+)$/, ` (${usedNames.size})$1`);
    usedNames.add(fname);
    zip.addFile(fname, buf);
    result.count++; result.files.push(fname);
    if (b.save) {
      const u = users.get(digits(info.so_cccd));
      if (!u) { result.not_saved.push(`${info.ho_ten}: chưa có hồ sơ nhân sự khớp số CCCD ${info.so_cccd || '(trống)'}`); continue; }
      if (!inScope(req.user, editSc, u)) { result.not_saved.push(`${info.ho_ten}: ngoài phạm vi được phép`); continue; }
      const g = (...n) => { const c = EM.col(src.wb.headers, ...n); return c ? row[c] : ''; };
      const iso = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
      const num = (x) => (x === undefined || x === '' || x == null ? null : Number(String(x).replace(/[^\d]/g, '')) || null);
      await tx(async (c) => {
        const { rows: k } = await c.query(
          `INSERT INTO employee_contracts(user_id, contract_no, contract_type, type_id, sign_date, start_date, position, base_salary, status, sign_status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active','unsigned',$9) RETURNING id`,
          [u.id, `…/${new Date().getFullYear()}/${prefix}-${g('Ký hiệu') || info.ma_cong_ty || ''}`.slice(0, 60), type?.base_type === 'appendix' ? 'definite' : type?.base_type || 'definite', type?.id || null,
           iso(g('Ngày chính thức in')), iso(g('Ngày chính thức in')) || new Date().toISOString().slice(0, 10), (info.vi_tri || '').slice(0, 120) || null, num(g('LƯƠNG CƠ BẢN in', 'LƯƠNG CƠ BẢN')), req.user.id]);
        await c.query('INSERT INTO contract_files(contract_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
          [k[0].id, fname, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buf.length, buf, req.user.id]);
      });
      result.saved++;
    }
  }
  const token = crypto.randomBytes(16).toString('hex');
  const single = result.count === 1;
  store.set(token, { at: Date.now(), name: single ? result.files[0] : `Hop-dong-${t.name}-${new Date().toISOString().slice(0, 10)}.zip`, buf: single ? zip.getEntries()[0].getData() : zip.toBuffer(), uid: req.user.id, format: single ? 'docx' : 'zip' });
  res.json({ ...result, token });
}));

/* ---------- Đồng bộ thông tin từ file Excel vào hồ sơ nhân sự (khớp số CCCD) ---------- */
const GENDER_IN = (s) => (/^(ông|nam)$/i.test(String(s).trim()) ? 'male' : /^(bà|nữ)$/i.test(String(s).trim()) ? 'female' : null);
const isoD = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
const SYNC = [ // [khóa, nhãn, bảng, cột, tiêu đề Excel…, chuyển đổi]
  ['full_name', 'Họ và tên', 'users', 'full_name', ['HỌ VÀ TÊN']],
  ['gender', 'Giới tính', 'p', 'gender', ['GIỚI TÍNH'], GENDER_IN],
  ['birth_date', 'Ngày sinh', 'p', 'birth_date', ['NGÀY SINH'], isoD],
  ['permanent_address', 'Hộ khẩu thường trú', 'p', 'permanent_address', ['HỘ KHẨU THƯỜNG TRÚ']],
  ['id_number', 'Số CCCD', 'p', 'id_number', ['SỐ CMT', 'SỐ CCCD']],
  ['id_issue_date', 'Ngày cấp CCCD', 'p', 'id_issue_date', ['NGÀY CẤP'], isoD],
  ['id_issue_place', 'Nơi cấp', 'p', 'id_issue_place', ['NƠI CẤP']],
  ['education_level', 'Trình độ', 'p', 'education_level', ['Trình độ']],
  ['school', 'Trường đào tạo', 'p', 'school', ['TRƯỜNG ĐÀO TẠO']],
  ['phone', 'Số điện thoại', 'users', 'phone', ['SĐT']],
  ['position', 'Vị trí', 'users', 'position', ['VỊ TRÍ']],
  ['work_location', 'Địa điểm làm việc', 'p', 'work_location', ['ĐỊA ĐIỂM LÀM VIỆC']],
];
router.post('/excel/sync', ah(async (req, res) => {
  const b = validate(z.object({ apply: z.boolean().default(false), fields: z.array(z.string()).optional(), rows: z.array(z.coerce.number().int()).optional() }), req.body);
  const sc = can(req.user, 'hrm_profile', 'edit');
  if (!sc) throw httpError(403, 'Bạn không có quyền sửa hồ sơ nhân sự');
  const src = await loadSource();
  if (!src) throw httpError(400, 'Chưa tải file Excel nhân sự');
  const want = new Set(b.fields || SYNC.map((x) => x[0]));
  const rows = b.rows ? src.wb.rows.filter((r) => b.rows.includes(r.__row)) : src.wb.rows;
  const list = rows.map((r) => EM.summary(src.wb.headers, r));
  const users = await matchUsers(list);
  const ids = [...new Set([...users.values()].map((u) => u.id))];
  const cur = new Map((await query(`SELECT u.id, u.full_name, u.phone, u.position, u.company_id, u.department_id, p.* FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE u.id = ANY($1::int[])`, [ids])).rows.map((r) => [r.id, r]));
  const out = { matched: 0, unmatched: [], changes: [], updated: 0 };
  const fmt = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : String(v));
  const show = (key, v) => (key === 'gender' ? ({ male: 'Nam', female: 'Nữ' }[v] || v) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v);
  const seen = new Set();
  // 1 người có nhiều dòng trong file → lấy dòng dưới cùng (mới nhất)
  for (let i = rows.length - 1; i >= 0; i--) {
    const u = users.get(digits(list[i].so_cccd));
    if (!u) { out.unmatched.unshift({ row: rows[i].__row, ho_ten: list[i].ho_ten, so_cccd: list[i].so_cccd }); continue; }
    if (!inScope(req.user, sc, u) || seen.has(u.id)) continue;
    seen.add(u.id);
    out.matched++;
    const now = cur.get(u.id) || {};
    const diff = [];
    for (const [key, label, tbl, colName, heads, conv] of SYNC) {
      if (!want.has(key)) continue;
      const h = EM.col(src.wb.headers, ...heads); if (!h) continue;
      let v = String(rows[i][h] || '').trim(); if (!v) continue;
      if (conv) { v = conv(v); if (!v) continue; }
      const old = fmt(now[colName]);
      if (old.trim() === v) continue;
      diff.push({ key, label, tbl, col: colName, old, value: v });
    }
    if (!diff.length) continue;
    out.changes.unshift({ user_id: u.id, row: rows[i].__row, ho_ten: list[i].ho_ten, diff: diff.map(({ key, label, old, value }) => ({ key, label, old: show(key, old), value: show(key, value) })) });
    if (b.apply) {
      await tx(async (c) => {
        const uf = diff.filter((d) => d.tbl === 'users'); const pf = diff.filter((d) => d.tbl === 'p');
        if (uf.length) await c.query(`UPDATE users SET ${uf.map((d, k) => `${d.col} = $${k + 2}`).join(', ')} WHERE id = $1`, [u.id, ...uf.map((d) => d.value.slice(0, 255))]);
        if (pf.length) {
          await c.query('INSERT INTO employee_profiles(user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [u.id]);
          await c.query(`UPDATE employee_profiles SET ${pf.map((d, k) => `${d.col} = $${k + 2}`).join(', ')}, updated_at = NOW() WHERE user_id = $1`, [u.id, ...pf.map((d) => d.value)]);
        }
      });
      out.updated++;
    }
  }
  res.json({ ...out, fields: SYNC.map(([key, label]) => ({ key, label })) });
}));

module.exports = router;
