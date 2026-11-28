@echo off
start "" notepad "%~dp0..\logs\chay-nen.log"
for /f "delims=" %%f in ('dir /b /o-d "%~dp0..\logs\app-*.log" 2^>nul') do (start "" notepad "%~dp0..\logs\%%f" & exit /b)
