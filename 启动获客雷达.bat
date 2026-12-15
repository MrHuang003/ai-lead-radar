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

rem 校验 Node.js 版本必须 >= 22.19（依赖内置 node:sqlite）
"%NODE_EXE%" -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22||(a===22&&b<19)){console.error('当前 Node.js 版本过低：v'+process.versions.node+'，需要 22.19 以上，请先升级：https://nodejs.org'); process.exit(2)}"
if errorlevel 1 (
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

rem 确保 data 目录存在，用于落盘后台日志
if not exist "data" mkdir "data"

rem 后台无黑框独立常驻启动 server.mjs（优先通过 WMI 脱离当前进程树，关窗口/结束终端都不会连带杀后台）
set "RADAR_DIR=%CD%"
powershell -NoProfile -WindowStyle Hidden -Command "$cmd = '\"' + $env:NODE_EXE + '\" scripts/launch.mjs'; $si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly; $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $env:RADAR_DIR; ProcessStartupInformation = $si }; if ($res.ReturnValue -ne 0) { Start-Process -FilePath $env:NODE_EXE -ArgumentList 'scripts/launch.mjs' -WorkingDirectory $env:RADAR_DIR -WindowStyle Hidden }"

rem 等待 4173 端口就绪后再自动打开浏览器（最多等 15 秒）
powershell -NoProfile -WindowStyle Hidden -Command "$ok=$false; for($i=0;$i -lt 38;$i++){ try{$r=Invoke-WebRequest -Uri 'http://127.0.0.1:4173/api/health' -UseBasicParsing -TimeoutSec 1; if($r.StatusCode -eq 200){ $ok=$true; Start-Process 'http://127.0.0.1:4173'; break } }catch{}; Start-Sleep -Milliseconds 400 }; if(-not $ok){ exit 1 }"
if errorlevel 1 (
  echo 获客雷达后台 15 秒内未启动成功，请查看日志：
  echo   %CD%\data\server.log
  echo   %CD%\data\server.err.log
  pause
  exit /b 1
)
exit /b 0
