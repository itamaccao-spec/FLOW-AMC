# =====================================================================
#  Đặt lại mật khẩu user 'postgres' khi quên (cần quyền Administrator)
#  Nhấp đúp cong-cu\DAT-LAI-MAT-KHAU-POSTGRES.bat
# =====================================================================
$ErrorActionPreference = 'Continue'
function Ok($t) { Write-Host "    [OK] $t" -ForegroundColor Green }
function Fail($t) { Write-Host "    [LOI] $t" -ForegroundColor Red; exit 1 }

# Kiểm tra quyền Admin
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Fail "Can chay voi quyen Administrator: chuot phai DAT-LAI-MAT-KHAU-POSTGRES.bat -> Run as administrator" }

# Tìm dịch vụ PostgreSQL và thư mục data
$svc = Get-CimInstance Win32_Service | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
if (-not $svc) { Fail "Khong tim thay dich vu PostgreSQL" }
if ($svc.PathName -notmatch '-D\s+"([^"]+)"') { Fail "Khong doc duoc thu muc data tu dich vu $($svc.Name)" }
$data = $Matches[1]
$hba = Join-Path $data 'pg_hba.conf'
$bin = Split-Path ($svc.PathName -replace '^"([^"]+)".*$', '$1')
$psql = Join-Path $bin 'psql.exe'
Write-Host "Dich vu: $($svc.Name)"
Write-Host "Thu muc data: $data"
if (-not (Test-Path $hba)) { Fail "Khong thay $hba" }

$new = Read-Host "Nhap MAT KHAU MOI cho user postgres (chi chu va so, de nho, vd: Amc@2026)"
if ([string]::IsNullOrWhiteSpace($new)) { Fail "Mat khau khong duoc de trong" }

# 1. Sao lưu pg_hba.conf và tạm cho phép đăng nhập không mật khẩu từ máy này
$backup = "$hba.bak-" + (Get-Date -Format 'yyyyMMddHHmmss')
Copy-Item $hba $backup -Force
$orig = Get-Content $hba -Raw
$tmp = ($orig -split "`r?`n" | ForEach-Object {
    if ($_ -match '^\s*host\s+all\s+all\s+(127\.0\.0\.1/32|::1/128)\s+\S+') { $_ -replace '(scram-sha-256|md5|password)\s*$', 'trust' } else { $_ }
  }) -join "`r`n"
[IO.File]::WriteAllText($hba, $tmp, (New-Object Text.UTF8Encoding($false)))
Restart-Service $svc.Name -Force; Start-Sleep 3
Ok "Tam mo khoa dang nhap"

# 2. Đặt mật khẩu mới
$esc = $new -replace "'", "''"
& $psql -h 127.0.0.1 -U postgres -d postgres -c "ALTER USER postgres WITH PASSWORD '$esc';"
$ok = ($LASTEXITCODE -eq 0)

# 3. Khôi phục cấu hình bảo mật như cũ
[IO.File]::WriteAllText($hba, $orig, (New-Object Text.UTF8Encoding($false)))
Restart-Service $svc.Name -Force; Start-Sleep 3
Ok "Da khoi phuc cau hinh bao mat (ban sao luu: $backup)"

if ($ok) {
  Write-Host ""
  Write-Host "=============================================" -ForegroundColor Green
  Write-Host "  DA DAT MAT KHAU MOI CHO postgres: $new" -ForegroundColor Green
  Write-Host "  Hay ghi lai, roi chay lai CHAY-APP.bat va nhap mat khau nay." -ForegroundColor Green
  Write-Host "=============================================" -ForegroundColor Green
} else {
  Fail "Khong doi duoc mat khau. Chup man hinh gui ho tro."
}
