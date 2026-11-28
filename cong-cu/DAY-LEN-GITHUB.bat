@echo off
chcp 65001 >nul
title Day ma nguon len GitHub
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\windows\day-len-github.ps1"
echo.
pause
