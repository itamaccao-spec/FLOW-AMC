/** Chấm công: bảng công, nhập/xuất Excel */
const {
  CODES, ExcelJS, ah, can, dateOpt, getSettings, httpError, monthDays, need, query, str, timesheet,
  today, upsertCells, validate, z,
} = require('./_shared');

const cellSchema = z.object({
  user_id: z.coerce.number().int(), work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  code: z.enum(Object.keys(CODES)).nullable(), check_in: str(8), check_out: str(8), note: str(500),
});

/** @param {import('express').Router} router */
module.exports = (router) => {
  router.get('/attendance', need('attendance', 'view'), ah(async (req, res) => {
    const data = await timesheet(req, can(req.user, 'attendance', 'view'));
    res.json({ ...data, can_edit: !!can(req.user, 'attendance', 'edit') });
  }));
  router.put('/attendance', ah(async (req, res) => {
    const { cells } = validate(z.object({ cells: z.array(cellSchema).min(1).max(5000) }), req.body);
    res.json(await upsertCells(req.user, cells, 'manual'));
  }));
  /** Đánh dấu cả tháng "Đi làm" cho các ngày làm việc còn trống (tiện nhập nhanh) */
  router.post('/attendance/fill', ah(async (req, res) => {
    const b = validate(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), user_ids: z.array(z.coerce.number().int()).min(1), until: dateOpt }), req.body);
    const s = await getSettings();
    const sat = Number(s.work_saturday ?? 0.5);
    const days = monthDays(b.month).filter((d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w !== 0 && (w !== 6 || sat) && d <= (b.until || today()); });
    const exist = new Set((await query('SELECT user_id || \':\' || work_date AS k FROM attendance WHERE user_id = ANY($1) AND work_date BETWEEN $2 AND $3', [b.user_ids, `${b.month}-01`, `${b.month}-31`])).rows.map((r) => r.k));
    const cells = [];
    b.user_ids.forEach((u) => days.forEach((d) => { if (!exist.has(`${u}:${d}`)) cells.push({ user_id: u, work_date: d, code: 'x' }); }));
    res.json(cells.length ? await upsertCells(req.user, cells, 'manual') : { saved: 0, skipped: 0 });
  }));
  /** Import Excel: cột Mã NV | Ngày | Giờ vào | Giờ ra | Ký hiệu (tùy chọn) | Ghi chú – hoặc bảng công tháng (Mã NV | 1 | 2 | ... | 31) */
  router.post('/attendance/import', ah(async (req, res) => {
    const b = validate(z.object({ content: z.string().min(10), month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.body);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(b.content, 'base64'));
    const ws = wb.worksheets[0];
    const txt = (v) => { if (v == null) return ''; if (v instanceof Date) return v.toISOString(); if (typeof v === 'object') return v.text || v.result || (v.richText ? v.richText.map((r) => r.text).join('') : ''); return String(v); };
    const users = (await query('SELECT id, employee_code FROM users')).rows;
    const byCode = new Map(users.map((u) => [u.employee_code.trim().toLowerCase(), u.id]));
    const toDate = (v) => {
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      const s = txt(v).trim();
      let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[0];
      if (/^\d{5}$/.test(s)) return new Date(Math.round((Number(s) - 25569) * 86400000)).toISOString().slice(0, 10);
      return null;
    };
    const toTime = (v) => {
      if (v instanceof Date) return v.toISOString().slice(11, 16);
      if (typeof v === 'number' && v < 1) { const mins = Math.round(v * 1440); return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; }
      const m = /(\d{1,2})[:h](\d{2})/.exec(txt(v)); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
    };
    const SYM = { x: 'x', '+': 'x', p: 'leave', pl: 'leave', ro: 'unpaid', kl: 'unpaid', o: 'leave', v: 'absent', k: 'absent', ct: 'business', l: 'holiday', h: 'half', '1/2': 'half', 'x/2': 'half', m: 'late', tx: 'remote', wfh: 'remote' };
    // tìm dòng tiêu đề
    let headRow = 1; let head = [];
    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const vals = ws.getRow(r).values.map((v) => txt(v).trim().toLowerCase());
      if (vals.some((v) => /m[ãa]\s*(nv|nh[âa]n\s*vi[êe]n)|employee|m[ãa]\s*s[ốo]/.test(v))) { headRow = r; head = vals; break; }
    }
    if (!head.length) throw httpError(400, 'Không tìm thấy dòng tiêu đề có cột "Mã NV"');
    const col = (re) => head.findIndex((v) => re.test(v));
    const cCode = col(/m[ãa]\s*(nv|nh[âa]n\s*vi[êe]n)|employee|m[ãa]\s*s[ốo]/);
    const cDate = col(/^ng[àa]y$|ng[àa]y\s*(c[ôo]ng|ch[ấa]m)|date/);
    const cells = []; const errors = [];
    if (cDate > 0) {
      const cIn = col(/v[àa]o|check\s*in|gi[ờo]\s*đ[ếe]n/); const cOut = col(/ra|check\s*out|gi[ờo]\s*v[ềe]/);
      const cSym = col(/k[ýy]\s*hi[ệe]u|lo[ạa]i|code/); const cNote = col(/ghi\s*ch[úu]|note/);
      ws.eachRow((row, n) => {
        if (n <= headRow) return;
        const code = txt(row.getCell(cCode).value).trim().toLowerCase();
        if (!code) return;
        const uid = byCode.get(code); const d = toDate(row.getCell(cDate).value);
        if (!uid || !d) { errors.push(`Dòng ${n}: ${!uid ? `không có mã NV "${code}"` : 'ngày không hợp lệ'}`); return; }
        const sym = cSym > 0 ? SYM[txt(row.getCell(cSym).value).trim().toLowerCase()] : null;
        const ci = cIn > 0 ? toTime(row.getCell(cIn).value) : null;
        cells.push({ user_id: uid, work_date: d, code: sym || (ci ? 'x' : 'absent'), check_in: ci, check_out: cOut > 0 ? toTime(row.getCell(cOut).value) : null, note: cNote > 0 ? txt(row.getCell(cNote).value).slice(0, 500) || null : null });
      });
    } else {
      // bảng công tháng: các cột 1..31
      const month = b.month || today().slice(0, 7);
      const dayCols = head.map((v, i) => (/^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 31 ? [i, Number(v)] : null)).filter(Boolean);
      if (!dayCols.length) throw httpError(400, 'File cần cột "Ngày" (mỗi dòng 1 ngày) hoặc các cột 1…31 (bảng công tháng)');
      const last = monthDays(month).length;
      ws.eachRow((row, n) => {
        if (n <= headRow) return;
        const code = txt(row.getCell(cCode).value).trim().toLowerCase();
        if (!code) return;
        const uid = byCode.get(code);
        if (!uid) { errors.push(`Dòng ${n}: không có mã NV "${code}"`); return; }
        dayCols.forEach(([i, d]) => {
          if (d > last) return;
          const sym = txt(row.getCell(i).value).trim().toLowerCase();
          if (!sym) return;
          const c = SYM[sym] || (sym === '1' ? 'x' : sym === '0.5' || sym === '0,5' ? 'half' : null);
          if (!c) { errors.push(`Dòng ${n}, ngày ${d}: ký hiệu "${sym}" không rõ`); return; }
          cells.push({ user_id: uid, work_date: `${month}-${String(d).padStart(2, '0')}`, code: c });
        });
      });
    }
    if (!cells.length) throw httpError(400, errors[0] || 'Không có dữ liệu chấm công trong file');
    const r = await upsertCells(req.user, cells, 'excel');
    res.json({ ...r, errors: errors.slice(0, 50), total_rows: cells.length });
  }));
  router.get('/attendance/export', need('attendance', 'export'), ah(async (req, res) => {
    const t = await timesheet(req, can(req.user, 'attendance', 'export'));
    const SHORT = { x: 'X', late: 'M', half: '½', leave: 'P', unpaid: 'KL', absent: 'V', business: 'CT', remote: 'TX', holiday: 'L', off: '' };
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Bảng công ${t.month}`);
    const head = ['STT', 'Mã NV', 'Họ tên', 'Phòng ban', ...t.days.map((d) => Number(d.slice(8))), 'Ngày công', 'Phép', 'Không lương', 'Vắng', 'Đi muộn (lần)', 'Phút muộn'];
    ws.addRow([`BẢNG CHẤM CÔNG THÁNG ${t.month.slice(5)}/${t.month.slice(0, 4)}`]).font = { bold: true, size: 14 };
    ws.addRow([`Công chuẩn: ${t.standard} · Ký hiệu: X đi làm, M muộn, ½ nửa ngày, P phép, KL không lương, V vắng, CT công tác, TX từ xa, L lễ`]);
    const hr = ws.addRow(head);
    hr.eachCell((c) => { c.font = { bold: true }; c.alignment = { horizontal: 'center' }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE8F5' } }; });
    t.rows.forEach((r, i) => ws.addRow([i + 1, r.employee_code, r.full_name, r.department_name, ...t.days.map((d) => SHORT[r.cells[d]?.code] || ''), r.total_work, r.paid_leave, r.unpaid, r.absent, r.late, r.late_minutes]));
    ws.getColumn(3).width = 24; ws.getColumn(4).width = 18;
    t.days.forEach((d, i) => { ws.getColumn(5 + i).width = 4; if (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) ws.getColumn(5 + i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }; });
    ws.views = [{ state: 'frozen', ySplit: 3, xSplit: 3 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="bang-cong-${t.month}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  }));
};
