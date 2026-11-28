# =====================================================================
#  AMACCAO FLOW - CHUYEN MAY, BUOC 2: NHAP GOI DU LIEU (chay tren MAY MOI)
#  - Lay backend\.env tu goi (giu nguyen JWT_SECRET de mat khau email/AI da ma hoa van mo duoc)
#  - Sua DATABASE_URL theo mat khau postgres cua may moi
#  - Tao database 'workreport', nap database.dump, giai nen uploads
#  Nhap cong-cu\CHUYEN-MAY-2-NHAP.bat (khong chay truc tiep file nay)
# =====================================================================
$ErrorActionPreference = 'Continue'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$Backend = Join-Path $Root 'backend'
$EnvFile = Join-Path $Backend '.env'
function Ok($t) { Write-Host "    [OK] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "    [!] $t" -ForegroundColor Yellow }
function Fail($t) { Write-Host ""; Write-Host "    [LOI] $t" -ForegroundColor Red; Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue; exit 1 }
function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  CHUYEN MAY - BUOC 2: NHAP GOI DU LIEU (MAY MOI)" -ForegroundColor Cyan
Write-Host "  Thu muc app: $Root" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan

# ---------- 1. Goi du lieu ----------
Step "Chon goi du lieu da xuat tu may cu"
$pkg = Read-Host "    Duong dan thu muc goi (thu muc co file database.dump)"
$pkg = $pkg.Trim('"', ' ')
if (-not (Test-Path (Join-Path $pkg 'database.dump'))) {
  $sub = Get-ChildItem $pkg -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'database.dump') } | Sort-Object Name -Descending | Select-Object -First 1
  if ($sub) { $pkg = $sub.FullName } else { Fail "Khong thay database.dump trong $pkg" }
}
Ok "Goi: $pkg"

# ---------- 2. PostgreSQL ----------
Step "Kiem tra PostgreSQL"
$bin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
  Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1
if (-not $bin) { Fail "Chua cai PostgreSQL. Cai PostgreSQL 16 tai https://www.postgresql.org/download/windows/ roi chay lai." }
$psql = $bin.FullName; $pgRestore = Join-Path $bin.DirectoryName 'pg_restore.exe'
Ok $psql
$svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($svc -and $svc.Status -ne 'Running') { try { Start-Service $svc.Name -ErrorAction Stop; Start-Sleep 3 } catch { Fail "Khong bat duoc dich vu $($svc.Name)" } }

while ($true) {
  $sec = Read-Host "    Mat khau user 'postgres' cua MAY MOI" -AsSecureString
  $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  $env:PGPASSWORD = $pw
  $null = & $psql -h localhost -U postgres -d postgres -tAc "SELECT 1" 2>&1
  if ($LASTEXITCODE -eq 0) { Ok "Ket noi duoc PostgreSQL"; break }
  Warn "Sai mat khau, nhap lai (quen mat khau: cong-cu\DAT-LAI-MAT-KHAU-POSTGRES.bat)"
}

# ---------- 3. File .env ----------
Step "Cau hinh backend\.env"
if (Test-Path $EnvFile) {
  Copy-Item $EnvFile "$EnvFile.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Warn "Da co backend\.env - da sao luu ban cu (.bak-...)"
}
$srcZip = Join-Path $pkg 'source.zip'
$envText = $null
if (Test-Path $srcZip) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z = [IO.Compression.ZipFile]::OpenRead($srcZip)
  try {
    $e = $z.Entries | Where-Object { ($_.FullName -replace '/', '\') -eq 'backend\.env' } | Select-Object -First 1
    if ($e) { $r = New-Object IO.StreamReader($e.Open()); $envText = $r.ReadToEnd(); $r.Close() }
  } finally { $z.Dispose() }
}
if (-not $envText) {
  if (Test-Path $EnvFile) { $envText = [IO.File]::ReadAllText($EnvFile); Warn "Goi khong co .env - dung .env dang co" }
  else { Fail "Goi khong co backend\.env. Chep file backend\.env tu may cu sang roi chay lai." }
} else { Ok "Lay .env tu goi (giu nguyen JWT_SECRET)" }
$url = "DATABASE_URL=postgres://postgres:$([uri]::EscapeDataString($pw))@localhost:5432/workreport"
if ($envText -match '(?m)^DATABASE_URL=.*$') { $envText = [regex]::Replace($envText, '(?m)^DATABASE_URL=.*$', [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $url }) }
else { $envText = "$url`r`n$envText" }
[IO.File]::WriteAllText($EnvFile, $envText, (New-Object Text.UTF8Encoding $false))
Ok "Da ghi backend\.env (DATABASE_URL theo may moi)"

# ---------- 4. Database ----------
Step "Nap CSDL"
$exists = (& $psql -h localhost -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='workreport'" | Out-String).Trim()
if ($exists -eq '1') {
  $n = (& $psql -h localhost -U postgres -d workreport -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" | Out-String).Trim()
  if ([int]$n -gt 0) {
    Warn "Database 'workreport' tren may nay DA CO $n bang du lieu - se bi THAY bang du lieu tu goi."
    if ((Read-Host "    Go CO de dong y ghi de") -ne 'CO') { Fail "Da huy" }
    & $psql -h localhost -U postgres -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='workreport' AND pid <> pg_backend_pid()" | Out-Null
    & $psql -h localhost -U postgres -d postgres -c "DROP DATABASE workreport" | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "Khong xoa duoc database cu (dang co app chay? tat CHAY-APP roi thu lai)" }
    $exists = ''
  }
}
if ($exists -ne '1') {
  & $psql -h localhost -U postgres -d postgres -c "CREATE DATABASE workreport ENCODING 'UTF8' TEMPLATE template0" | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "Khong tao duoc database workreport" }
  Ok "Da tao database 'workreport'"
}
& $pgRestore -h localhost -U postgres -d workreport --no-owner --no-privileges (Join-Path $pkg 'database.dump')
if ($LASTEXITCODE -ne 0) { Warn "pg_restore bao canh bao (ma $LASTEXITCODE) - thuong bo qua duoc, kiem tra app sau khi chay" }
$cnt = (& $psql -h localhost -U postgres -d workreport -tAc "SELECT count(*) FROM users" | Out-String).Trim()
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
if ($cnt -match '^\d+$') { Ok "Da nap CSDL: $cnt tai khoan nguoi dung" } else { Fail "Nap CSDL that bai - chup man hinh gui ho tro" }

# ---------- 5. Tep tai len ----------
Step "Tep tai len (anh, video, tep dinh kem)"
$upz = Join-Path $pkg 'uploads.zip'
if (Test-Path $upz) { Expand-Archive $upz -DestinationPath (Join-Path $Backend 'uploads') -Force; Ok "Da giai nen uploads" } else { Warn "Goi khong co uploads.zip (may cu chua co tep tai len)" }

# Bat buoc build lai giao dien + cai thu vien o lan chay dau
Remove-Item (Join-Path $Backend 'public') -Recurse -Force -ErrorAction SilentlyContinue
New-Item (Join-Path $Backend '.da-cai-dat') -ItemType File -Force | Out-Null   # da co du lieu -> CHAY-APP khong hoi tao du lieu mau

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  NHAP XONG. Buoc tiep theo:" -ForegroundColor Green
Write-Host "   1. Chay CHAY-APP.bat o thu muc goc (lan dau mat vai phut)" -ForegroundColor Green
Write-Host "   2. Dang nhap bang tai khoan cu, kiem tra du lieu" -ForegroundColor Green
Write-Host "   3. (Tuy chon) cong-cu\CAI-TU-KHOI-DONG.bat, cong-cu\DAT-LICH-SAO-LUU.bat" -ForegroundColor Green
Write-Host "   4. Ten mien flow.betongchauau.vn: xem docs\CHUYEN-MAY-CHU.md" -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green
