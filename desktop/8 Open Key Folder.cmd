@echo off
setlocal
rem Opens the folder that holds provider-keys.json in File Explorer.
rem It only opens the folder; it never reads or shows the keys.
rem The location mirrors src/lib/ai/keys.ts: PROVIDER_KEYS_PATH if set, else the documented default.
set "KEYDIR=%USERPROFILE%\Documents\AI APIKeys"
if defined PROVIDER_KEYS_PATH set "KEYDIR=%PROVIDER_KEYS_PATH%\.."

if not exist "%KEYDIR%" (
  echo The key folder was not found: %KEYDIR%
  echo Create it and put provider-keys.json there, or set PROVIDER_KEYS_PATH.
  pause
  exit /b 1
)
start "" explorer "%KEYDIR%"
