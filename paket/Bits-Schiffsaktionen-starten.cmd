@echo off
chcp 65001 >nul
title Bits-Schiffsaktionen (Fenster offen lassen)
cd /d "%~dp0"
if "%~1"=="" (
  "runtime\node.exe" "app\app.js" --oeffnen
) else (
  "runtime\node.exe" "app\app.js" --oeffnen --port %~1
)
echo.
pause