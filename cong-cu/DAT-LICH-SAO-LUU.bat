@echo off
title Dat lich sao luu tu dong AMACCAO FLOW
net session >nul 2>&1 || (echo Hay chuot phai file nay - chon "Run as administrator" & pause & exit /b 1)
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
schtasks /Create /F /TN "AMACCAO FLOW - Sao luu hang ngay" /SC DAILY /ST 23:30 /RU SYSTEM /RL HIGHEST /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"%ROOT%\scripts\windows\sao-luu.ps1\""
if errorlevel 1 (echo Loi dat lich) else (echo Da dat lich sao luu luc 23:30 hang ngay. Xem/sua trong Task Scheduler.)
pause
