# ============================================================
#  AMACCAO FLOW - SAO LUU DU LIEU + MA NGUON
#  Moi lan chay tao 1 thu muc: <BackupDir>\yyyy-MM-dd_HHmm\
#     database.dump   : toan bo CSDL (pg_dump, khoi phuc bang KHOI-PHUC.bat)
#     uploads.zip     : anh/video/tep dinh kem (bang tin, chat)
#     source.zip      : ma nguon (khong gom node_modules) + .env
#  Tu xoa ban sao luu cu hon $KeepDays ngay.
# ============================================================
param([string]$BackupDir = 'D:\BACKUP-AMACCAO-FLOW', [int]$KeepDays = 30,
      [string]$CopyTo = '')   # vd 'E:\BACKUP-AMACCAO-FLOW' hoac '\\NAS\backup\amaccao-flow' (ban sao thu 2)

$ErrorActionPreference = 'Stop'
$App = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # thu muc goc du an
$Backend = Join-Path $App 'backend'
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$dest = Join-Path $BackupDir $stamp
New-Item -ItemType Directory -Force -Path $dest | Out-Null
$log = Join-Path $BackupDir 'nhat-ky-sao-luu.txt'
function Log($m) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m"; Write-Host $l; Add-Content -Path $log -Value $l -Encoding UTF8 }

try {
  # ---- 1. CSDL ----
  $envLine = (Get-Content (Join-Path $Backend '.env') | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1)
  if ($envLine -notmatch '^DATABASE_URL=postgres(?:ql)?://([^:]+):([^@]*)@([^:/]+):?(\d*)/([^?\s]+)') { throw 'Khong doc duoc DATABASE_URL trong backend\.env' }
  $dbUser = $Matches[1]; $dbPass = [uri]::UnescapeDataString($Matches[2]); $dbHost = $Matches[3]
  $dbPort = if ($Matches[4]) { $Matches[4] } else { '5432' }; $dbName = $Matches[5]
  $pgDump = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $pgDump) { throw 'Khong tim thay pg_dump.exe (PostgreSQL)' }
  $env:PGPASSWORD = $dbPass
  & $pgDump.FullName -h $dbHost -p $dbPort -U $dbUser -F c -Z 6 -f (Join-Path $dest 'database.dump') $dbName
  if ($LASTEXITCODE -ne 0) { throw "pg_dump loi (ma $LASTEXITCODE)" }
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Log "CSDL '$dbName' -> database.dump ($([math]::Round((Get-Item (Join-Path $dest 'database.dump')).Length/1MB,2)) MB)"

  # ---- 2. Tep tai len ----
  $up = Join-Path $Backend 'uploads'
  if ((Test-Path $up) -and (Get-ChildItem $up -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1)) {
    Compress-Archive -Path (Join-Path $up '*') -DestinationPath (Join-Path $dest 'uploads.zip') -CompressionLevel Fastest
    Log "Tep tai len -> uploads.zip"
  } else { Log "Chua co tep tai len" }

  # ---- 3. Ma nguon (bo node_modules, dist) ----
  $tmp = Join-Path $env:TEMP "amc-src-$stamp"
  $skip = '\\(node_modules|dist|\.git|uploads|logs)(\\|$)|^\\backend\\public(\\|$)'
  Get-ChildItem $App -Recurse -File -Force | Where-Object { $_.FullName.Substring($App.Length) -notmatch $skip } | ForEach-Object {
    $rel = $_.FullName.Substring($App.Length + 1)
    $t = Join-Path $tmp $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $t) | Out-Null
    Copy-Item $_.FullName $t
  }
  Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath (Join-Path $dest 'source.zip') -CompressionLevel Optimal
  Remove-Item $tmp -Recurse -Force
  Log "Ma nguon -> source.zip ($([math]::Round((Get-Item (Join-Path $dest 'source.zip')).Length/1MB,2)) MB)"

  # ---- 4. Ban sao thu 2 ----
  if ($CopyTo) {
    New-Item -ItemType Directory -Force -Path $CopyTo | Out-Null
    Copy-Item $dest (Join-Path $CopyTo $stamp) -Recurse -Force
    Get-ChildItem $CopyTo -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}_\d{4}$' -and $_.CreationTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item -Recurse -Force
    Log "Da chep ban sao sang $CopyTo"
  }

  # ---- 5. Xoa ban cu ----
  $old = Get-ChildItem $BackupDir -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}_\d{4}$' -and $_.CreationTime -lt (Get-Date).AddDays(-$KeepDays) }
  $old | Remove-Item -Recurse -Force
  Log "XONG -> $dest  (da xoa $(@($old).Count) ban cu hon $KeepDays ngay)"
} catch {
  Log "LOI: $($_.Exception.Message)"
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  exit 1
}
