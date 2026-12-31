@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
set "XIYU_TUTOR_API_KEY="
set "DEEPSEEK_API_KEY="
set "node=%~dp0runtime\node.exe"
if exist "%node%" goto run
where.exe node.exe >nul 2>nul || goto missing
set "node=node.exe"
if exist "adapters\kmp\build.js" "%node%" adapters\kmp\build.js || goto missing

:run
"%node%" server\install-bridge.js --kmp %*
set "result=%errorlevel%"
popd
echo 若需卸载，请运行 install-kmp.cmd --remove。回滚上次变更请运行 install-kmp.cmd --rollback。
echo 按任意键关闭窗口。
pause >nul
exit /b %result%

:missing
popd
echo 请完整解压汐屿桌面包，源码版需安装 Node.js 22.15 或更高版本。
pause >nul
exit /b 1
