@echo off
chcp 65001 >nul
cd /d "%~dp0"
netstat -ano | findstr /R /C:":4173 .*LISTENING" >nul
if %errorlevel%==0 (
  start "" "http://127.0.0.1:4173"
  exit /b
)
start "" "http://127.0.0.1:4173"
"D:\软件安装点\nodejs\node.exe" server.mjs
