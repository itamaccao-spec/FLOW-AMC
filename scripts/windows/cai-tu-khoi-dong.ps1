# Dang ky AMACCAO FLOW chay nen khi bat may (Task Scheduler, tai khoan SYSTEM)
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # thu muc goc du an (scripts\windows -> ..\..)
$name = 'AMACCAO FLOW - Chay nen'
if ($Remove) {
  Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src[\\/]index\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Remove-Item (Join-Path $Root '.chay-nen') -Force -ErrorAction SilentlyContinue
  Write-Host "Da go chay nen. App se khong tu bat khi khoi dong may nua." -ForegroundColor Yellow
  exit 0
}
$script = Join-Path $PSScriptRoot 'chay-nen.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" -WorkingDirectory $Root
$trigger = New-ScheduledTaskTrigger -AtStartup
$trigger.Delay = 'PT1M'   # cho mang + PostgreSQL len truoc 1 phut
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Set-Content -Path (Join-Path $Root '.chay-nen') -Value $name
# tat app dang chay o cua so CHAY-APP (neu co) de chuyen sang chay nen
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src[\\/]index\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-ScheduledTask -TaskName $name
Write-Host ""
Write-Host "XONG: AMACCAO FLOW se tu chay nen moi khi bat may (ke ca chua dang nhap Windows)." -ForegroundColor Green
Write-Host "Da khoi dong ngay. Sau ~10 giay vao http://localhost:4000 de kiem tra." -ForegroundColor Green
Write-Host "Log: $(Join-Path $Root 'logs')" -ForegroundColor Green
Write-Host "Cap nhat code: van chay CHAY-APP.bat nhu cu, dong cua so do xong app nen tu chay lai." -ForegroundColor Yellow
