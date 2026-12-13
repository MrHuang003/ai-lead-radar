@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem 已经在跑：直接打开网页
netstat -ano | findstr /R /C:":4173 .*LISTENING" >nul
if %errorlevel%==0 (
  start "" "http://127.0.0.1:4173"
  exit /b
)

rem 找 node：先用系统 PATH 里的，找不到再试常见安装位置
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
  echo 没找到 Node.js，请先安装 Node.js 22.19 以上：https://nodejs.org
  pause
  exit /b 1
)

rem 第一次运行：自动装依赖
if not exist "node_modules\express" (
  echo 第一次运行，正在安装依赖，大约一分钟……
  for %%d in ("%NODE_EXE%") do set "NODE_DIR=%%~dpd"
  call "%NODE_DIR%npm.cmd" install --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，检查网络后重试。
    pause
    exit /b 1
  )
)

rem 后台等端口就绪后再自动打开浏览器，避免首次闪出无法访问
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 30;$i++){try{$r=Invoke-WebRequest -Uri 'http://127.0.0.1:4173/api/health' -UseBasicParsing -TimeoutSec 1;if($r.StatusCode -eq 200){Start-Process 'http://127.0.0.1:4173';break}}catch{};Start-Sleep -Milliseconds 400}"
"%NODE_EXE%" server.mjs
