@echo off
setlocal
title Resume Builder health check
rem Runs the app's own setup check: Node version, dependencies, MCP bundle, provider keys,
rem data folder and port. It reports how many providers were found and never prints a key.
cd /d "C:\repos\resume-builder" 2>nul
if errorlevel 1 (
  echo The Resume Builder folder was not found.
  pause
  exit /b 1
)
call npm run doctor
echo.
pause
