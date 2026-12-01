@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   ThreeTool - 3D Scene Editor
echo ============================================
echo.

set "PORT=4173"

rem ===== Layer 1: Node.js =====
where node >nul 2>nul
if errorlevel 1 goto :try_powershell
echo [1/3] Node.js found ^>^> starting...
node "%~dp0local-server.mjs" --open
set "NODE_EXIT=%errorlevel%"
if "%NODE_EXIT%"=="2" goto :reused
if "%NODE_EXIT%"=="0" goto :stopped
echo Node could not start; trying PowerShell...

rem ===== Layer 2: PowerShell (built into Windows) =====
:try_powershell
echo [2/3] PowerShell fallback...
echo Keep this window open to keep the server running.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-server.ps1" -Root "%~dp0" -Port %PORT% -MaxPort 4183
set "PS_EXIT=%errorlevel%"
if "%PS_EXIT%"=="0" goto :stopped

rem ===== Layer 3: Python, only if it is a real installation =====
where python >nul 2>nul
if errorlevel 1 goto :failed
python -c "import sys" >nul 2>nul
if errorlevel 1 goto :failed
echo [3/3] Python fallback on port %PORT%...
start "ThreeTool Server" python -m http.server %PORT% --bind 127.0.0.1 --directory "%~dp0"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:%PORT%/"
goto :stopped

:reused
echo.
echo ============================================
echo   Existing editor service is already running.
echo   Browser opened. You can close this window;
echo   the original service will keep running.
echo ============================================
pause
endlocal
exit /b 0

:failed
echo.
echo ============================================
echo   Could not start the local server.
echo   Install Node.js or run start-local.ps1.
echo ============================================
pause
endlocal
exit /b 1

:stopped
echo.
echo ============================================
echo   Server stopped.
echo ============================================
pause
endlocal
