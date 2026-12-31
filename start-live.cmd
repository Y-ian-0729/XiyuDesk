@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
if exist "%~dp0runtime\node.exe" (
    set "PATH=%~dp0runtime;%~dp0runtime\dotnet;%PATH%"
    set "DOTNET_ROOT=%~dp0runtime\dotnet"
    set "DOTNET_ROOT_X64=%~dp0runtime\dotnet"
)
where.exe node.exe >nul 2>nul || goto fail
where.exe dotnet.exe >nul 2>nul || goto fail
echo XiyuDesk Live - only messages you send in live projects will use the paid DeepSeek API.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; if (-not $env:DEEPSEEK_API_KEY) { $key=Read-Host 'DeepSeek API Key (hidden, this session only)' -AsSecureString; $env:DEEPSEEK_API_KEY=[System.Net.NetworkCredential]::new('', $key).Password; $key.Dispose() }; node.exe server\start.js --desktop --live; exit $LASTEXITCODE"
if errorlevel 1 goto fail
popd
exit /b 0

:fail
echo See README.md for Node.js, .NET and DSH setup instructions.
popd
pause
exit /b 1
