@echo off
chcp 65001 >nul
title Dat lai mat khau AMACCAO FLOW
cd /d "%~dp0..\backend"
set /p TK=Ten dang nhap can dat lai (Enter = admin): 
if "%TK%"=="" set TK=admin
node scripts\reset-password.js %TK%
echo.
pause
