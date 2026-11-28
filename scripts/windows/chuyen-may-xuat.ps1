# =====================================================================
#  AMACCAO FLOW - CHUYEN MAY, BUOC 1: XUAT GOI DU LIEU (chay tren MAY CU)
#  Tao 1 thu muc gom:
#     database.dump : toan bo CSDL
#     uploads.zip   : anh/video/tep dinh kem
#     source.zip    : ma nguon + backend\.env (khoa bi mat)
#     HUONG-DAN-NHAP.txt
#  Nhap cong-cu\CHUYEN-MAY-1-XUAT.bat (khong chay truc tiep file nay)
# =====================================================================
$ErrorActionPreference = 'Stop'
$Here = $PSScriptRoot
$Root = Split-Path (Split-Path $Here -Parent) -Parent

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  CHUYEN MAY - BUOC 1: XUAT GOI DU LIEU (MAY CU)" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $Root 'backend\.env'))) { Write-Host "Khong thay backend\.env - may nay chua cai app?" -ForegroundColor Red; exit 1 }

$def = 'D:\CHUYEN-MAY-AMACCAO-FLOW'
$dir = Read-Host "Thu muc luu goi (Enter = $def, co the la o USB vd E:\CHUYEN-MAY)"
if ([string]::IsNullOrWhiteSpace($dir)) { $dir = $def }
New-Item -ItemType Directory -Force -Path $dir | Out-Null

Write-Host ""
Write-Host "Nen TAT app truoc khi xuat de du lieu khong bi thay doi giua chung." -ForegroundColor Yellow
Write-Host "(Dong cua so CHAY-APP, hoac neu dang chay nen thi bo qua - van xuat duoc.)" -ForegroundColor Yellow
Read-Host "Bam Enter de bat dau xuat"

& (Join-Path $Here 'sao-luu.ps1') -BackupDir $dir -KeepDays 36500
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { Write-Host "Xuat loi - xem thong bao ben tren." -ForegroundColor Red; exit 1 }
$pkg = Get-ChildItem $dir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'database.dump') } | Sort-Object Name -Descending | Select-Object -First 1
if (-not $pkg) { Write-Host "Khong tao duoc goi." -ForegroundColor Red; exit 1 }

$guide = @"
HUONG DAN NHAP SANG MAY MOI - AMACCAO FLOW
==========================================
Goi nay tao luc: $($pkg.Name) tren may $env:COMPUTERNAME

CANH BAO: source.zip co file backend\.env chua KHOA BI MAT (JWT_SECRET, mat khau CSDL...).
Giu goi nay can than, khong gui qua chat/email cong khai. Nhap xong nen xoa ban sao tren USB.

Tren MAY MOI:
 1. Cai PostgreSQL 16 (https://www.postgresql.org/download/windows/) - nho mat khau user postgres.
    Node.js se duoc CHAY-APP tu cai neu chua co.
 2. Giai nen source.zip vao thu muc muon dat app, vd D:\AMACCAO-FLOW
    (hoac git clone tu GitHub, roi chep goi nay sang may).
 3. Chay cong-cu\CHUYEN-MAY-2-NHAP.bat trong thu muc vua giai nen, chi den thu muc goi nay:
      $($pkg.FullName)
 4. Chay CHAY-APP.bat o thu muc goc. Mo http://localhost:4000 kiem tra.
 5. (Tuy chon) cong-cu\CAI-TU-KHOI-DONG.bat, cong-cu\DAT-LICH-SAO-LUU.bat (chuot phai -> Run as administrator).
 6. Cloudflare Tunnel (flow.betongchauau.vn): xem docs\CHUYEN-MAY-CHU.md muc "Ten mien".
"@
[IO.File]::WriteAllText((Join-Path $pkg.FullName 'HUONG-DAN-NHAP.txt'), $guide, (New-Object Text.UTF8Encoding $true))

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  XONG. Goi chuyen may: $($pkg.FullName)" -ForegroundColor Green
Get-ChildItem $pkg.FullName | ForEach-Object { Write-Host ("    {0,-22} {1,8:N1} MB" -f $_.Name, ($_.Length / 1MB)) }
Write-Host "  Chep ca thu muc nay sang may moi, doc HUONG-DAN-NHAP.txt" -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green
Start-Process explorer.exe $pkg.FullName
