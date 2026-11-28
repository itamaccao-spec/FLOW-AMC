# Them flow.betongchauau.vn vao tunnel amaccao-dlp va khoi dong lai cloudflared
$ErrorActionPreference = 'Stop'
$host_ = 'flow.betongchauau.vn'
$svc   = 'http://localhost:4000'

Write-Host "== 1. Tim tien trinh cloudflared dang chay ==" -ForegroundColor Cyan
$procs = @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'")
$exe = $null; $args_ = 'tunnel run amaccao-dlp'
if ($procs.Count -gt 0) {
  $p = $procs[0]
  Write-Host ("PID {0}: {1}" -f $p.ProcessId, $p.CommandLine)
  $exe = $p.ExecutablePath
  $cl = $p.CommandLine.Trim()
  if ($cl.StartsWith('"')) { $rest = $cl.Substring($cl.IndexOf('"',1)+1) } else { $i = $cl.IndexOf(' '); $rest = if ($i -lt 0) { '' } else { $cl.Substring($i) } }
  if ($rest.Trim()) { $args_ = $rest.Trim() }
} else {
  Write-Host "Khong thay cloudflared dang chay, se chay: cloudflared $args_" -ForegroundColor Yellow
  $c = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($c) { $exe = $c.Source }
}
if (-not $exe) { throw "Khong tim thay cloudflared.exe" }

$cfg = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
if ($args_ -match '--config[ =]+(?:"([^"]+)"|(\S+))') { $cfg = if ($matches[1]) { $matches[1] } else { $matches[2] } }
Write-Host "File config: $cfg"
if (-not (Test-Path $cfg)) { throw "Khong thay file config: $cfg" }

Write-Host "== 2. Sua file config ==" -ForegroundColor Cyan
$lines = [IO.File]::ReadAllLines($cfg)
if (($lines -join "`n") -match [regex]::Escape($host_)) {
  Write-Host "Da co $host_ trong config, khong sua." -ForegroundColor Green
} else {
  $idx = -1
  for ($k = 0; $k -lt $lines.Count; $k++) { if ($lines[$k] -match '^\s*-\s*service:\s*http_status:404') { $idx = $k; break } }
  if ($idx -lt 0) { throw "Khong thay dong '- service: http_status:404' trong config" }
  $ind = ($lines[$idx] -replace '^(\s*).*','$1')
  Copy-Item $cfg ("$cfg.bak-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  $new = @()
  if ($idx -gt 0) { $new += $lines[0..($idx-1)] }
  $new += "$ind- hostname: $host_"
  $new += "$ind  service: $svc"
  $new += $lines[$idx..($lines.Count-1)]
  [IO.File]::WriteAllLines($cfg, $new, (New-Object Text.UTF8Encoding $false))
  Write-Host "Da them $host_ (co ban sao luu .bak)" -ForegroundColor Green
}
Write-Host "--- Noi dung ingress hien tai ---"
[IO.File]::ReadAllLines($cfg) | Where-Object { $_ -match 'hostname|service' } | ForEach-Object { Write-Host $_ }

Write-Host "== 3. Kiem tra cau hinh ==" -ForegroundColor Cyan
& $exe tunnel --config $cfg ingress validate

Write-Host "== 4. Khoi dong lai cloudflared ==" -ForegroundColor Cyan
foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force }
Start-Sleep 2
Start-Process -FilePath $exe -ArgumentList $args_ -WindowStyle Minimized
Write-Host "Da chay lai: `"$exe`" $args_ (cua so thu nho, DUNG TAT)" -ForegroundColor Green

Write-Host "== 5. Kiem tra app FLOW cong 4000 ==" -ForegroundColor Cyan
try { $r = Invoke-WebRequest http://localhost:4000 -UseBasicParsing -TimeoutSec 5; Write-Host "App FLOW dang chay (HTTP $($r.StatusCode))" -ForegroundColor Green }
catch { Write-Host "App FLOW chua chay o cong 4000 -> chay CHAY-APP.bat" -ForegroundColor Red }
Write-Host "Doi ~15 giay roi vao https://$host_"
