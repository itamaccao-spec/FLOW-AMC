import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { useToast } from '../../components/ui';
import { PALETTE, SAMPLE_BG, DEFAULT_THEME, clone, mergeTheme, applyTheme, themeVars, contrastWarnings, contrast, gradientCss, validHex } from '../../theme';
import I from '../../components/Icon';

/** Ô chọn màu: bảng màu có sẵn + chọn tự do + nhập mã */
function ColorPick({ value, onChange, palette = PALETTE }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => setTxt(value), [value]);
  return (
    <div className="swatches">
      {palette.map((c) => <button key={c} type="button" className={`swatch ${c.toLowerCase() === value.toLowerCase() ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => onChange(c)} />)}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} title="Chọn màu tự do" />
      <input value={txt} style={{ width: 96 }} onChange={(e) => { setTxt(e.target.value); if (validHex(e.target.value)) onChange(e.target.value); }} />
    </div>
  );
}

/** Nén ảnh tải lên: tối đa 1920px, JPEG ~82% */
const shrink = (file) => new Promise((ok, fail) => {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1920 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    ok(c.toDataURL('image/jpeg', 0.82));
  };
  img.onerror = () => fail(new Error('Không đọc được ảnh'));
  img.src = URL.createObjectURL(file);
});

function MiniPreview({ t }) {
  const { vars } = themeVars(t);
  return (
    <div className="theme-preview" style={vars}>
      <div style={{ background: 'var(--sidebar-bg)', color: 'var(--sidebar-text)', padding: 10, fontSize: 12 }}>
        <b style={{ color: 'var(--sidebar-strong)' }}>AMACCAO</b>
        {['Tổng quan', 'Công việc', 'Nhân sự', 'Office'].map((x, i) => <div key={x} style={{ padding: '6px 6px', marginTop: 4, borderRadius: 6, background: i === 2 ? 'var(--sidebar-active)' : 'none', color: i === 2 ? 'var(--sidebar-strong)' : undefined }}>{x}</div>)}
      </div>
      <div style={{ position: 'relative', background: 'var(--app-bg)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {t.bg.image && <div style={{ position: 'absolute', inset: -10, background: 'var(--app-img) center / cover', filter: `blur(${Math.round(t.bg.blur / 3)}px)` }} />}
        <div style={{ position: 'absolute', inset: 0, background: 'var(--app-overlay)' }} />
        <div style={{ position: 'relative', height: 34, background: 'var(--topbar-bg)', color: 'var(--topbar-text)', fontSize: 12, display: 'flex', alignItems: 'center', padding: '0 10px', borderBottom: '1px solid var(--border)' }}>Tập đoàn AMACCAO<span style={{ marginLeft: 'auto', color: 'var(--topbar-strong)' }}>Nguyễn Văn A</span></div>
        <div style={{ position: 'relative', padding: 12 }}>
          <div style={{ background: 'var(--card)', borderRadius: 8, padding: 12, boxShadow: 'var(--shadow)' }}>
            <div style={{ color: 'var(--text)', fontWeight: 700 }}>Tiêu đề thẻ nội dung</div>
            <div style={{ color: 'var(--muted)', fontSize: 12, margin: '4px 0 10px' }}>Dòng chữ phụ / ghi chú</div>
            <span style={{ background: 'var(--primary)', color: '#fff', borderRadius: 6, padding: '5px 10px', fontSize: 12 }}>Nút chính</span>
            <a style={{ marginLeft: 10, fontSize: 12, color: 'var(--primary)' }}>Liên kết</a>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Appearance() {
  const { theme, setTheme } = useAuth();
  const toast = useToast();
  const [t, setT] = useState(() => clone(theme));
  const [saving, setSaving] = useState(false);
  const saved = useRef(theme);
  saved.current = theme;
  // Xem trước trực tiếp trên toàn app; rời trang mà chưa lưu thì trả lại giao diện đã lưu
  useEffect(() => { applyTheme(t); }, [t]);
  useEffect(() => () => applyTheme(saved.current), []);
  const dirty = JSON.stringify(t) !== JSON.stringify(theme);
  const up = (path, val) => setT((o) => { const n = clone(o); const ks = path.split('.'); let x = n; ks.slice(0, -1).forEach((k) => { x = x[k]; }); x[ks.at(-1)] = val; return n; });
  const g = t.gradient;
  const warns = contrastWarnings(t);
  const save = async (val = t) => {
    setSaving(true);
    try { await api.put('/auth/theme', { theme: val }); setTheme(val); toast('Đã lưu giao diện cho tài khoản của bạn'); } catch (e) { toast(e.message, 'err'); } finally { setSaving(false); }
  };
  const reset = async () => { if (!window.confirm('Khôi phục giao diện mặc định AMACCAO?')) return; const d = clone(DEFAULT_THEME); setT(d); setSaving(true); try { await api.put('/auth/theme', { theme: null }); setTheme(null); toast('Đã khôi phục mặc định'); } catch (e) { toast(e.message, 'err'); } finally { setSaving(false); } };
  const onFile = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast('Chỉ nhận ảnh JPG, PNG hoặc WEBP', 'err');
    try { const url = await shrink(f); if (url.length > 3_400_000) return toast('Ảnh quá lớn sau khi nén, hãy chọn ảnh khác', 'err'); up('bg.image', url); } catch (err) { toast(err.message, 'err'); }
  };
  const setColors = (n) => up('gradient.colors', n === 3 ? [...g.colors.slice(0, 2), g.colors[2] || '#12805c'] : g.colors.slice(0, 2));
  const cRatio = (a, b) => contrast(a, b).toFixed(1);

  return (
    <>
      <div className="page-head">
        <div><h1>Cài đặt giao diện</h1><div className="sub">Áp dụng riêng cho tài khoản của bạn, đăng nhập máy khác vẫn giữ. Thay đổi hiện ngay trên toàn app để xem trước.</div></div>
        <div className="row">
          {dirty && <button className="btn btn-ghost" onClick={() => setT(clone(theme))}>Hủy thay đổi</button>}
          <button className="btn btn-ghost" onClick={reset} disabled={saving}><I n="reset" />Khôi phục mặc định</button>
          <button className="btn" onClick={() => save()} disabled={saving || !dirty}>{saving ? 'Đang lưu…' : 'Lưu giao diện'}</button>
        </div>
      </div>

      <div className="m-stack" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.25fr) minmax(320px,1fr)', gap: 16, alignItems: 'start' }}>
        <div>
          <div className="card">
            <h2>Màu chủ đạo</h2>
            <ColorPick value={t.primary} onChange={(v) => up('primary', v)} />
            <small>Dùng cho nút, liên kết, tab đang chọn, biểu đồ và màu sidebar (khi không dùng dải màu). Mặc định: xanh logo AMACCAO #302e6d.</small>
          </div>

          <div className="card">
            <h2>Màu chữ</h2>
            <div className="field"><label>Chữ chính <small>· tương phản trên nền trắng {cRatio(t.text, '#ffffff')}:1</small></label>
              <ColorPick value={t.text} onChange={(v) => up('text', v)} palette={['#1c2430', '#000000', '#111827', '#1e293b', '#302e6d', '#3f3f46']} /></div>
            <div className="field" style={{ marginTop: 10 }}><label>Chữ phụ <small>· tương phản {cRatio(t.muted, '#ffffff')}:1</small></label>
              <ColorPick value={t.muted} onChange={(v) => up('muted', v)} palette={['#667085', '#475569', '#6b7280', '#57534e', '#5b6573', '#9ca3af']} /></div>
            <div style={{ marginTop: 10 }}>
              {warns.length ? warns.map((w) => <div key={w} className="warn-box" style={{ marginTop: 6 }}><I n="warn" />{w}</div>) : <div className="ok-box"><I n="check" />Độ tương phản đạt chuẩn dễ đọc</div>}
            </div>
          </div>

          <div className="card">
            <h2><label className="row" style={{ gap: 8 }}><input type="checkbox" checked={g.enabled} onChange={(e) => up('gradient.enabled', e.target.checked)} />Dải màu (gradient)</label></h2>
            {g.enabled && <>
              <div className="row" style={{ gap: 16, marginBottom: 10 }}>
                <label className="row"><input type="radio" checked={g.colors.length === 2} onChange={() => setColors(2)} />2 màu</label>
                <label className="row"><input type="radio" checked={g.colors.length === 3} onChange={() => setColors(3)} />3 màu</label>
              </div>
              {g.colors.map((c, i) => (
                <div key={i} className="field" style={{ marginBottom: 8 }}><label>Màu {i + 1}</label>
                  <ColorPick value={c} onChange={(v) => { const n = [...g.colors]; n[i] = v; up('gradient.colors', n); }} /></div>
              ))}
              <div className="field"><label>Góc dải: {g.angle}°</label>
                <div className="row"><input type="range" min="0" max="360" step="5" value={g.angle} onChange={(e) => up('gradient.angle', Number(e.target.value))} />
                  {[0, 45, 90, 135, 180].map((a) => <button key={a} type="button" className="btn btn-ghost btn-sm" onClick={() => up('gradient.angle', a)}>{a}°</button>)}</div></div>
              <div style={{ height: 28, borderRadius: 8, background: gradientCss(g), margin: '8px 0' }} />
              <div className="row" style={{ gap: 18 }}>
                <span>Áp dụng cho:</span>
                <label className="row"><input type="checkbox" checked={g.sidebar} onChange={(e) => up('gradient.sidebar', e.target.checked)} />Sidebar</label>
                <label className="row"><input type="checkbox" checked={g.header} onChange={(e) => up('gradient.header', e.target.checked)} />Thanh trên (header)</label>
                <label className="row"><input type="checkbox" checked={g.background} onChange={(e) => up('gradient.background', e.target.checked)} />Nền app</label>
              </div>
              <small>Chữ trên sidebar / header tự đổi trắng hoặc đen theo độ sáng của dải màu.</small>
            </>}
          </div>

          <div className="card">
            <h2>Hình nền app</h2>
            <div className="bg-thumbs">
              <div className={`bg-thumb ${!t.bg.image ? 'on' : ''}`} onClick={() => up('bg.image', '')}>Không dùng</div>
              {SAMPLE_BG.map((u) => <div key={u} className={`bg-thumb ${t.bg.image === u ? 'on' : ''}`} style={{ backgroundImage: `url(${u})` }} onClick={() => up('bg.image', u)} />)}
              {t.bg.image.startsWith('data:') && <div className="bg-thumb on" style={{ backgroundImage: `url("${t.bg.image}")` }} title="Ảnh đã tải lên" />}
              <label className="bg-thumb" style={{ cursor: 'pointer' }}><I n="upload" />Tải ảnh lên<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onFile} /></label>
            </div>
            {t.bg.image && <>
              <div className="field" style={{ marginTop: 12 }}><label>Độ mờ ảnh: {t.bg.blur}px</label>
                <input type="range" min="0" max="20" value={t.bg.blur} onChange={(e) => up('bg.blur', Number(e.target.value))} /></div>
              <div className="field"><label>Lớp phủ để chữ dễ đọc: {Math.round(t.bg.overlay * 100)}%</label>
                <div className="row"><input type="range" min="0" max="0.9" step="0.05" value={t.bg.overlay} onChange={(e) => up('bg.overlay', Number(e.target.value))} />
                  <label className="row nowrap"><input type="radio" checked={t.bg.tone === 'light'} onChange={() => up('bg.tone', 'light')} />Làm sáng</label>
                  <label className="row nowrap"><input type="radio" checked={t.bg.tone === 'dark'} onChange={() => up('bg.tone', 'dark')} />Làm tối</label></div></div>
              <small>Ảnh tải lên được nén còn tối đa 1920px. Tiêu đề trang tự có nền mờ để luôn đọc được.</small>
            </>}
          </div>
        </div>

        <div className="card" style={{ position: 'sticky', top: 74 }}>
          <h2>Xem trước</h2>
          <MiniPreview t={mergeTheme(t)} />
          <small style={{ display: 'block', marginTop: 8 }}>{dirty ? 'Đang xem trước – bấm "Lưu giao diện" để giữ lại. Rời trang mà chưa lưu sẽ trở về giao diện cũ.' : 'Đây là giao diện đang lưu của bạn.'}</small>
        </div>
      </div>
    </>
  );
}
