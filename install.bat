@echo off
setlocal EnableDelayedExpansion

echo ===================================================
echo     CrewCut Adobe CEP Plugin Installer
echo ===================================================
echo.

:: 1. Enable PlayerDebugMode for CSXS versions 9 to 16
echo [*] Enabling PlayerDebugMode for Adobe CEP (CSXS 9-16)...
for %%V in (9 10 11 12 13 14 15 16) do (
    reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
    if !errorlevel! equ 0 (
        echo     - Enabled PlayerDebugMode for CSXS.%%V
    )
)

:: 2. Target directory in %APPDATA%\Adobe\CEP\extensions\in.crewcut.nle
set "EXT_DIR=%APPDATA%\Adobe\CEP\extensions"
set "TARGET_DIR=%EXT_DIR%\in.crewcut.nle"

echo.
echo [*] Preparing installation directory: %TARGET_DIR%

if not exist "%EXT_DIR%" (
    mkdir "%EXT_DIR%"
    if !errorlevel! neq 0 goto :fail
)

:: Clean previous installation
if exist "%TARGET_DIR%" (
    echo     - Removing existing installation...
    rmdir /s /q "%TARGET_DIR%"
    if !errorlevel! neq 0 goto :fail
)

:: 3. Copy files to destination
mkdir "%TARGET_DIR%"
if errorlevel 1 goto :fail
set "SRC_DIR=%~dp0"

echo.
echo [*] Copying plugin files...

if exist "%SRC_DIR%CSXS" (
    xcopy /e /i /y "%SRC_DIR%CSXS" "%TARGET_DIR%\CSXS" >nul
    if !errorlevel! neq 0 goto :fail
)
if exist "%SRC_DIR%client" (
    xcopy /e /i /y "%SRC_DIR%client" "%TARGET_DIR%\client" >nul
    if !errorlevel! neq 0 goto :fail
)
if exist "%SRC_DIR%host" (
    xcopy /e /i /y "%SRC_DIR%host" "%TARGET_DIR%\host" >nul
    if !errorlevel! neq 0 goto :fail
)
if exist "%SRC_DIR%node_modules" (
    xcopy /e /i /y "%SRC_DIR%node_modules" "%TARGET_DIR%\node_modules" >nul
    if !errorlevel! neq 0 goto :fail
)
if exist "%SRC_DIR%package.json" (
    copy /y "%SRC_DIR%package.json" "%TARGET_DIR%\package.json" >nul
    if !errorlevel! neq 0 goto :fail
)

echo.
echo ===================================================
echo  [SUCCESS] CrewCut Plugin installed successfully!
echo.
echo  Please restart Adobe Premiere Pro or After Effects.
echo  Open it via: Window ^> Extensions ^> CrewCut
echo ===================================================
echo.
pause
exit /b 0

:fail
echo.
echo ===================================================
echo  [ERROR] CrewCut Plugin installation failed!
echo  Close Adobe Premiere Pro / After Effects and retry.
echo ===================================================
echo.
pause
exit /b 1
