/** Nhập hoá đơn điện tử (XML/ZIP) và thông báo hoá đơn mới */
const {
  ah, alertNew, canEdit, dueDays, extractXmlFiles, importInvoice, logPayable, parseInvoiceText,
  parseInvoiceXml, pdfText, query, saveInvoiceFiles, tx, validate, who, z,
} = require('./_shared');

/** @param {import('express').Router} router */
module.exports = (router) => {
  /** Nhập nhiều file XML / ZIP hóa đơn điện tử (nội dung base64) */
  router.post('/import-xml', canEdit, ah(async (req, res) => {
    const { files } = validate(z.object({
      files: z.array(z.object({ name: z.string().max(300), content: z.string() })).min(1).max(500),
    }), req.body);
    const defaultDueDays = await dueDays();
    const out = { created: [], duplicate: [], skipped: [], errors: [], review: [], new_companies: [], new_suppliers: [], total_amount: 0 };
    for (const f of files) {
      if (/\.(png|jpe?g|webp)$/i.test(f.name)) { out.review.push({ file: f.name, message: `${f.name}: ảnh hóa đơn – cần đọc bằng AI rồi kiểm tra` }); continue; }
      if (/\.pdf$/i.test(f.name)) {
        try {
          const text = await pdfText(Buffer.from(f.content, 'base64'));
          if (text.replace(/\s/g, '').length < 30) { out.review.push({ file: f.name, message: `${f.name}: PDF dạng ảnh scan – cần đọc bằng AI rồi kiểm tra` }); continue; }
          const inv = parseInvoiceText(text);
          if (!inv.seller.tax_code || !inv.total) { out.review.push({ file: f.name, message: `${f.name}: không có XML, không tự nhận ra đủ MST người bán / tổng tiền – cần đọc bằng AI rồi kiểm tra` }); continue; }
          const r = await tx((c) => importInvoice(c, inv, { userId: req.user.id, source: 'pdf', sourceRef: f.name, defaultDueDays }));
          out[r.status].push({ ...r, file: f.name });
          if (r.status === 'created') {
            out.total_amount += inv.total;
            await query('INSERT INTO payable_attachments(payable_id, file_name, mime, size, data, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
              [r.payable_id, f.name.slice(0, 255), 'application/pdf', Buffer.from(f.content, 'base64').length, Buffer.from(f.content, 'base64'), req.user.id]);
          }
          if (r.created_company) out.new_companies.push(r.created_company);
          if (r.created_supplier) out.new_suppliers.push(r.created_supplier);
        } catch (e) { out.errors.push({ message: `${f.name}: ${e.message}` }); }
        continue;
      }
      const xmls = extractXmlFiles(f.name, Buffer.from(f.content, 'base64'));
      if (!xmls.length) { out.errors.push({ message: `${f.name}: chỉ hỗ trợ file .xml, .zip hoặc .pdf` }); continue; }
      for (const x of xmls) {
        let inv;
        try { inv = parseInvoiceXml(x.content); } catch (e) { out.errors.push({ message: `${x.name}: ${e.message}` }); continue; }
        try {
          const r = await tx((c) => importInvoice(c, inv, { userId: req.user.id, source: 'xml', sourceRef: x.name, defaultDueDays }));
          out[r.status].push({ ...r, file: x.name });
          if (r.status === 'created') out.total_amount += inv.total;
          if (r.payable_id && ['created', 'duplicate'].includes(r.status)) await saveInvoiceFiles(r.payable_id, { xml: x }, req.user.id).catch(() => {});
          if (r.created_company) out.new_companies.push(r.created_company);
          if (r.created_supplier) out.new_suppliers.push(r.created_supplier);
        } catch (e) {
          out.errors.push({ message: `${x.name}: ${e.message}` });
        }
      }
    }
    out.new_companies = [...new Set(out.new_companies)];
    out.new_suppliers = [...new Set(out.new_suppliers)];
    await logPayable(null, { kind: 'import', title: `${who(req)} nhập ${files.length} file hóa đơn: ${out.created.length} mới, ${out.duplicate.length} trùng, ${out.skipped.length + out.errors.length} bỏ qua${out.new_suppliers.length ? `, ${out.new_suppliers.length} NCC mới` : ''}`,
      amount: out.total_amount, source: 'xml', user_id: req.user.id, detail: { created: out.created.map((x) => x.message), new_suppliers: out.new_suppliers, skipped: [...out.skipped, ...out.errors].map((x) => x.message) } });
    await alertNew(req, out, 'Nhập hóa đơn');
    res.json(out);
  }));
};
