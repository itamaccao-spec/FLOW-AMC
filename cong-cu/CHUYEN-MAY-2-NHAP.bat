@echo off
chcp 65001 >nul
title Chuyen may - Buoc 2: NHAP goi du lieu (chay tren MAY MOI)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\windows\chuyen-may-nhap.ps1"
echo.
pause
