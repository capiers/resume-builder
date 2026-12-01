@echo off
setlocal
title Resume Builder - keep this window open (closing it stops the app)
rem Launches Resume Builder from the latest main, then opens it in your browser.
rem If the clone is on another branch you are asked whether to switch to main or launch that branch as it is.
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
for /f "delims=" %%b in ('git branch --show-current') do set "BRANCH=%%b"
if /i "%BRANCH%"=="main" goto update

echo.
echo This clone is on branch "%BRANCH%", not main.
choice /c MC /n /m "Press M to switch to main and launch, or C to launch this branch as it is: "
if errorlevel 2 goto launch
git checkout main
if errorlevel 1 (
  echo.
  echo Could not switch to main. You may have uncommitted changes. Launching the current branch instead.
  goto launch
)

:update
echo.
echo Updating to the latest main...
call git pull --ff-only
if errorlevel 1 echo Could not fast-forward. Launching what is in this folder.

:launch
rem Wait for the server to answer, then open the browser. The port comes from the app's own
rem record when it moved, and is trusted only if it answers as Resume Builder.
for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_port.ps1" "%REPO%" "%PORT%"') do set "ACTUAL=%%p"
start "" /b powershell -NoProfile -Command "Start-Sleep 4; for($i=0;$i -lt 60;$i++){try{$h=Invoke-RestMethod http://127.0.0.1:%ACTUAL%/api/health -TimeoutSec 2; if($h.app -eq 'resume-builder'){Start-Process ('http://127.0.0.1:' + %ACTUAL%); break}}catch{}; Start-Sleep 1}"
echo.
echo Starting Resume Builder at http://127.0.0.1:%PORT% ...
echo First start can take a minute while Next.js compiles.
echo.
call npm run dev -- -p %PORT%
echo.
echo Resume Builder has stopped.
pause
