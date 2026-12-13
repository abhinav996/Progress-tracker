@echo off
REM Double-click to run Progress Tracker on http://localhost:3000
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get version 22 LTS or newer from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Installing dependencies... & call npm install --no-audit --no-fund)
start "" http://localhost:3000
call npm start
pause
