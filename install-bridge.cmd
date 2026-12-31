@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
set "node=%~dp0runtime\node.exe"
if exist "%node%" goto run
where.exe node.exe >nul 2>nul || goto missing
set "node=node.exe"

:run
"%node%" server\install-bridge.js %*
set "result=%errorlevel%"
popd
if "%result%"=="0" echo 卸载可运行 install-bridge.cmd --remove，撤销上次插件变更可运行 install-bridge.cmd --rollback。
echo 按任意键关闭窗口。
pause >nul
exit /b %result%

:missing
echo 请使用完整的汐屿桌面发行包，或先安装 Node.js 22.15 或更高版本。
popd
echo 按任意键关闭窗口。
pause >nul
exit /b 1
