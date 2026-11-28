@echo off
title Go tu khoi dong AMACCAO FLOW
net session >nul 2>&1 || (echo Hay chuot phai file nay - chon "Run as administrator" & pause & exit /b 1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\windows\cai-tu-khoi-dong.ps1" -Remove
pause
