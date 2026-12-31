@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul || goto missing
node.exe server\install-bridge.js %*
set "result=%errorlevel%"
popd
echo 按任意键关闭窗口。
pause >nul
exit /b %result%

:missing
echo 请先安装 Node.js 22.15 或更高版本，然后重试。
popd
echo 按任意键关闭窗口。
pause >nul
exit /b 1
