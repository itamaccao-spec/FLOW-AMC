# =====================================================================
#  App Báo cáo công việc AMACCAO - Cài đặt & chạy tự động trên Windows
#  Nhấp đúp file CHAY-APP.bat ở thư mục gốc (không chạy trực tiếp file này)
# =====================================================================
# Dung 'Continue' de canh bao cua npm/psql (stderr) khong lam dung script; loi that kiem tra qua ma thoat
$ErrorActionPreference = 'Continue'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # thu muc goc du an (scripts\windows -> ..\..)
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$EnvFile = Join-Path $Backend '.env'
$SetupMark = Join-Path $Backend '.da-cai-dat'
$Port = 4000

function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "    [OK] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "    [!] $t" -ForegroundColor Yellow }
function Fail($t) { Write-Host ""; Write-Host "    [LOI] $t" -ForegroundColor Red; exit 1 }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Run($exe, [string[]]$argv, $what) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { Fail "$what that bai (ma loi $LASTEXITCODE). Chup man hinh gui ho tro." }
}

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "   BAO CAO CONG VIEC & CONG NO - TAP DOAN AMACCAO" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan

# ---------- 1. Node.js ----------
Step "Kiem tra Node.js"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Warn "Chua co Node.js - dang tu cai bang winget (co the hien hop thoai xin quyen, hay bam Yes)..."
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Fail "May khong co winget. Hay tai Node.js 20 LTS tai https://nodejs.org roi chay lai file nay."
  }
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  Refresh-Path
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Fail "Da cai Node.js nhung chua nhan. Hay dong cua so nay va chay lai CHAY-APP.bat."
  }
}
$nodeVer = (node -v)
if ([int]($nodeVer.TrimStart('v').Split('.')[0]) -lt 18) { Fail "Node.js $nodeVer qua cu, can ban 18 tro len (khuyen nghi 20 LTS)." }
Ok "Node.js $nodeVer"

# ---------- 2. PostgreSQL ----------
Step "Kiem tra PostgreSQL"
$psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
  Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1
if (-not $psql) { Fail "Khong tim thay PostgreSQL. Hay cai PostgreSQL 16 tai https://www.postgresql.org/download/windows/ roi chay lai." }
$psql = $psql.FullName
Ok "Tim thay $psql"
$svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($svc -and $svc.Status -ne 'Running') {
  Warn "Dich vu $($svc.Name) dang tat - dang bat..."
  try { Start-Service $svc.Name -ErrorAction Stop; Start-Sleep 3; Ok "Da bat PostgreSQL" }
  catch { Fail "Khong bat duoc PostgreSQL. Mo 'Services', tim $($svc.Name) va bam Start, roi chay lai." }
}

# ---------- 3. Cau hinh .env + tao database ----------
if (-not (Test-Path $EnvFile)) {
  Step "Cau hinh ket noi CSDL (chi hoi lan dau)"
  while ($true) {
    $sec = Read-Host "    Nhap mat khau user 'postgres' (mat khau dat khi cai PostgreSQL)" -AsSecureString
    $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    $env:PGPASSWORD = $pw
    $null = & $psql -h localhost -U postgres -d postgres -tAc "SELECT 1" 2>&1
    if ($LASTEXITCODE -eq 0) { Ok "Mat khau dung"; break }
    Warn "Sai mat khau hoac khong ket noi duoc PostgreSQL, nhap lai."
  }
  $exists = (& $psql -h localhost -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='workreport'").Trim()
  if ($exists -ne '1') {
    Run $psql @('-h', 'localhost', '-U', 'postgres', '-d', 'postgres', '-c', 'CREATE DATABASE workreport') "Tao database"
    Ok "Da tao database 'workreport'"
  } else { Ok "Database 'workreport' da co san" }

  $secret = ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
  $pwUrl = [uri]::EscapeDataString($pw)
  $content = @"
PORT=$Port
DATABASE_URL=postgres://postgres:$pwUrl@localhost:5432/workreport
JWT_SECRET=$secret
JWT_EXPIRES_IN=12h
TZ=Asia/Ho_Chi_Minh

# ---- Dong bo hoa don tu Gmail (tuy chon) - xem README muc 8b ----
GMAIL_USER=
GMAIL_APP_PASSWORD=
"@
  [IO.File]::WriteAllText($EnvFile, $content, (New-Object Text.UTF8Encoding($false)))
  Ok "Da tao file backend\.env"
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

# ---------- 4. Cai thu vien backend ----------
Set-Location $Backend
$bm = Join-Path $Backend 'node_modules'
if (-not (Test-Path $bm) -or (Get-Item (Join-Path $Backend 'package.json')).LastWriteTime -gt (Get-Item $bm).LastWriteTime) {
  Step "Cai / cap nhat thu vien backend"
  Run 'npm.cmd' @('install', '--no-audit', '--no-fund') "Cai thu vien backend"
  (Get-Item $bm).LastWriteTime = Get-Date
}
Step "Cap nhat cau truc CSDL"
Run 'node' @('scripts/migrate.js') "Migrate CSDL"
Run 'node' @('scripts/fix-supplier-codes.js') "Chuan hoa ma nha cung cap"

if (-not (Test-Path $SetupMark)) {
  Step "Tao du lieu ban dau"
  $demo = Read-Host "    Tao DU LIEU MAU de dung thu? (C = co / K = khong, dung that)"
  if ($demo -match '^[cCyY]') { Run 'node' @('scripts/seed.js', '--demo') "Tao du lieu mau" }
  else { Run 'node' @('scripts/seed.js') "Tao tai khoan admin" }
  Run 'node' @('scripts/import-companies.js') "Nap danh sach cong ty tap doan"
}

# ---------- 5. Build giao dien ----------
$Public = Join-Path $Backend 'public'
$indexHtml = Join-Path $Public 'index.html'
$srcNewest = (Get-ChildItem (Join-Path $Frontend 'src') -Recurse -File | Measure-Object -Property LastWriteTime -Maximum).Maximum
if (-not (Test-Path $indexHtml) -or $srcNewest -gt (Get-Item $indexHtml).LastWriteTime) {
  Step "Build giao dien (co code moi - mat 1-3 phut)"
  Set-Location $Frontend
  Run 'npm.cmd' @('install', '--no-audit', '--no-fund') "Cai thu vien giao dien"
  Run 'npm.cmd' @('run', 'build') "Build giao dien"
  if (Test-Path $Public) { Remove-Item $Public -Recurse -Force }
  Copy-Item (Join-Path $Frontend 'dist') $Public -Recurse
  Ok "Da build giao dien"
  Set-Location $Backend
}
if (-not (Test-Path $SetupMark)) { New-Item $SetupMark -ItemType File | Out-Null }

# ---------- 6. Chay ----------
# Da cai chay nen (CAI-TU-KHOI-DONG.bat): chi tat app cu, trinh chay nen tu bat lai voi code moi
if (Test-Path (Join-Path $Root '.chay-nen')) {
  Step "App dang chay nen - khoi dong lai voi ban moi"
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'src[\\/]index\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 20
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { Ok "App nen da chay lai: http://localhost:$Port" }
  else { Warn "App nen chua len - doi them 30 giay hoac mo cong-cu\XEM-LOG.bat de xem loi" }
  Write-Host "    Co the dong cua so nay, app van chay nen." -ForegroundColor Green
  exit 0
}
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  Warn "App cu dang chay (cong $Port) - dang tat de khoi dong lai voi cau hinh moi..."
  $busy | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    Fail "Khong tat duoc app cu. Mo Task Manager, End task 'Node.js JavaScript Runtime' roi chay lai."
  }
  Ok "Da tat app cu"
}
$ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | Select-Object -First 1).IPAddress
Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  APP DANG CHAY:  http://localhost:$Port" -ForegroundColor Green
if ($ip) { Write-Host "  May khac trong LAN: http://${ip}:$Port" -ForegroundColor Green }
Write-Host "  Dang nhap: admin / Admin@123  (doi mat khau sau khi vao)" -ForegroundColor Green
Write-Host "  GIU CUA SO NAY MO trong luc dung app. Dong cua so = tat app." -ForegroundColor Yellow
Write-Host "=====================================================" -ForegroundColor Green
Start-Job -ScriptBlock { param($p) Start-Sleep 4; Start-Process "http://localhost:$p" } -ArgumentList $Port | Out-Null
$env:WEB_DIR = $Public
# Dung kho chung chi cua Windows (can khi FortiGate/antivirus kiem tra SSL - loi 'self-signed certificate')
$v = $nodeVer.TrimStart('v').Split('.'); $maj = [int]$v[0]; $min = [int]$v[1]
if ($maj -ge 23 -or ($maj -eq 22 -and $min -ge 15)) { node --use-system-ca src/index.js } else { node src/index.js }
