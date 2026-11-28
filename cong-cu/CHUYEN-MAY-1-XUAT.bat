@echo off
chcp 65001 >nul
title Chuyen may - Buoc 1: XUAT goi du lieu (chay tren MAY CU)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\windows\chuyen-may-xuat.ps1"
echo.
pause
