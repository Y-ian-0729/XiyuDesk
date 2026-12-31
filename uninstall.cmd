@echo off
setlocal DisableDelayedExpansion
set "SETUP=%~dp0windows\setup.ps1"
cd /d "%SystemRoot%" || exit /b 1
(
    "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%SETUP%" -Action Uninstall
    if errorlevel 1 (
        pause
        exit /b 1
    )
    pause
    exit /b 0
)
