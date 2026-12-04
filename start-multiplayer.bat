@echo off
rem Starts Patthalu for online play: builds the web app, runs the game server and opens an ngrok tunnel.
rem Double-click it, then send friends the https://... link shown in the ngrok window.
setlocal
title Patthalu launcher
cd /d "%~dp0"
set PORT=5173

where npm >nul 2>nul || (
  echo Node.js is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)

rem Find ngrok: on PATH, or where winget installed it.
set "NGROK=ngrok"
where ngrok >nul 2>nul || set "NGROK=%LOCALAPPDATA%\Microsoft\WinGet\Packages\Ngrok.Ngrok_Microsoft.Winget.Source_8wekyb3d8bbwe\ngrok.exe"
if not "%NGROK%"=="ngrok" if not exist "%NGROK%" (
  echo ngrok was not found. Install it with:  winget install Ngrok.Ngrok
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing packages, first run only...
  call npm install || goto :failed
)

echo Building the web app...
call npm run -s ui:build || goto :failed

rem Stop an older game server still holding the port.
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do taskkill /pid %%p /f >nul 2>nul

echo Starting the game server on port %PORT%...
start "Patthalu game server" cmd /k "cd /d "%~dp0" && set PORT=%PORT% && npx tsx server/index.ts"

rem Give the server a moment, then open the tunnel.
timeout /t 4 /nobreak >nul
echo Opening the ngrok tunnel...
start "ngrok tunnel - share the https link" "%NGROK%" http %PORT%

echo.
echo  Done. Two windows are open:
echo    - Patthalu game server  (keep it open while you play)
echo    - ngrok tunnel          (the "Forwarding https://..." line is the link for friends)
echo  You can also play on this computer at http://localhost:%PORT%
echo  To stop: close both windows.
echo.
start "" "http://localhost:%PORT%"
pause
exit /b 0

:failed
echo.
echo Something went wrong above. Fix it and run this file again.
pause
exit /b 1
