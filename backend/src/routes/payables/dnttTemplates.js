/** Kho mẫu Giấy đề nghị thanh toán (dùng chung, chỉ admin/người tạo được sửa xoá) */
const {
  FIELD_LABEL, ah, canEdit, detectTemplate, httpError, query, validate, z,
} = require('./_shared');

/* ======================= MẪU ĐNTT RIÊNG ======================= */
const TPL_COLS = 't.id, t.name, t.company_id, t.file_name, t.sheet_name, t.fields, t.is_default, t.created_at, t.created_by, c.name AS company_name';
const tplSummary = (t) => ({
  id: t.id, name: t.name, company_id: t.company_id, company_name: t.company_name, file_name: t.file_name,
  sheet_name: t.sheet_name, is_default: t.is_default, created_at: t.created_at, created_by: t.created_by,
  detected: (t.fields || []).filter((f) => FIELD_LABEL[f.field] && !f.extra).map((f) => ({ field: f.field, label: FIELD_LABEL[f.field], cell: f.cell })),
});
/** Kho mẫu ĐNTT dùng chung: ai có quyền cũng thêm được; chỉ admin hoặc chính người thêm mẫu mới sửa / xóa */
async function canManageTpl(req, id) {
  const t = (await query('SELECT created_by FROM dntt_templates WHERE id = $1', [id])).rows[0];
  if (!t) throw httpError(404, 'Không tìm thấy mẫu');
  if (req.user.role !== 'admin' && t.created_by !== req.user.id) throw httpError(403, 'Mẫu dùng chung này do người khác thêm – chỉ quản trị hoặc người thêm mẫu được sửa / xóa');
}

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/dntt-templates', ah(async (req, res) => {
    const { rows } = await query(`SELECT ${TPL_COLS} FROM dntt_templates t LEFT JOIN companies c ON c.id = t.company_id ORDER BY c.name NULLS FIRST, t.name`);
    res.json(rows.map(tplSummary));
  }));
  router.post('/dntt-templates', canEdit, ah(async (req, res) => {
    const b = validate(z.object({
      name: z.string().trim().min(1).max(255),
      company_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
      file_name: z.string().max(255).optional().nullable(),
      file: z.string().min(10),
      sheet: z.string().max(100).optional().nullable(),
      is_default: z.boolean().optional().default(false),
    }), req.body);
    if (b.file_name && !/\.xlsx$/i.test(b.file_name)) throw httpError(400, 'Chỉ hỗ trợ file Excel .xlsx (file .xls/.doc hãy mở bằng Excel rồi Lưu thành .xlsx)');
    const buf = Buffer.from(b.file, 'base64');
    let d;
    try { d = await detectTemplate(buf, b.sheet || undefined); } catch (e) { throw httpError(400, `Không đọc được file mẫu: ${e.message}`); }
    if (b.is_default) await query('UPDATE dntt_templates SET is_default = FALSE');
    const { rows } = await query(
      `INSERT INTO dntt_templates(name, company_id, file_name, file, sheet_name, fields, is_default, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [b.name, b.company_id, b.file_name || null, buf, d.sheet, JSON.stringify(d.fields), b.is_default, req.user.id]
    );
    res.status(201).json({ id: rows[0].id, sheet: d.sheet, sheets: d.sheets, summary: d.summary, missing: d.missing });
  }));
  /** Tải nhiều mẫu cùng lúc: nhận diện từng file + đoán công ty áp dụng */
  router.post('/dntt-templates/batch-detect', canEdit, ah(async (req, res) => {
    const { files } = validate(z.object({ files: z.array(z.object({ name: z.string().max(255), content: z.string() })).min(1).max(50) }), req.body);
    const { workbookText, guessCompany } = require('../../lib/guessCompany');
    const companies = (await query('SELECT id, code, name, tax_code FROM companies')).rows;
    const existing = (await query('SELECT id, name, file_name, company_id FROM dntt_templates')).rows;
    const out = [];
    for (const f of files) {
      const item = { file_name: f.name, name: f.name.replace(/\.xlsx?$/i, '') };
      if (!/\.xlsx$/i.test(f.name)) { out.push({ ...item, error: /\.xls$/i.test(f.name) ? 'File .xls đời cũ – mở bằng Excel rồi Lưu thành .xlsx (để giữ nguyên định dạng mẫu)' : 'Không phải file Excel .xlsx' }); continue; }
      try {
        const buf = Buffer.from(f.content, 'base64');
        const d = await detectTemplate(buf);
        const g = guessCompany(await workbookText(buf), f.name, companies);
        const dup = existing.find((t) => t.file_name === f.name && (!g || t.company_id === g.company_id));
        out.push({ ...item, sheet: d.sheet, sheets: d.sheets, found: d.summary.length, missing: d.missing,
          company_id: g?.company_id || null, company_name: g?.company_name || null, company_reason: g?.reason || null, duplicate_of: dup?.id || null });
      } catch (e) { out.push({ ...item, error: `Không đọc được: ${e.message}` }); }
    }
    res.json(out);
  }));
  router.post('/dntt-templates/detect', canEdit, ah(async (req, res) => {
    const b = validate(z.object({ file: z.string().min(10), file_name: z.string().max(255).optional(), sheet: z.string().max(100).optional().nullable() }), req.body);
    if (b.file_name && !/\.xlsx$/i.test(b.file_name)) throw httpError(400, 'Chỉ hỗ trợ file Excel .xlsx – file .xls hãy mở bằng Excel rồi Lưu thành .xlsx');
    try {
      const d = await detectTemplate(Buffer.from(b.file, 'base64'), b.sheet || undefined);
      res.json({ sheet: d.sheet, sheets: d.sheets, summary: d.summary, missing: d.missing });
    } catch (e) { throw httpError(400, `Không đọc được file mẫu: ${e.message}`); }
  }));
  router.get('/dntt-templates/:tid(\\d+)', ah(async (req, res) => {
    const { rows } = await query(`SELECT ${TPL_COLS}, t.file FROM dntt_templates t LEFT JOIN companies c ON c.id = t.company_id WHERE t.id=$1`, [req.params.tid]);
    if (!rows[0]) throw httpError(404, 'Không tìm thấy mẫu');
    const d = await detectTemplate(rows[0].file, rows[0].sheet_name).catch(() => null);
    res.json({ ...tplSummary(rows[0]), sheets: d?.sheets || [rows[0].sheet_name], summary: d?.summary || [], missing: d?.missing || [] });
  }));
  router.put('/dntt-templates/:tid(\\d+)', canEdit, ah(async (req, res) => {
    await canManageTpl(req, req.params.tid);
    const b = validate(z.object({
      name: z.string().trim().min(1).max(255),
      company_id: z.coerce.number().int().optional().nullable().or(z.literal('')).transform((v) => v || null),
      sheet: z.string().max(100).optional().nullable(),
      is_default: z.boolean().optional().default(false),
    }), req.body);
    const t = (await query('SELECT file, sheet_name FROM dntt_templates WHERE id=$1', [req.params.tid])).rows[0];
    if (!t) throw httpError(404, 'Không tìm thấy mẫu');
    let sheet = t.sheet_name;
    let fieldsJson = null;
    if (b.sheet && b.sheet !== t.sheet_name) {
      const d = await detectTemplate(t.file, b.sheet);
      sheet = d.sheet;
      fieldsJson = JSON.stringify(d.fields);
    }
    if (b.is_default) await query('UPDATE dntt_templates SET is_default = FALSE');
    await query(
      `UPDATE dntt_templates SET name=$1, company_id=$2, sheet_name=$3, fields=COALESCE($4::jsonb, fields), is_default=$5 WHERE id=$6`,
      [b.name, b.company_id, sheet, fieldsJson, b.is_default, req.params.tid]
    );
    res.json({ ok: true });
  }));
  router.get('/dntt-templates/:tid(\\d+)/file', ah(async (req, res) => {
    const t = (await query('SELECT file FROM dntt_templates WHERE id=$1', [req.params.tid])).rows[0];
    if (!t) throw httpError(404, 'Không tìm thấy mẫu');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="mau-dntt-${req.params.tid}.xlsx"`);
    res.end(t.file);
  }));
  router.delete('/dntt-templates/:tid(\\d+)', canEdit, ah(async (req, res) => {
    await canManageTpl(req, req.params.tid);
    await query('DELETE FROM dntt_templates WHERE id=$1', [req.params.tid]);
    res.json({ ok: true });
  }));
};
