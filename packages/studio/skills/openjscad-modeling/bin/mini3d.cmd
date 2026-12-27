@echo off
setlocal
if "%MINI_ENGINE%"=="" (echo mini3d runs inside SAGE.IS mini. MINI_ENGINE is not set. 1>&2 & exit /b 1)
set "BUN_BE_BUN=1"
set "NODE_PATH=%~dp0..\vendor"
"%MINI_ENGINE%" --no-install "%~dp0..\scripts\mini3d.mjs" %*
