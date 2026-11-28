/** Đồng bộ Fastwork: tải mẫu, xuất đầy đủ, nhập hồ sơ từ Excel */
const {
  EMP_FROM, ExcelJS, ah, bcrypt, can, cccdOf, empWhere, fieldConfig, fmt, httpError, inScope, intOpt,
  need, query, today, tx, validate, z,
} = require('./_shared');

const customExtra = (cfg) => cfg.custom.map((f) => ({ key: `custom.${f.key}`, label: f.label, type: f.type }));
/* ---------- Đồng bộ Fastwork: mẫu, xuất, nhập ---------- */
const FW = require('../../lib/fastwork');
function fwSheet(wb, rows, cfg = { hidden: [], custom: [] }) {
  const ws = wb.addWorksheet('Nhân sự');
  const FIELDS = FW.FIELDS.filter(([k]) => !cfg.hidden.includes(k));
  ws.columns = [...FIELDS.map(([k, label]) => ({ header: label, key: k, width: Math.max(12, Math.min(34, label.length + 4)) })),
    ...cfg.custom.map((f) => ({ header: f.label, key: `custom.${f.key}`, width: Math.max(12, Math.min(34, f.label.length + 4)) }))];
  ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF302E6D' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
  const G = { male: 'Nam', female: 'Nữ', other: 'Khác' };
  for (const r of rows) {
    const o = {};
    for (const f of cfg.custom) { const v = r.custom?.[f.key]; o[`custom.${f.key}`] = v == null ? '' : f.type === 'date' && v ? fmt(v) : v; }
    for (const [k, , type] of FIELDS) {
      let v = r[k];
      if (k === 'source_department') v = r.department_name || r.source_department;
      if (k === 'company_name') v = r.company_name;
      if (k === 'profile_kind') v = r.profile_kind || FW.KIND_LABEL[r.work_status || 'working'];
      if (type === 'date' && v) v = fmt(v);
      if (type === 'gender') v = G[v] || '';
      if (type === 'bool') v = v === true ? 'Có' : v === false ? 'Không' : '';
      if (type === 'money' || type === 'number') v = v == null ? '' : Number(v);
      o[k] = v ?? '';
    }
    ws.addRow(o);
  }
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
  return ws;
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/employees/fastwork-template', need('hrm_profile', 'create'), ah(async (req, res) => {
    const wb = new ExcelJS.Workbook();
    fwSheet(wb, [], await fieldConfig());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-nhan-su.xlsx"');
    await wb.xlsx.write(res); res.end();
  }));
  router.get('/employees/export-full', need('hrm_profile', 'export'), ah(async (req, res) => {
    const { params, where } = empWhere(req, can(req.user, 'hrm_profile', 'export'));
    const { rows } = await query(`SELECT p.*, u.employee_code, u.full_name, u.email, u.phone, u.position, c.name AS company_name, d.name AS department_name ${EMP_FROM}
       WHERE ${where} ORDER BY c.name, d.name, u.full_name`, params);
    const wb = new ExcelJS.Workbook();
    fwSheet(wb, rows, await fieldConfig());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="nhan-su-day-du-${today()}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  }));
  /**
   * Nhập nhân sự từ file Excel xuất của Fastwork (hoặc mẫu của AMACCAO).
   *  mode=preview: chỉ đọc & báo trước; mode=commit: ghi. Khớp theo Mã nhân viên (có thì cập nhật, chưa có thì thêm mới).
   */
  router.post('/employees/import', need('hrm_profile', 'create'), ah(async (req, res) => {
    const b = validate(z.object({
      data: z.string().min(1), mode: z.enum(['preview', 'commit']).default('preview'),
      default_company_id: intOpt, create_departments: z.boolean().default(true),
      overwrite_empty: z.boolean().default(false), create_accounts: z.boolean().default(false), default_password: z.string().optional().or(z.literal('')),
      org_map: z.record(z.string(), z.union([z.number(), z.string()])).default({}), // tên phòng ban (đã chuẩn hóa) -> id công ty | "new:Tên công ty"
    }), req.body);
    if (b.create_accounts && (b.default_password || '').length < 6) throw httpError(400, 'Mật khẩu mặc định tối thiểu 6 ký tự');
    const cfg = await fieldConfig();
    const parsed = FW.parseSheet(Buffer.from(b.data, 'base64'), customExtra(cfg));
    // trường đã ẩn thì không nhập
    for (const r of parsed.rows) {
      for (const k of cfg.hidden) if (!['source_department', 'company_name'].includes(k)) delete r[k];
      r.custom = {};
      for (const f of cfg.custom) if (r[`custom.${f.key}`] != null) { r.custom[f.key] = r[`custom.${f.key}`]; delete r[`custom.${f.key}`]; }
    }
    // gộp các dòng trùng CCCD / mã trong file: dòng sau bổ sung / ghi đè dòng trước
    const merged = [];
    { const at = new Map();
      for (const r of parsed.rows) {
        const k = cccdOf(r.id_number) || (r.employee_code || '').toLowerCase();
        if (k && at.has(k)) {
          const o = at.get(k);
          for (const [kk, v] of Object.entries(r)) if (v != null && v !== '' && kk !== 'custom') o[kk] = v;
          Object.assign(o.custom, r.custom); o._dups = (o._dups || 1) + 1;
        } else { if (k) at.set(k, r); merged.push(r); }
      }
      parsed.mergedCount = parsed.rows.length - merged.length;
      parsed.rows = merged;
    }
    const depts = (await query('SELECT d.id, d.name, d.company_id FROM departments d')).rows;
    const allUsers = (await query(`SELECT u.id, u.employee_code, u.company_id, u.department_id, p.id_number, p.old_employee_code
                                      FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id`)).rows;
    const byKey = new Map();
    for (const u of allUsers) {
      byKey.set('c:' + u.employee_code.toLowerCase(), u);
      if (cccdOf(u.id_number)) byKey.set('i:' + cccdOf(u.id_number), u);
      if (u.old_employee_code) byKey.set('o:' + u.old_employee_code.toLowerCase(), u);
    }
    // Mã nhân viên = số CCCD; mã Fastwork cũ lưu vào "Mã NV cũ"
    for (const r of parsed.rows) {
      r.fw_code = r.employee_code || null;
      const cc = cccdOf(r.id_number);
      if (cc) r.id_number = cc;
      r.employee_code = cc || r.employee_code || null;
    }
    const findUser = (r) => (cccdOf(r.id_number) && (byKey.get('i:' + r.id_number) || byKey.get('c:' + r.id_number)))
      || (r.fw_code && (byKey.get('o:' + r.fw_code.toLowerCase()) || byKey.get('c:' + r.fw_code.toLowerCase()))) || null;
    // dòng không có CCCD nhưng đã có trong hệ thống: giữ nguyên mã hiện tại (không đè CCCD bằng mã Fastwork)
    for (const r of parsed.rows) { if (!cccdOf(r.id_number)) { const ex = findUser(r); if (ex) r.employee_code = ex.employee_code; } }
    const conflict = (r, ex) => { const o = byKey.get('c:' + r.employee_code.toLowerCase()); return o && o.id !== ex?.id ? o : null; };
    const editSc = can(req.user, 'hrm_profile', 'edit');
    const createSc = can(req.user, 'hrm_profile', 'create');
    // ---- Công ty / phòng ban: theo cột "Công ty" của từng dòng, chưa có thì tạo mới ----
    const { supplierShortName } = require('../../lib/supplierCode');
    const ckey = (n) => FW.norm(supplierShortName(n) || n);
    const comps = (await query('SELECT id, code, name FROM companies')).rows.map((x) => ({ ...x, key: ckey(x.name), nn: FW.norm(x.name), codeN: FW.norm(x.code) }));
    const findCompany = (name) => {
      if (!name) return null;
      const k = ckey(name); const nn = FW.norm(name);
      return comps.find((x) => x.key === k || x.nn === nn || x.codeN === nn) || null;
    };
    const guessCompany = (r) => { // không có cột công ty: dò trong Chi nhánh / Cây đơn vị
      const txt = FW.norm([r.branch, r.unit_tree].filter(Boolean).join(' '));
      if (!txt) return null;
      return comps.filter((x) => x.key.length >= 4 && txt.includes(x.key)).sort((a, b) => b.key.length - a.key.length)[0] || null;
    };
    let tmpId = -1;
    const mapKey = (r) => FW.norm(r.source_department || '');
    async function resolveOrg(r, ex, c) {
      const mv = !r.company_name ? b.org_map[mapKey(r)] : undefined;
      if (typeof mv === 'string' && mv.startsWith('new:')) r.company_name = mv.slice(4).trim();
      let comp = findCompany(r.company_name);
      if (!comp && typeof mv === 'number') comp = comps.find((x) => x.id === mv) || null;
      if (!comp && r.company_name) {
        if (c) {
          const base = (supplierShortName(r.company_name) || r.company_name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D')
            .split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'CTY';
          let code = base; let n = 1;
          while (comps.some((x) => x.code === code) || (await c.query('SELECT 1 FROM companies WHERE code=$1', [code])).rows[0]) code = `${base}${++n}`;
          const { rows } = await c.query('INSERT INTO companies(code, name) VALUES ($1,$2) RETURNING id, code, name', [code, r.company_name.trim()]);
          comp = { ...rows[0], key: ckey(rows[0].name), nn: FW.norm(rows[0].name), codeN: FW.norm(code), created: true };
        } else comp = { id: tmpId--, name: r.company_name.trim(), key: ckey(r.company_name), nn: FW.norm(r.company_name), codeN: '', created: true };
        comps.push(comp);
      }
      if (!comp) comp = guessCompany(r);
      const companyId = comp?.id ?? (r.source_department ? null : ex?.company_id) ?? null;
      let d = null;
      if (r.source_department) {
        const n = FW.norm(r.source_department);
        const list = depts.filter((x) => FW.norm(x.name) === n);
        const cid = companyId ?? ex?.company_id ?? b.default_company_id;
        d = list.find((x) => x.company_id === cid) || (companyId ? null : list[0]) || null;
        if (!d && b.create_departments) {
          if (!cid) return { error: `chưa xác định được công ty cho phòng ban "${r.source_department}" — chọn công ty ở bảng "Phòng ban → Công ty"` };
          if (c && cid > 0) {
            const base = FW.norm(r.source_department).split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 12) || 'PB';
            let code = base; let k = 1;
            while ((await c.query('SELECT 1 FROM departments WHERE company_id=$1 AND code=$2', [cid, code])).rows[0]) code = `${base}${++k}`;
            const { rows } = await c.query('INSERT INTO departments(company_id, code, name) VALUES ($1,$2,$3) RETURNING id, name, company_id', [cid, code, r.source_department.trim()]);
            d = { ...rows[0], created: true };
          } else d = { id: tmpId--, name: r.source_department.trim(), company_id: cid, created: true };
          depts.push(d);
        }
      }
      const company_id = d?.company_id ?? companyId ?? ex?.company_id ?? b.default_company_id ?? null;
      return { comp: comps.find((x) => x.id === company_id) || comp, company_id, department_id: d?.id ?? (company_id === ex?.company_id ? ex?.department_id : null) ?? null, d };
    }
    for (const r of parsed.rows) r._fromColumn = !!r.company_name;
    const report = { total: parsed.rows.length, merged: parsed.mergedCount, create: 0, update: 0, skip: 0, new_departments: [], new_companies: [], errors: [], sample: [], by_company: {}, dept_groups: {} };
    const seen = new Set();
    for (const [i, r] of parsed.rows.entries()) {
      const line = i + 2;
      if (!r.employee_code) { report.errors.push(`Dòng ${line}: thiếu số CCCD và mã nhân viên (${r.full_name || ''})`); report.skip++; continue; }
      if (!cccdOf(r.id_number)) report.no_cccd = (report.no_cccd || 0) + 1;
      if (!r.full_name) { report.errors.push(`Dòng ${line}: thiếu tên nhân viên (${r.employee_code})`); report.skip++; continue; }
      const key = r.employee_code.toLowerCase();
      if (seen.has(key)) { report.errors.push(`Dòng ${line}: trùng CCCD / mã ${r.employee_code} trong file (${r.full_name})`); report.skip++; continue; }
      seen.add(key);
      const ex = findUser(r);
      if (conflict(r, ex)) { report.errors.push(`Dòng ${line}: mã ${r.employee_code} đã thuộc nhân sự khác trong hệ thống (${r.full_name})`); report.skip++; continue; }
      const o = await resolveOrg(r, ex, null);
      if (!r._fromColumn) {
        const gk = mapKey(r);
        const g = report.dept_groups[gk] || (report.dept_groups[gk] = { key: gk, department: r.source_department || '(Không có phòng ban)', count: 0, company_id: o.comp?.id > 0 ? o.comp.id : null, company_name: o.comp?.name || null, mapped: b.org_map[gk] !== undefined });
        g.count++;
      }
      if (o.error) { report.errors.push(`Dòng ${line}: ${o.error}`); report.skip++; continue; }
      if (o.comp?.created && !report.new_companies.includes(o.comp.name)) report.new_companies.push(o.comp.name);
      if (o.d?.created && !report.new_departments.includes(`${o.d.name} (${comps.find((x) => x.id === o.d.company_id)?.name || ''})`)) report.new_departments.push(`${o.d.name} (${comps.find((x) => x.id === o.d.company_id)?.name || ''})`);
      const cname = o.comp?.name || '(Chưa xác định công ty)';
      report.by_company[cname] = (report.by_company[cname] || 0) + 1;
      const target = { id: ex?.id ?? -1, company_id: o.company_id, department_id: o.department_id };
      if (!inScope(req.user, ex ? editSc : createSc, target)) { report.errors.push(`Dòng ${line}: ${r.employee_code} ngoài phạm vi được phép`); report.skip++; continue; }
      if (ex) report.update++; else report.create++;
      if (report.sample.length < 10) report.sample.push({ employee_code: r.employee_code, fw_code: r.fw_code, full_name: r.full_name, company: o.comp?.name, department: r.source_department, position: r.position, action: ex ? 'Cập nhật' : 'Thêm mới' });
    }
    report.dept_groups = Object.values(report.dept_groups).sort((a, z) => (a.company_id ? 1 : 0) - (z.company_id ? 1 : 0) || z.count - a.count);
    report.matched_columns = parsed.matched;
    report.unknown_columns = parsed.unknown;
    if (b.mode === 'preview') return res.json(report);

    // ---- ghi dữ liệu ----
    const pwHash = b.create_accounts ? await bcrypt.hash(b.default_password, 10) : null;
    const profKeys = FW.FIELDS.filter((f) => f[3] === 'p').map((f) => f[0]).concat(['source_department']);
    const done = { created: 0, updated: 0, departments: 0, companies: 0 };
    // bỏ các công ty / phòng ban tạm của bước xem trước
    for (let i = comps.length - 1; i >= 0; i--) if (comps[i].id < 0) comps.splice(i, 1);
    for (let i = depts.length - 1; i >= 0; i--) if (depts[i].id < 0) depts.splice(i, 1);
    // độ dài tối đa từng cột để cắt bớt dữ liệu quá dài (tránh lỗi cả lô)
    const lim = {};
    for (const x of (await query(`SELECT table_name, column_name, character_maximum_length AS n FROM information_schema.columns
        WHERE table_name IN ('users','employee_profiles') AND character_maximum_length IS NOT NULL`)).rows) lim[`${x.table_name}.${x.column_name}`] = x.n;
    const clipRow = (r) => {
      for (const [k, v] of Object.entries(r)) {
        if (typeof v !== 'string') continue;
        const n = lim[`employee_profiles.${k}`] || lim[`users.${k}`];
        if (n && v.length > n) r[k] = v.slice(0, n);
      }
    };
    done.errors = [];
    await tx(async (c) => {
      const seen2 = new Set();
      for (const r of parsed.rows) {
        if (!r.employee_code || !r.full_name) continue;
        const key = r.employee_code.toLowerCase();
        if (seen2.has(key)) continue;
        seen2.add(key);
        const ex = findUser(r);
        if (conflict(r, ex)) continue;
        clipRow(r);
        const nC = comps.length; const nD = depts.length;
        await c.query('SAVEPOINT nv');
        try {
        const o = await resolveOrg(r, ex, c);
        if (o.error) { await c.query('RELEASE SAVEPOINT nv'); continue; }
        const target = { id: ex?.id ?? -1, company_id: o.company_id, department_id: o.department_id };
        if (!inScope(req.user, ex ? editSc : createSc, target)) continue;
        const st = FW.kindToStatus(r.profile_kind) || {};
        let uid;
        const keep = (v, col) => (b.overwrite_empty || v != null ? v : col); // không ghi đè ô trống
        if (ex) {
          uid = ex.id;
          await c.query(
            `UPDATE users SET employee_code=$9, full_name=$1, email=COALESCE($2, CASE WHEN $7 THEN NULL ELSE email END), phone=COALESCE($3, CASE WHEN $7 THEN NULL ELSE phone END),
                    position=COALESCE($4, CASE WHEN $7 THEN NULL ELSE position END), company_id=COALESCE($5, company_id), department_id=CASE WHEN $5::int IS NOT NULL AND $5::int <> COALESCE(company_id, 0) THEN $6::int ELSE COALESCE($6::int, department_id) END WHERE id=$8`,
            [r.full_name, r.email || null, r.phone || null, r.position || null, target.company_id, target.department_id, b.overwrite_empty, uid, r.employee_code]);
        } else {
          let username = b.create_accounts ? (r.fw_code || r.employee_code).toLowerCase().replace(/[^a-z0-9._-]/g, '') : `nv_${r.employee_code.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36)}`;
          if ((await c.query('SELECT 1 FROM users WHERE lower(username)=$1', [username])).rows[0]) username += '_' + Date.now().toString(36).slice(-4);
          const { rows } = await c.query(
            `INSERT INTO users(employee_code, username, password_hash, full_name, email, phone, position, role, company_id, department_id, is_active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'employee',$8,$9,$10) RETURNING id`,
            [r.employee_code, username, pwHash || await bcrypt.hash(require('crypto').randomBytes(24).toString('hex'), 4), r.full_name, r.email || null, r.phone || null,
             r.position || null, target.company_id || null, target.department_id || null, !!b.create_accounts && st.work_status !== 'resigned']);
          uid = rows[0].id;
        }
        // hồ sơ
        const cur = (await c.query('SELECT * FROM employee_profiles WHERE user_id=$1', [uid])).rows[0] || {};
        const vals = {};
        for (const k of profKeys) vals[k] = keep(r[k] ?? null, cur[k] ?? null);
        vals.profile_kind = keep(r.profile_kind ?? null, cur.profile_kind ?? null);
        vals.work_status = st.work_status || cur.work_status || 'working';
        vals.employment_type = st.employment_type || cur.employment_type || 'fulltime';
        vals.synced_from = 'fastwork';
        if (!cfg.hidden.includes('old_employee_code') && r.fw_code && r.fw_code !== r.employee_code) vals.old_employee_code = r.fw_code;
        else if (ex && ex.employee_code !== r.employee_code && !cur.old_employee_code) vals.old_employee_code = ex.employee_code;
        if (r.id_number) vals.id_number = r.id_number;
        vals.custom = { ...(cur.custom || {}), ...r.custom };
        const cols = Object.keys(vals);
        await c.query(
          `INSERT INTO employee_profiles(user_id, ${cols.join(',')}, synced_at, updated_at) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(',')}, NOW(), NOW())
           ON CONFLICT (user_id) DO UPDATE SET ${cols.map((k) => `${k}=EXCLUDED.${k}`).join(',')}, synced_at = NOW(), updated_at = NOW()`,
          [uid, ...cols.map((k) => vals[k])]);
        if (vals.work_status === 'resigned') await c.query('UPDATE users SET is_active = FALSE WHERE id = $1 AND role <> \'admin\'', [uid]);
        await c.query('RELEASE SAVEPOINT nv');
        if (ex) done.updated++; else done.created++;
        done.companies += comps.length - nC; done.departments += depts.length - nD;
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT nv');
          comps.splice(nC); depts.splice(nD);
          done.errors.push(`${r.full_name} (${r.employee_code}): ${e.message}`);
          console.error('[import nhân sự]', r.employee_code, e.message);
        }
      }
    });
    res.json({ ...report, done });
  }));
};
