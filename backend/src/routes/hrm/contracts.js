/** Hợp đồng lao động (kiểu Base HRM): loại HĐ, danh sách, ký, tệp đính kèm */
const {
  ExcelJS, addDays, ah, can, dateOpt, fmt, guard, httpError, inScope, intOpt, loadEmp, moneyOpt, need,
  query, scopeSql, str, today, tx, validate, z,
} = require('./_shared');

/* ===================== HỢP ĐỒNG (kiểu Base HRM) ===================== */
const CONTRACT = { probation: 'Thử việc', definite: 'Xác định thời hạn', indefinite: 'Không xác định thời hạn', seasonal: 'Thời vụ', service: 'Dịch vụ / khoán việc', intern: 'Thực tập', appendix: 'Phụ lục' };
/** Thành phần lương trên hợp đồng (như Base) */
const SALARY_COMPONENTS = [
  ['insurance', 'Khoản lương bảo hiểm xã hội'], ['performance', 'Khoản lương tính theo hiệu quả công việc'], ['phone', 'Hỗ trợ tiền điện thoại'],
  ['meal', 'Hỗ trợ ăn ca'], ['uniform', 'Chi trang phục'], ['fuel', 'Hỗ trợ xăng xe (đi lại)'], ['housing', 'Hỗ trợ nhà ở'],
  ['kpi', 'Khoản lương hưởng theo hiệu quả công việc (KPI)'], ['off_contract', 'Phụ cấp ngoài HĐ'], ['colleague_fund', 'Quỹ đồng nghiệp'],
];
const SIGN = { unsigned: 'Chưa ký', pending: 'Chờ ký', signed: 'Đã ký' };
const contractSchema = z.object({
  type_id: intOpt,
  contract_type: z.enum(Object.keys(CONTRACT)).optional(),
  contract_no: str(60), sign_date: dateOpt,
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Nhập ngày bắt đầu'), end_date: dateOpt, position: str(120),
  office: str(255), work_schedule: str(255), specialty: str(255),
  salary_total: moneyOpt, base_salary: moneyOpt, insurance_salary: moneyOpt, allowance: moneyOpt,
  components: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).optional().default({}),
  status: z.enum(['draft', 'active', 'expired', 'terminated']).default('active'),
  sign_status: z.enum(['unsigned', 'pending', 'signed']).default('signed'),
  note: str(5000), extra_info: str(5000),
  file: z.object({ name: z.string().max(255), content: z.string() }).optional().nullable(),
  files: z.array(z.object({ name: z.string().max(255), content: z.string() })).max(20).optional().default([]),
});
const MIME_OF = (n) => ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })[(n.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase()] || 'application/octet-stream';
async function contractTarget(req, cid) {
  const k = (await query('SELECT * FROM employee_contracts WHERE id=$1', [cid])).rows[0];
  if (!k) throw httpError(404, 'Không tìm thấy hợp đồng');
  return { k, e: await loadEmp(k.user_id) };
}
function cleanComponents(c) {
  const out = {};
  for (const [key] of SALARY_COMPONENTS) {
    const v = c?.[key];
    if (v !== undefined && v !== null && v !== '') { const n = Math.round(Number(String(v).replace(/[^\d.-]/g, ''))); if (Number.isFinite(n)) out[key] = n; }
  }
  if (c?.standard_days) out.standard_days = String(c.standard_days).slice(0, 30); // Công chuẩn: "Ca", "26"…
  return out;
}
async function saveContract(req, userId, b, id) {
  if (b.end_date && b.end_date < b.start_date) throw httpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
  let type = null;
  if (b.type_id) type = (await query('SELECT * FROM contract_types WHERE id=$1', [b.type_id])).rows[0];
  if (b.type_id && !type) throw httpError(400, 'Loại hợp đồng không tồn tại');
  const baseType = type?.base_type || b.contract_type || 'definite';
  const comps = cleanComponents(b.components);
  const files = [...(b.files || []), ...(b.file?.content ? [b.file] : [])];
  const vals = [b.contract_no, baseType, b.type_id, b.sign_date, b.start_date, b.end_date, b.position, b.base_salary, b.insurance_salary ?? comps.insurance ?? null,
    b.allowance, b.status, b.note, b.office, b.work_schedule, b.specialty, b.salary_total, JSON.stringify(comps), b.extra_info, b.sign_status];
  return tx(async (c) => {
    if (b.status === 'active' && baseType !== 'appendix') {
      await c.query(`UPDATE employee_contracts SET status='expired' WHERE user_id=$1 AND status='active' AND contract_type <> 'appendix' AND id <> COALESCE($2, 0)`, [userId, id || null]);
    }
    let cid = id;
    if (id) {
      await c.query(`UPDATE employee_contracts SET contract_no=$1, contract_type=$2, type_id=$3, sign_date=$4, start_date=$5, end_date=$6, position=$7, base_salary=$8,
                       insurance_salary=$9, allowance=$10, status=$11, note=$12, office=$13, work_schedule=$14, specialty=$15, salary_total=$16, components=$17,
                       extra_info=$18, sign_status=$19, updated_at=NOW() WHERE id=$20`, [...vals, id]);
    } else {
      cid = (await c.query(`INSERT INTO employee_contracts(contract_no, contract_type, type_id, sign_date, start_date, end_date, position, base_salary, insurance_salary,
                               allowance, status, note, office, work_schedule, specialty, salary_total, components, extra_info, sign_status, user_id, created_by)
                             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`, [...vals, userId, req.user.id])).rows[0].id;
    }
    for (const f of files) {
      const buf = Buffer.from(f.content, 'base64');
      if (!buf.length || buf.length > 25 * 1024 * 1024) continue;
      await c.query('INSERT INTO contract_files(contract_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [cid, f.name.slice(0, 255), MIME_OF(f.name), buf.length, buf, req.user.id]);
    }
    // HĐ chính thức đang hiệu lực -> cập nhật hồ sơ (ngày chính thức, văn phòng, lịch làm việc, chức danh)
    if (b.status === 'active' && ['definite', 'indefinite'].includes(baseType)) {
      await c.query(`UPDATE employee_profiles SET official_date = COALESCE(official_date, $2), office = COALESCE($3, office), work_schedule = COALESCE($4, work_schedule),
                       specialty = COALESCE($5, specialty), work_status = CASE WHEN work_status = 'probation' THEN 'working' ELSE work_status END WHERE user_id = $1`,
      [userId, b.start_date, b.office, b.work_schedule, b.specialty]);
    }
    if (b.status === 'active' && baseType === 'probation') {
      await c.query(`UPDATE employee_profiles SET probation_end = COALESCE($2, probation_end), work_status = CASE WHEN work_status = 'working' AND official_date IS NULL THEN 'probation' ELSE work_status END WHERE user_id = $1`, [userId, b.end_date]);
    }
    return cid;
  });
}
const K_COLS = `k.id, k.user_id, k.contract_no, k.contract_type, k.type_id, k.start_date, k.end_date, k.sign_date, k.status, k.sign_status, k.base_salary, k.salary_total,
  k.insurance_salary, k.allowance, k.position, k.office, k.work_schedule, k.created_at,
  t.code AS type_code, t.name AS type_name, u.full_name, u.employee_code, u.position AS user_position, d.name AS department_name, c.name AS company_name,
  COALESCE(p.work_status,'working') AS work_status, (SELECT COUNT(*) FROM contract_files f WHERE f.contract_id = k.id) AS file_count`;
const K_FROM = `FROM employee_contracts k JOIN users u ON u.id = k.user_id LEFT JOIN employee_profiles p ON p.user_id = u.id
  LEFT JOIN contract_types t ON t.id = k.type_id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id`;
const typeSchema = z.object({ code: z.string().trim().min(1).max(30), name: z.string().trim().min(1).max(255), base_type: z.enum(Object.keys(CONTRACT)),
  default_months: intOpt, description: str(2000), sort_order: z.coerce.number().int().optional().default(0), is_active: z.boolean().optional().default(true) });
/* File đính kèm hợp đồng */
async function fileTarget(req, fid) {
  const f = (await query('SELECT f.*, k.user_id FROM contract_files f JOIN employee_contracts k ON k.id = f.contract_id WHERE f.id=$1', [fid])).rows[0];
  if (!f) throw httpError(404, 'Không tìm thấy file');
  return { f, e: await loadEmp(f.user_id) };
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/contract-types', ah(async (req, res) => {
    const { rows } = await query(`SELECT t.*, (SELECT COUNT(*) FROM employee_contracts k WHERE k.type_id = t.id) AS contract_count FROM contract_types t ORDER BY t.sort_order, t.code`);
    res.json({ items: rows, base_types: CONTRACT, components: SALARY_COMPONENTS, sign: SIGN });
  }));
  router.post('/contract-types', need('hrm_contract', 'edit'), ah(async (req, res) => {
    const b = validate(typeSchema, req.body);
    const r = await query('INSERT INTO contract_types(code, name, base_type, default_months, description, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [b.code, b.name, b.base_type, b.default_months, b.description, b.sort_order, b.is_active]);
    res.status(201).json({ id: r.rows[0].id });
  }));
  router.put('/contract-types/:tid(\\d+)', need('hrm_contract', 'edit'), ah(async (req, res) => {
    const b = validate(typeSchema, req.body);
    await query('UPDATE contract_types SET code=$1, name=$2, base_type=$3, default_months=$4, description=$5, sort_order=$6, is_active=$7 WHERE id=$8',
      [b.code, b.name, b.base_type, b.default_months, b.description, b.sort_order, b.is_active, req.params.tid]);
    res.json({ ok: true });
  }));
  router.delete('/contract-types/:tid(\\d+)', need('hrm_contract', 'delete'), ah(async (req, res) => {
    const n = (await query('SELECT COUNT(*) AS n FROM employee_contracts WHERE type_id=$1', [req.params.tid])).rows[0].n;
    if (n) { await query('UPDATE contract_types SET is_active = FALSE WHERE id=$1', [req.params.tid]); return res.json({ ok: true, deactivated: true, message: `Loại này đang dùng cho ${n} hợp đồng nên chỉ ngừng sử dụng` }); }
    await query('DELETE FROM contract_types WHERE id=$1', [req.params.tid]);
    res.json({ ok: true });
  }));
  /** Danh sách hợp đồng: lọc, tìm, sắp xếp, phân trang */
  router.get('/contracts', need('hrm_contract', 'view'), ah(async (req, res) => {
    const params = [];
    const where = [scopeSql(req.user, can(req.user, 'hrm_contract', 'view'), params)];
    const f = req.query;
    const add = (cond, v) => { params.push(v); where.push(cond.replace(/\?/g, `$${params.length}`)); };
    if (f.expiring) { add(`k.status='active' AND k.end_date IS NOT NULL AND k.end_date <= ?::date`, addDays(today(), Number(f.expiring) || 30)); where.push(`k.end_date >= CURRENT_DATE`); }
    if (f.current === '1') where.push(`k.status='active' AND (k.end_date IS NULL OR k.end_date >= CURRENT_DATE) AND k.start_date <= CURRENT_DATE`);
    if (f.status) add('k.status = ?', f.status);
    if (f.sign_status) add('k.sign_status = ?', f.sign_status);
    if (f.type_id) add('k.type_id = ?', f.type_id);
    if (f.emp_status === 'active') where.push(`COALESCE(p.work_status,'working') <> 'resigned'`);
    else if (f.emp_status) add(`COALESCE(p.work_status,'working') = ?`, f.emp_status);
    if (f.company_id) add('u.company_id = ?', f.company_id);
    if (f.department_id) add('u.department_id = ?', f.department_id);
    if (f.user_id) add('k.user_id = ?', f.user_id);
    if (f.from) add('COALESCE(k.end_date, \'9999-12-31\') >= ?::date', f.from); // hiệu lực giao với khoảng
    if (f.to) add('k.start_date <= ?::date', f.to);
    if (f.q) add('(u.full_name ILIKE ? OR u.employee_code ILIKE ? OR k.contract_no ILIKE ?)', `%${f.q}%`);
    const SORT = { start_desc: 'k.start_date DESC, k.id DESC', start_asc: 'k.start_date, k.id', end_asc: 'k.end_date NULLS LAST, k.id', name: 'u.full_name, k.start_date DESC', created_desc: 'k.id DESC' };
    const order = SORT[f.sort] || SORT.start_desc;
    const ipp = Math.min(Math.max(Number(f.ipp) || 30, 1), 500);
    const page = Math.max(Number(f.page) || 1, 1);
    const total = (await query(`SELECT COUNT(*) AS n ${K_FROM} WHERE ${where.join(' AND ')}`, params)).rows[0].n;
    const { rows } = await query(`SELECT ${K_COLS} ${K_FROM} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${ipp} OFFSET ${(page - 1) * ipp}`, params);
    res.json({ total, page, ipp, items: rows.map((r) => ({ ...r, base_label: CONTRACT[r.contract_type], sign_label: SIGN[r.sign_status] })) });
  }));
  /** Tổng quan: HĐ hiện tại, sắp hết hạn, nhân sự chưa có HĐ */
  router.get('/contracts/overview', need('hrm_contract', 'view'), ah(async (req, res) => {
    const sc = can(req.user, 'hrm_contract', 'view');
    const params = [];
    const w = scopeSql(req.user, sc, params);
    const days = Number(req.query.days) || 30;
    const r = (await query(`SELECT
        COUNT(*) FILTER (WHERE k.status='active' AND (k.end_date IS NULL OR k.end_date >= CURRENT_DATE)) AS current,
        COUNT(*) FILTER (WHERE k.status='active' AND k.end_date BETWEEN CURRENT_DATE AND CURRENT_DATE + ${days}) AS expiring,
        COUNT(*) FILTER (WHERE k.status='active' AND k.end_date < CURRENT_DATE) AS overdue,
        COUNT(*) FILTER (WHERE k.sign_status <> 'signed' AND k.status IN ('active','draft')) AS unsigned,
        COUNT(*) AS total ${K_FROM} WHERE ${w}`, params)).rows[0];
    const p2 = [];
    const none = (await query(`SELECT COUNT(*) AS n FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id
        WHERE ${scopeSql(req.user, sc, p2)} AND u.username <> 'admin' AND COALESCE(p.work_status,'working') <> 'resigned'
          AND NOT EXISTS (SELECT 1 FROM employee_contracts k WHERE k.user_id = u.id AND k.status='active' AND (k.end_date IS NULL OR k.end_date >= CURRENT_DATE))`, p2)).rows[0].n;
    res.json({ ...r, no_contract: none, days });
  }));
  /** Chờ hợp đồng: nhân sự đang làm chưa có HĐ hiệu lực */
  router.get('/contracts/pending', need('hrm_contract', 'view'), ah(async (req, res) => {
    const params = [];
    const where = [scopeSql(req.user, can(req.user, 'hrm_contract', 'view'), params), `u.username <> 'admin'`, `COALESCE(p.work_status,'working') <> 'resigned'`,
      `NOT EXISTS (SELECT 1 FROM employee_contracts k WHERE k.user_id = u.id AND k.status='active' AND (k.end_date IS NULL OR k.end_date >= CURRENT_DATE))`];
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(u.full_name ILIKE $${params.length} OR u.employee_code ILIKE $${params.length})`); }
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.employee_code, u.position, d.name AS department_name, c.name AS company_name, COALESCE(p.work_status,'working') AS work_status, p.hire_date,
              (SELECT MAX(k.end_date) FROM employee_contracts k WHERE k.user_id = u.id) AS last_end,
              (SELECT t.code FROM employee_contracts k LEFT JOIN contract_types t ON t.id = k.type_id WHERE k.user_id = u.id ORDER BY k.start_date DESC LIMIT 1) AS last_type
         FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN companies c ON c.id = u.company_id
        WHERE ${where.join(' AND ')} ORDER BY last_end NULLS FIRST, u.full_name LIMIT 2000`, params);
    res.json(rows);
  }));
  router.get('/contracts/export', need('hrm_contract', 'export'), ah(async (req, res) => {
    const params = [];
    const where = [scopeSql(req.user, can(req.user, 'hrm_contract', 'export'), params)];
    if (req.query.type_id) { params.push(req.query.type_id); where.push(`k.type_id = $${params.length}`); }
    if (req.query.status) { params.push(req.query.status); where.push(`k.status = $${params.length}`); }
    const { rows } = await query(`SELECT ${K_COLS}, k.components ${K_FROM} WHERE ${where.join(' AND ')} ORDER BY u.full_name, k.start_date`, params);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Hợp đồng');
    ws.columns = [['STT', 6], ['Mã NV', 12], ['Nhân sự', 26], ['Phòng ban', 22], ['Mã HĐ', 16], ['Phân loại', 12], ['Ngày bắt đầu', 13], ['Ngày kết thúc', 13], ['Trạng thái ký', 12],
      ['Tổng lương', 14], ['Lương cơ bản', 14], ...SALARY_COMPONENTS.map(([, l]) => [l, 16]), ['Văn phòng', 20], ['Lịch làm việc', 22], ['Vị trí', 22]].map(([header, width]) => ({ header, width }));
    ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }; c.alignment = { wrapText: true }; });
    rows.forEach((r, i) => ws.addRow([i + 1, r.employee_code, r.full_name, r.department_name, r.contract_no, r.type_code || CONTRACT[r.contract_type], fmt(r.start_date || ''), fmt(r.end_date || ''),
      SIGN[r.sign_status], r.salary_total, r.base_salary, ...SALARY_COMPONENTS.map(([k]) => r.components?.[k] ?? ''), r.office, r.work_schedule, r.position]));
    ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="hop-dong-${today()}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  }));
  router.get('/contracts/:cid(\\d+)', ah(async (req, res) => {
    const { k, e } = await contractTarget(req, req.params.cid);
    guard(req.user, 'hrm_contract', 'view', e);
    const row = (await query(`SELECT ${K_COLS}, k.components, k.note, k.extra_info, k.updated_at, cb.full_name AS created_by_name ${K_FROM}
       LEFT JOIN users cb ON cb.id = k.created_by WHERE k.id = $1`, [k.id])).rows[0];
    const files = (await query('SELECT id, file_name, mime, size, created_at FROM contract_files WHERE contract_id=$1 ORDER BY id', [k.id])).rows;
    res.json({ ...row, base_label: CONTRACT[row.contract_type], sign_label: SIGN[row.sign_status], files, components_def: SALARY_COMPONENTS,
      permissions: { edit: inScope(req.user, can(req.user, 'hrm_contract', 'edit'), e), delete: inScope(req.user, can(req.user, 'hrm_contract', 'delete'), e) } });
  }));
  router.post('/employees/:id(\\d+)/contracts', ah(async (req, res) => {
    const e = await loadEmp(req.params.id);
    guard(req.user, 'hrm_contract', 'create', e);
    res.status(201).json({ id: await saveContract(req, e.id, validate(contractSchema, req.body)) });
  }));
  router.put('/contracts/:cid(\\d+)', ah(async (req, res) => {
    const { k, e } = await contractTarget(req, req.params.cid);
    guard(req.user, 'hrm_contract', 'edit', e);
    await saveContract(req, e.id, validate(contractSchema, req.body), k.id);
    res.json({ ok: true });
  }));
  router.post('/contracts/:cid(\\d+)/sign', ah(async (req, res) => {
    const { k, e } = await contractTarget(req, req.params.cid);
    guard(req.user, 'hrm_contract', 'edit', e);
    const { sign_status } = validate(z.object({ sign_status: z.enum(['unsigned', 'pending', 'signed']) }), req.body);
    await query('UPDATE employee_contracts SET sign_status=$1::varchar, sign_date = CASE WHEN $1::varchar = \'signed\' THEN COALESCE(sign_date, CURRENT_DATE) ELSE sign_date END, updated_at=NOW() WHERE id=$2', [sign_status, k.id]);
    res.json({ ok: true });
  }));
  router.delete('/contracts/:cid(\\d+)', ah(async (req, res) => {
    const { k, e } = await contractTarget(req, req.params.cid);
    guard(req.user, 'hrm_contract', 'delete', e);
    await query('DELETE FROM employee_contracts WHERE id=$1', [k.id]);
    res.json({ ok: true });
  }));
  router.get('/contract-files/:fid(\\d+)', ah(async (req, res) => {
    const { f, e } = await fileTarget(req, req.params.fid);
    guard(req.user, 'hrm_contract', 'view', e);
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
    res.end(f.data);
  }));
  router.delete('/contract-files/:fid(\\d+)', ah(async (req, res) => {
    const { f, e } = await fileTarget(req, req.params.fid);
    guard(req.user, 'hrm_contract', 'edit', e);
    await query('DELETE FROM contract_files WHERE id=$1', [f.id]);
    res.json({ ok: true });
  }));
  // tương thích bản cũ: file đầu tiên của hợp đồng
  router.get('/contracts/:cid(\\d+)/file', ah(async (req, res) => {
    const { k, e } = await contractTarget(req, req.params.cid);
    guard(req.user, 'hrm_contract', 'view', e);
    const f = (await query('SELECT * FROM contract_files WHERE contract_id=$1 ORDER BY id LIMIT 1', [k.id])).rows[0];
    if (!f) throw httpError(404, 'Hợp đồng chưa có file');
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
    res.end(f.data);
  }));
};
