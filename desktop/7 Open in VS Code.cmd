@echo off
rem Opens the Resume Builder repo in VS Code.
if not exist "C:\repos\resume-builder" (
  echo The Resume Builder folder was not found.
  pause
  exit /b 1
)
call code "C:\repos\resume-builder"
