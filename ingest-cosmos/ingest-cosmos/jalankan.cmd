@echo off
cd /d "%~dp0"
start "Penerima" cmd /k node subscriber.js
start "Dashboard" cmd /k node server.js
timeout /t 3 >nul
start http://localhost:3000
