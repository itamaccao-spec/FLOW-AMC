/** Scan hồ sơ nhân viên: OCR -> tự điền trường, tự nhận công ty */
const {
  ah, bcrypt, can, cccdOf, httpError, inScope, intOpt, need, profileSchema, query, resolveCode,
  saveProfile, str, tx, validate, z,
} = require('./_shared');

/* ---------- Scan hồ sơ nhân viên: OCR -> tự điền trường, tự nhận công ty ---------- */
const PROFILE_FROM_SCAN = ['gender', 'birth_date', 'birth_place', 'id_number', 'id_issue_date', 'id_issue_place', 'id_expiry_date', 'hometown', 'permanent_address',
  'current_address', 'ethnicity', 'religion', 'nationality', 'marital_status', 'personal_email', 'education_level', 'major', 'school', 'political_theory',
  'personal_tax_code', 'social_insurance_no', 'bank_account', 'bank_name', 'hire_date'];
async function scanText(files) {
  const { ocrImage, pdfText } = require('../../lib/textExtract');
  const { docxText } = require('../../lib/pdfInvoice');
  const parts = [];
  for (const f of files) {
    const buf = Buffer.from(f.data, 'base64');
    const n = (f.name || '').toLowerCase();
    if (n.endsWith('.pdf') || f.mime === 'application/pdf') {
      const t = await pdfText(buf).catch(() => '');
      if (t.replace(/\s/g, '').length < 30) throw Object.assign(httpError(422, 'PDF dạng ảnh scan'), { need_images: true });
      parts.push(t);
    } else if (n.endsWith('.docx')) parts.push(docxText(buf));
    else if (n.endsWith('.txt')) parts.push(buf.toString('utf8'));
    else parts.push(await ocrImage(buf));
  }
  return parts.join('\n');
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.post('/employees/scan', need('hrm_profile', 'create'), ah(async (req, res) => {
    const b = validate(z.object({ files: z.array(z.object({ name: z.string().max(255), mime: z.string().max(120).optional().nullable(), data: z.string().min(1) })).min(1).max(30) }), req.body);
    let text;
    try { text = await scanText(b.files); } catch (e) { if (e.need_images) return res.status(422).json({ error: e.message, need_images: true }); throw e; }
    const f = require('../../lib/profileParse').parseProfileText(text);
    const companies = (await query('SELECT id, code, name, tax_code FROM companies WHERE is_active')).rows;
    const { guessCompany } = require('../../lib/guessCompany');
    const FWn = require('../../lib/fastwork').norm;
    let comp = guessCompany(text, b.files.map((x) => x.name).join(' '), companies);
    const out = { full_name: f.full_name || null, phone: f.phone || null, email: null, position: f.position || null, company_id: comp?.company_id || null,
      company_name: comp?.company_name || f.company_name || null, company_reason: comp?.reason || null, department_id: null, department_name: f.department_name || null,
      profile: Object.fromEntries(PROFILE_FROM_SCAN.filter((k) => f[k] != null).map((k) => [k, f[k]])), text_length: text.length, text_preview: text.slice(0, 1500) };
    if (!out.company_id && f.company_name) {
      const k = FWn(require('../../lib/supplierCode').supplierShortName(f.company_name) || f.company_name);
      const m = companies.find((c) => FWn(require('../../lib/supplierCode').supplierShortName(c.name) || c.name) === k);
      if (m) { out.company_id = m.id; out.company_name = m.name; out.company_reason = 'tên công ty trong hồ sơ'; }
    }
    // phòng ban: tên phòng ban của công ty đó xuất hiện trong hồ sơ
    if (out.company_id) {
      const ds = (await query('SELECT id, name FROM departments WHERE company_id=$1', [out.company_id])).rows;
      const T = ` ${FWn(text)} `;
      const want = out.department_name ? FWn(out.department_name) : null;
      const d = ds.find((x) => want && FWn(x.name) === want) || ds.filter((x) => FWn(x.name).length >= 6 && T.includes(` ${FWn(x.name)} `)).sort((a, z) => z.name.length - a.name.length)[0];
      if (d) { out.department_id = d.id; out.department_name = d.name; }
    }
    if (out.profile.id_number) {
      const dup = (await query('SELECT id, full_name FROM users WHERE employee_code=$1', [out.profile.id_number])).rows[0];
      if (dup) out.duplicate = dup;
    }
    res.json(out);
  }));
  /** Tạo hàng loạt nhân sự từ kết quả scan (đã được anh xem lại) */
  router.post('/employees/scan-create', need('hrm_profile', 'create'), ah(async (req, res) => {
    const b = validate(z.object({ items: z.array(z.object({
      full_name: z.string().trim().max(255).optional().nullable(), phone: str(30), email: str(255), position: str(120),
      company_id: intOpt, company_name: str(255), department_id: intOpt, department_name: str(255),
      profile: z.record(z.string(), z.any()).default({}),
    })).min(1).max(500) }), req.body);
    const FWn = require('../../lib/fastwork').norm;
    const { supplierShortName } = require('../../lib/supplierCode');
    const result = { created: [], errors: [], companies: 0, departments: 0 };
    for (const [i, it] of b.items.entries()) {
      let nc = 0; let nd = 0;
      try {
        if (!it.full_name) throw httpError(400, 'thiếu họ tên');
        const prof = validate(profileSchema, { ...it.profile });
        if (!cccdOf(prof.id_number)) throw httpError(400, 'thiếu / sai số CCCD');
        const id = await tx(async (c) => {
          let companyId = it.company_id;
          if (!companyId && it.company_name) {
            const k = FWn(supplierShortName(it.company_name) || it.company_name);
            const all = (await c.query('SELECT id, name FROM companies')).rows;
            companyId = all.find((x) => FWn(supplierShortName(x.name) || x.name) === k)?.id;
            if (!companyId) {
              const base = (supplierShortName(it.company_name) || it.company_name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D')
                .split(/\s+/).map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'CTY';
              let code = base; let n = 1;
              while ((await c.query('SELECT 1 FROM companies WHERE code=$1', [code])).rows[0]) code = `${base}${++n}`;
              companyId = (await c.query('INSERT INTO companies(code, name) VALUES ($1,$2) RETURNING id', [code, it.company_name])).rows[0].id;
              nc++;
            }
          }
          if (!companyId) throw httpError(400, 'chưa chọn công ty');
          let deptId = it.department_id;
          if (!deptId && it.department_name) {
            deptId = (await c.query('SELECT id, name FROM departments WHERE company_id=$1', [companyId])).rows.find((x) => FWn(x.name) === FWn(it.department_name))?.id;
            if (!deptId) {
              const base = FWn(it.department_name).split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 12) || 'PB';
              let code = base; let n = 1;
              while ((await c.query('SELECT 1 FROM departments WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]) code = `${base}${++n}`;
              deptId = (await c.query('INSERT INTO departments(company_id, code, name) VALUES ($1,$2,$3) RETURNING id', [companyId, code, it.department_name])).rows[0].id;
              nd++;
            }
          }
          if (!inScope(req.user, can(req.user, 'hrm_profile', 'create'), { id: -1, company_id: companyId, department_id: deptId })) throw httpError(403, 'ngoài phạm vi được phép');
          const code = await resolveCode(c, { profile: prof }, 0);
          const { rows } = await c.query(
            `INSERT INTO users(employee_code, username, password_hash, full_name, email, phone, position, role, company_id, department_id, is_active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'employee',$8,$9,FALSE) RETURNING id`,
            [code, `nv_${code}_${Date.now().toString(36)}`, await bcrypt.hash(require('crypto').randomBytes(24).toString('hex'), 4), it.full_name, it.email, it.phone, it.position, companyId, deptId || null]);
          await saveProfile(c, rows[0].id, prof);
          return rows[0].id;
        });
        result.created.push({ index: i, id, full_name: it.full_name });
        result.companies += nc; result.departments += nd;
      } catch (e) {
        result.errors.push({ index: i, full_name: it.full_name, error: e.message });
      }
    }
    res.json(result);
  }));
};
