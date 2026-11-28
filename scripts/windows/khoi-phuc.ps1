# AMACCAO FLOW - KHOI PHUC CSDL + TEP TAI LEN TU 1 BAN SAO LUU
param([string]$BackupDir = 'D:\BACKUP-AMACCAO-FLOW')
$ErrorActionPreference = 'Stop'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # thu muc goc du an
$Backend = Join-Path $Root 'backend'
$list = Get-ChildItem $BackupDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'database.dump') } | Sort-Object Name -Descending
if (-not $list) { Write-Host "Khong co ban sao luu nao trong $BackupDir"; exit 1 }
Write-Host "Cac ban sao luu (moi nhat o tren):"
for ($i = 0; $i -lt [math]::Min($list.Count, 20); $i++) { Write-Host ("  [{0}] {1}" -f ($i + 1), $list[$i].Name) }
$n = Read-Host "Chon so thu tu ban can khoi phuc"
$b = if ($n -match "^\d+$" -and [int]$n -ge 1) { $list[[int]$n - 1] } else { $null }; if (-not $b) { Write-Host 'Lua chon khong hop le'; exit 1 }
Write-Host ""
Write-Host "CANH BAO: du lieu HIEN TAI se bi THAY bang ban $($b.Name)." -ForegroundColor Yellow
Write-Host "Hay TAT cua so app (CHAY-APP) truoc khi tiep tuc." -ForegroundColor Yellow
if ((Read-Host "Go CO de xac nhan") -ne 'CO') { Write-Host 'Da huy'; exit 0 }

# Sao luu nhanh hien trang truoc khi ghi de (phong khi chon nham)
& (Join-Path $PSScriptRoot 'sao-luu.ps1') -BackupDir (Join-Path $BackupDir 'truoc-khi-khoi-phuc') -KeepDays 365

$envLine = (Get-Content (Join-Path $Backend '.env') | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1)
$null = $envLine -match '^DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]*)@([^:/]+):?(\d*)/([^?\s]+)'
$dbUser = $Matches[1]; $env:PGPASSWORD = [uri]::UnescapeDataString($Matches[2]); $dbHost = $Matches[3]
$dbPort = if ($Matches[4]) { $Matches[4] } else { '5432' }; $dbName = $Matches[5]
$pgRestore = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_restore.exe' | Sort-Object FullName -Descending | Select-Object -First 1).FullName
& $pgRestore -h $dbHost -p $dbPort -U $dbUser -d $dbName --clean --if-exists --no-owner (Join-Path $b.FullName 'database.dump')
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
Write-Host "Da khoi phuc CSDL (ma thoat $LASTEXITCODE - canh bao nho co the bo qua)"

$upz = Join-Path $b.FullName 'uploads.zip'
if (Test-Path $upz) { Expand-Archive $upz -DestinationPath (Join-Path $Backend 'uploads') -Force; Write-Host "Da khoi phuc tep tai len" }
Write-Host "XONG. Chay lai CHAY-APP.bat." -ForegroundColor Green
