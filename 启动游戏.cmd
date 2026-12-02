@echo off
cd /d "%~dp0"
title 幻界 · 启动器
setlocal

rem 一键启动：双击本文件
rem 1) 清空 ELECTRON_RUN_AS_NODE，否则 electron.exe 会退化成纯 Node，
rem    报 does not provide an export named BrowserWindow
rem 2) 检查 dist 是否落后于源码，落后就先构建，避免看到旧界面
rem 3) 启动 Electron
rem 注意：本文件是 GBK 编码，不要转成 UTF-8，否则中文提示会乱码

set ELECTRON_RUN_AS_NODE=

if not exist "node_modules\electron\dist\electron.exe" (
  echo [错误] 没找到 electron，请先在本目录执行： npm install
  echo.
  pause
  exit /b 1
)

echo 检查前端构建是否需要更新 ...
node scripts\check-dist-fresh.mjs
if errorlevel 1 (
  echo.
  echo [提示] 正在构建前端，约 1 分钟，请稍候 ...
  echo.
  call npm run build
  if errorlevel 1 (
    echo.
    echo [错误] 构建失败，请看上面的报错。
    pause
    exit /b 1
  )
)

echo 正在启动幻界 ...
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
