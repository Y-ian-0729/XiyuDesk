@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "%~dp0XiyuDesk.exe" (
    start "" "%~dp0XiyuDesk.exe"
    popd
    exit /b 0
)
where.exe node.exe >nul 2>nul
if errorlevel 1 (
    echo XiyuDesk requires Node.js 22.15 or later.
    goto fail
)
where.exe dotnet.exe >nul 2>nul
if errorlevel 1 (
    echo Install the .NET 10 SDK to run the source.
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
