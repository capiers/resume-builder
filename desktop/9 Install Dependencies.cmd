@echo off
setlocal
title Resume Builder - install dependencies
rem Runs the repo's own install (npm ci). Use it after a fresh clone, or if the app says a
rem package is missing. This replaces the node_modules folder, so stop Resume Builder first.
rem npm ci also rebuilds mcp/server.mjs via postinstall.
cd /d "C:\repos\resume-builder" 2>nul
if errorlevel 1 (
  echo The Resume Builder folder was not found.
  pause
  exit /b 1
)
echo Stop Resume Builder before continuing.
pause
call npm ci
echo.
if errorlevel 1 (
  echo The install reported a problem. Run "5 Health Check" to see what is missing.
) else (
  echo Dependencies installed.
)
pause
