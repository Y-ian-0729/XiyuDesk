@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul
if errorlevel 1 (
    echo XiyuDesk requires Node.js 22.15 or later.
    goto fail
)
where.exe dotnet.exe >nul 2>nul
if errorlevel 1 (
    echo Install the .NET 8 Desktop Runtime for the ZIP, or the .NET 8 SDK for source.
    goto fail
)
echo Starting XiyuDesk. Close the workbench to stop the local server.
node.exe server\start.js --desktop
if errorlevel 1 goto fail
popd
exit /b 0

:fail
echo For setup instructions, see README.md.
popd
pause
exit /b 1
