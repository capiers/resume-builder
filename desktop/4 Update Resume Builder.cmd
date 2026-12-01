@echo off
setlocal
title Update Resume Builder
rem Stops the app, then fast-forwards the latest main into the clone. It does not start the app again.
rem The pull needs main checked out, so the clone is switched to main first if it is on another branch.
set "REPO=C:\repos\resume-builder"
set "PORT=4312"

cd /d "%REPO%" 2>nul
if errorlevel 1 (
  echo The Resume Builder folder was not found: %REPO%
  pause
  exit /b 1
)
if exist ".env" for /f "tokens=1,* delims==" %%a in ('findstr /b /i /c:"PORT=" ".env"') do set "PORT=%%b"

set "BRANCH="
set "SWITCHED="
for /f "delims=" %%b in ('git branch --show-current') do set "BRANCH=%%b"
if /i "%BRANCH%"=="main" goto stopapp

if "%BRANCH%"=="" echo This clone is not on a branch, so it is being switched to main...
if not "%BRANCH%"=="" echo This clone is on branch "%BRANCH%", not main, so it is being switched to main...
git checkout main
if errorlevel 1 (
  echo.
  echo Could not switch to main, so nothing was updated.
  echo That usually means uncommitted changes in this clone, or main is already
  echo checked out in another worktree. Commit or set the changes aside, then run this again.
  pause
  exit /b 1
)
set "SWITCHED=%BRANCH%"
if "%BRANCH%"=="" set "SWITCHED=a detached HEAD"
echo Switched to main.

:stopapp
for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_port.ps1" "%REPO%" "%PORT%"') do set "ACTUAL=%%p"
powershell -NoProfile -Command "try{$h=Invoke-RestMethod http://127.0.0.1:%ACTUAL%/api/health -TimeoutSec 3; if($h.app -eq 'resume-builder'){Stop-Process -Id $h.pid -Force; Write-Host 'Stopped the running Resume Builder.'}}catch{}"
echo.
call git pull --ff-only
echo.
if defined SWITCHED echo This clone was on "%SWITCHED%" before the update and is now on main.
echo Dependencies are only needed again if package.json changed - run "8 Install Dependencies" if the app reports a missing package.
pause
