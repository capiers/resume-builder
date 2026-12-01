@echo off
setlocal
title Resume Builder tests
rem Runs the whole test suite. This can take a couple of minutes.
rem Stop Resume Builder first if a test needs its port.
cd /d "C:\repos\resume-builder" 2>nul
if errorlevel 1 (
  echo The Resume Builder folder was not found.
  pause
  exit /b 1
)
call npm test
echo.
echo Finished with exit code %errorlevel%.
pause
