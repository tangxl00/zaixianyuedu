@echo off
setlocal
chcp 65001 >nul
title Reader - Account Preview
if exist "%~dp0server\reader.cjs" (
  pushd "%~dp0"
) else (
  pushd "%~dp0.."
)
set "READER_DATA=%CD%\.reader-data"
set "READER_PORT=18765"
set "READER_ORIGIN="
set "NODE_OPTIONS="
set "NODE_PATH="
set "RUNTIME=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%RUNTIME%" set "RUNTIME=node.exe"
"%RUNTIME%" -e "const [m,n]=process.versions.node.split('.').map(Number);if(m<22||m===22&&n<13)process.exit(1);require('node:sqlite')" >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 24，再重新打开本文件。
  popd
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo 缺少读书客户端。请完整解压试用包，或在源码目录构建后再启动。
  popd
  pause
  exit /b 1
)
if /i "%~1"=="--check" (
  echo Reader preview runtime and files are ready.
  popd
  exit /b 0
)
echo 读书账号试用版只在本机运行。试用期间请保留这个窗口，关闭窗口即可停止。
echo 首次启动请自行创建超级管理员，后续使用同一浏览器登录。
"%RUNTIME%" server\reader.cjs --open
if errorlevel 1 (
  echo 启动失败。如已打开试用版，请回到先前的窗口。
  pause
)
popd
endlocal
