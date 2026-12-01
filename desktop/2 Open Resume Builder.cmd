@echo off
setlocal
rem Opens Resume Builder in your default browser if it is already running.
rem It never opens another app's address: the port is used only when it answers as Resume Builder.
set "REPO=C:\repos\resume-builder"
set "PORT=4312"
if exist "%REPO%\.env" for /f "tokens=1,* delims==" %%a in ('findstr /b /i /c:"PORT=" "%REPO%\.env"') do set "PORT=%%b"

for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_port.ps1" "%REPO%" "%PORT%"') do set "ACTUAL=%%p"
powershell -NoProfile -Command "try{$h=Invoke-RestMethod http://127.0.0.1:%ACTUAL%/api/health -TimeoutSec 3; if($h.app -ne 'resume-builder'){exit 1}; exit 0}catch{exit 1}"
if errorlevel 1 (
  echo Resume Builder is not running. Use "1 Launch Resume Builder" first.
  pause
  exit /b 1
)
start "" http://127.0.0.1:%ACTUAL%
