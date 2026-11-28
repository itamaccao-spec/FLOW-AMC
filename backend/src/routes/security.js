/** Quản trị: kiểm tra bảo mật mã nguồn & cấu hình, sức khỏe phần mềm, nhật ký lỗi */
const router = require('express').Router();
const { query } = require('../db');
const { requireAuth, requireRole } = require('../lib/auth');
const { ah, httpError } = require('../lib/util');
const { runScan, SEV } = require('../lib/securityScan');
const { healthCheck } = require('../lib/healthCheck');

router.use(requireAuth);
router.use(requireRole('admin'));

let running = false;
router.post('/scan', ah(async (req, res) => {
  if (running) throw httpError(409, 'Đang có một lượt kiểm tra chạy, đợi một chút');
  running = true;
  try {
    const r = await runScan({ req, skipDeps: req.body?.skip_deps === true });
    const h = await healthCheck(req);
    r.findings = [...h, ...r.findings].sort((a, b) => ['critical', 'high', 'medium', 'low', 'info'].indexOf(a.sev) - ['critical', 'high', 'medium', 'low', 'info'].indexOf(b.sev));
    const W = { critical: 25, high: 10, medium: 4, low: 1, info: 0 };
    r.score = Math.max(0, 100 - r.findings.reduce((s, f) => s + W[f.sev], 0));
    r.grade = r.score >= 90 ? 'A' : r.score >= 75 ? 'B' : r.score >= 60 ? 'C' : r.score >= 40 ? 'D' : 'E';
    r.counts = Object.fromEntries(Object.keys(W).map((s) => [s, r.findings.filter((f) => f.sev === s).length]));
    const { rows } = await query('INSERT INTO security_scans(created_by, score, grade, counts, result) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at',
      [req.user.id, r.score, r.grade, r.counts, r]);
    res.json({ id: rows[0].id, created_at: rows[0].created_at, ...r });
  } finally { running = false; }
}));
router.get('/scans', ah(async (req, res) => {
  const { rows } = await query(`SELECT s.id, s.created_at, s.score, s.grade, s.counts, u.full_name FROM security_scans s LEFT JOIN users u ON u.id = s.created_by ORDER BY s.id DESC LIMIT 50`);
  res.json(rows);
}));
router.get('/scans/:id(\\d+)', ah(async (req, res) => {
  const r = (await query('SELECT * FROM security_scans WHERE id=$1', [req.params.id])).rows[0];
  if (!r) throw httpError(404, 'Không tìm thấy');
  res.json({ id: r.id, created_at: r.created_at, ...r.result });
}));
/** Báo cáo HTML để in / gửi */
router.get('/scans/:id(\\d+)/report', ah(async (req, res) => {
  const s = (await query('SELECT * FROM security_scans WHERE id=$1', [req.params.id])).rows[0];
  if (!s) throw httpError(404, 'Không tìm thấy');
  const r = s.result; const e = (x) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const color = { critical: '#b91c1c', high: '#dc2626', medium: '#d97706', low: '#2563eb', info: '#6b7280' };
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Báo cáo kiểm tra bảo mật #${s.id}</title>
<style>body{font-family:Segoe UI,Arial;margin:32px;color:#1c2430}h1{color:#302e6d}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 8px;vertical-align:top;font-size:13px}th{background:#302e6d;color:#fff}.b{display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;font-size:12px}small{color:#667}</style></head><body>
<h1>BÁO CÁO KIỂM TRA BẢO MẬT & HOẠT ĐỘNG PHẦN MỀM</h1>
<p>Thời điểm: ${new Date(s.created_at).toLocaleString('vi-VN')} · Tiêu chuẩn: ${e(r.standard)} · Mã nguồn: ${r.stats?.files} file / ${r.stats?.lines} dòng</p>
<h2>Điểm: ${s.score}/100 – Xếp loại ${s.grade}</h2>
<p>${Object.entries(r.counts).map(([k, v]) => `<span class="b" style="background:${color[k]}">${SEV[k]}: ${v}</span>`).join(' ')}</p>
<table><tr><th>#</th><th>Mức</th><th>Nhóm</th><th>Phát hiện</th><th>Chi tiết / vị trí</th><th>Khắc phục</th></tr>
${r.findings.map((f, i) => `<tr><td>${i + 1}</td><td><span class="b" style="background:${color[f.sev]}">${SEV[f.sev]}</span></td><td>${e(f.group)}<br><small>${e(f.owasp)}</small></td><td>${e(f.title)}</td>
<td>${e(f.detail)}${f.items ? `<br><small>${f.items.slice(0, 30).map(e).join('<br>')}${f.items.length > 30 ? `<br>… và ${f.items.length - 30} mục khác` : ''}</small>` : ''}</td><td>${e(f.fix)}</td></tr>`).join('')}
</table><p><small>Đây là công cụ tự kiểm tra tự động, không thay thế kiểm thử xâm nhập (pentest) do chuyên gia thực hiện.</small></p></body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bao-cao-bao-mat-${s.id}.html"`);
  res.send(html);
}));
router.get('/errors', ah(async (req, res) => {
  const { rows } = await query(`SELECT e.*, u.full_name FROM error_log e LEFT JOIN users u ON u.id = e.user_id ORDER BY e.id DESC LIMIT 300`);
  res.json(rows);
}));
router.delete('/errors', ah(async (req, res) => {
  await query('DELETE FROM error_log');
  res.json({ ok: true });
}));
module.exports = router;
