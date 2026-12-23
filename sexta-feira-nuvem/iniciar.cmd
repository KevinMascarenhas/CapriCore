@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  for /d %%D in ("%USERPROFILE%\CapriTools\node24\node-*") do set "PATH=%%D;%PATH%"
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 ou mais novo nao foi encontrado.
  pause
  exit /b 1
)
set "FALTA="
if not exist "node_modules\opencode-windows-x64" set "FALTA=1"
if not exist "node_modules\@mediapipe\tasks-vision" set "FALTA=1"
if defined FALTA (
  echo Primeira vez: serao baixados o OpenCode e a biblioteca de maos, uns 420 MB no total.
  choice /c SN /m "Baixar agora"
  if errorlevel 2 exit /b 0
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
if /i "%~1"=="chave" (
  node entrar.mjs
  pause
  exit /b
)
node painel.mjs %*
if errorlevel 1 pause
