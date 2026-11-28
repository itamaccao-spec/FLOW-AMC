# =====================================================================
#  AMACCAO FLOW - DAY MA NGUON LEN GITHUB (kho RIENG TU)
#  Lan dau: cai Git (neu chua co), tao kho git, gan dia chi kho GitHub, day len.
#  Cac lan sau: ghi lai thay doi (commit) va day len.
#  Dang nhap GitHub: cua so trinh duyet cua Git tu mo, anh tu dang nhap.
#  KHONG BAO GIO day backend\.env, uploads, logs (da chan trong .gitignore).
#  Nhap cong-cu\DAY-LEN-GITHUB.bat (khong chay truc tiep file nay)
# =====================================================================
$ErrorActionPreference = 'Continue'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
Set-Location $Root
function Ok($t) { Write-Host "    [OK] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "    [!] $t" -ForegroundColor Yellow }
function Fail($t) { Write-Host ""; Write-Host "    [LOI] $t" -ForegroundColor Red; exit 1 }
function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }

# ---------- 1. Git ----------
Step "Kiem tra Git"
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Warn "Chua co Git - dang cai bang winget (co the hien hop thoai xin quyen, bam Yes)..."
  winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail "Da cai Git nhung chua nhan. Dong cua so nay va chay lai." }
}
Ok (git --version)
# ten/email ghi vao lich su thay doi
if (-not (git config --global user.name)) { git config --global user.name (Read-Host "    Ten hien thi trong lich su (vd Henry)") }
if (-not (git config --global user.email)) { git config --global user.email (Read-Host "    Email tai khoan GitHub") }
git config --global core.autocrlf true

# ---------- 2. Kho git ----------
if (-not (Test-Path (Join-Path $Root '.git'))) {
  Step "Tao kho git"
  git init -b main | Out-Null
  Ok "Da tao kho git"
}
$safe = $Root -replace '\\', '/'
if (-not (git config --global --get-all safe.directory | Where-Object { $_ -eq $safe })) { git config --global --add safe.directory $safe }

# ---------- 3. Chan file bi mat ----------
Step "Kiem tra file bi mat khong bi dua len"
foreach ($f in @('backend/.env', 'backend/uploads/x', 'logs/x', 'backend/node_modules/x')) {
  git check-ignore -q $f
  if ($LASTEXITCODE -ne 0) { Fail ".gitignore khong chan '$f' - dung lai de an toan. Gui anh chup man hinh cho ho tro." }
}
$leak = git ls-files | Where-Object { $_ -match '(^|/)\.env$' }
if ($leak) { git rm --cached -q $leak; Warn "Da go file .env khoi kho (van giu tren may)" }
Ok "backend\.env, uploads, logs, node_modules khong bi dua len"

# ---------- 4. Ghi lai thay doi ----------
Step "Ghi lai thay doi"
git add -A
$changes = git status --porcelain
if ($changes) {
  Write-Host ("    {0} file thay doi" -f @($changes).Count)
  $msg = Read-Host "    Mo ta ngan thay doi (Enter = 'Cap nhat $(Get-Date -Format 'dd/MM/yyyy HH:mm')')"
  if ([string]::IsNullOrWhiteSpace($msg)) { $msg = "Cap nhat $(Get-Date -Format 'dd/MM/yyyy HH:mm')" }
  git commit -q -m $msg
  if ($LASTEXITCODE -ne 0) { Fail "Commit that bai" }
  Ok "Da ghi: $msg"
} else { Ok "Khong co thay doi moi" }

# ---------- 5. Kho GitHub ----------
$remote = (git remote get-url origin 2>$null)
if (-not $remote) {
  Step "Gan kho GitHub (chi lam lan dau)"
  Write-Host "    1. Mo https://github.com/new" -ForegroundColor White
  Write-Host "    2. Repository name: amaccao-flow  -  chon PRIVATE (rieng tu)" -ForegroundColor White
  Write-Host "    3. KHONG tick 'Add a README' / .gitignore / license  ->  Create repository" -ForegroundColor White
  Write-Host "    4. Copy dia chi dang https://github.com/<ten>/amaccao-flow.git" -ForegroundColor White
  Start-Process 'https://github.com/new'
  $remote = (Read-Host "    Dan dia chi kho vao day").Trim()
  if ($remote -notmatch '^https://github\.com/[^/]+/[^/]+?(\.git)?$') { Fail "Dia chi khong dung dang https://github.com/<ten>/<kho>.git" }
  git remote add origin $remote
  Ok "Da gan $remote"
}

# ---------- 6. Day len ----------
Step "Day len GitHub (lan dau se mo trinh duyet de anh dang nhap GitHub)"
git push -u origin main
if ($LASTEXITCODE -ne 0) { Fail "Day len that bai. Kiem tra dang nhap GitHub va kho da tao dung chua (Private, trong)." }
Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  XONG: ma nguon da len $remote" -ForegroundColor Green
Write-Host "  May moi lay ve: git clone $remote" -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green
