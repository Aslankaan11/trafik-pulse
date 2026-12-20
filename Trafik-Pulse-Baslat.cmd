@echo off
setlocal
cd /d "%~dp0"
set "ENABLE_CALTRANS=true"
set "PORT=54145"
where node >nul 2>nul
if errorlevel 1 set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 veya ustu gerekli.
  pause
  exit /b 1
)
if not exist "node_modules\express\package.json" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node --env-file-if-exists=.env local-preview.mjs
pause

