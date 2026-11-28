@echo off
chcp 65001 >nul
title AMACCAO FLOW
cd /d "%~dp0"
if exist "%~dp0.chay-nen" (
  net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\cai-dat-va-chay.ps1"
echo.
pause
