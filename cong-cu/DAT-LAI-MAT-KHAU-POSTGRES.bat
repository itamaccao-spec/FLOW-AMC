@echo off
rem Tu xin quyen Administrator roi chay script dat lai mat khau
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File \"%ROOT%\scripts\windows\dat-lai-mat-khau-postgres.ps1\"'"
