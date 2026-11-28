# ============================================================
#  AMACCAO FLOW - CHAY NEN (Task Scheduler goi khi bat may)
#  - Tu chay lai neu app bi tat / loi
#  - Neu cong da co app khac chay (vd dang mo CHAY-APP.bat de cap nhat) thi cho
#  - Log: <thu muc app>\logs\app-yyyy-MM-dd.log (giu 14 ngay)
# ============================================================
$ErrorActionPreference = 'Continue'
$App = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # thu muc goc du an
$Backend = Join-Path $App 'backend'
$Logs = Join-Path $App 'logs'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null

$port = 4000
$envFile = Join-Path $Backend '.env'
if (Test-Path $envFile) {
  $l = Get-Content $envFile | Where-Object { $_ -match '^PORT=(\d+)' } | Select-Object -First 1
  if ($l -match '^PORT=(\d+)') { $port = [int]$Matches[1] }
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }

function LogFile { Join-Path $Logs 'chay-nen.log' }
function Log($m) { Add-Content -Path (LogFile) -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') [chay-nen] $m" -Encoding UTF8 }

Log "Khoi dong trinh chay nen (node: $node, cong $port)"
while ($true) {
  Get-ChildItem $Logs -Filter 'app-*' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force -ErrorAction SilentlyContinue
  if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { Start-Sleep 20; continue }
  # dam bao PostgreSQL da chay
  $svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($svc -and $svc.Status -ne 'Running') { try { Start-Service $svc.Name -ErrorAction Stop; Start-Sleep 5 } catch { Log "Khong bat duoc PostgreSQL: $($_.Exception.Message)"; Start-Sleep 30; continue } }
  $day = Get-Date -Format 'yyyy-MM-dd'
  $out = Join-Path $Logs "app-$day.log"; $err = Join-Path $Logs "app-$day.loi.log"
  Log "Cap nhat CSDL (migrate)"
  $p = Start-Process -FilePath $node -ArgumentList 'scripts\migrate.js' -WorkingDirectory $Backend -NoNewWindow -Wait -PassThru `
        -RedirectStandardOutput (Join-Path $Logs 'migrate.log') -RedirectStandardError (Join-Path $Logs 'migrate.loi.log')
  if ($p.ExitCode -ne 0) { Log "Migrate loi (ma $($p.ExitCode)) - xem logs\migrate.loi.log" }
  # dung kho chung chi Windows (FortiGate kiem tra SSL) neu node ho tro
  $args2 = 'src\index.js'
  try { $v = (& $node -v).TrimStart('v').Split('.'); if ([int]$v[0] -ge 23 -or ([int]$v[0] -eq 22 -and [int]$v[1] -ge 15)) { $args2 = '--use-system-ca src\index.js' } } catch {}
  Log "Chay app ($args2) - log: app-$day.log / app-$day.loi.log"
  # moi lan chay ghi de file log cua ngay (log cu cua lan truoc trong ngay giu o *.truoc)
  foreach ($f in @($out, $err)) { if (Test-Path $f) { Move-Item $f "$f.truoc" -Force -ErrorAction SilentlyContinue } }
  $p = Start-Process -FilePath $node -ArgumentList $args2 -WorkingDirectory $Backend -NoNewWindow -Wait -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $code = $p.ExitCode
  Log "App dung (ma thoat $code) - chay lai sau 15 giay"
  Start-Sleep 15
}
