@echo off
echo ===================================================
echo     CrewCut Adobe CEP Plugin Uninstaller
echo ===================================================
echo.

set "TARGET_DIR=%APPDATA%\Adobe\CEP\extensions\in.crewcut.nle"

if exist "%TARGET_DIR%" (
    echo [*] Removing %TARGET_DIR%...
    rmdir /s /q "%TARGET_DIR%"
    if exist "%TARGET_DIR%" (
        echo.
        echo [ERROR] Could not remove %TARGET_DIR%. Close Premiere Pro / After Effects and retry.
        pause
        exit /b 1
    )
    echo.
    echo [SUCCESS] CrewCut Plugin uninstalled successfully.
) else (
    echo [*] CrewCut Plugin is not installed in %TARGET_DIR%.
)

echo.
pause
