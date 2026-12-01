@echo off
setlocal
title Stop Resume Builder
rem Stops the running Resume Builder server.
rem It only stops a process that answers as Resume Builder on its port, so another local app
rem on a nearby port is never touched.
set "REPO=C:\repos\resume-builder"
set "PORT=4312"
if exist "%REPO%\.env" for /f "tokens=1,* delims==" %%a in ('findstr /b /i /c:"PORT=" "%REPO%\.env"') do set "PORT=%%b"

for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_port.ps1" "%REPO%" "%PORT%"') do set "ACTUAL=%%p"
powershell -NoProfile -Command "try{$h=Invoke-RestMethod http://127.0.0.1:%ACTUAL%/api/health -TimeoutSec 3}catch{Write-Host 'Resume Builder is not running.'; exit 0}; if($h.app -ne 'resume-builder'){Write-Host 'Something else is using port %ACTUAL%. Nothing was stopped.'; exit 1}; Stop-Process -Id $h.pid -Force; Write-Host ('Stopped Resume Builder (process ' + $h.pid + ').')"
echo.
pause
