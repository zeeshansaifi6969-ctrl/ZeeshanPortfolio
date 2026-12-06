@echo off
title Zeeshan Video Editor Portfolio Server
echo =======================================================
echo Starting Zeeshan Video Editor Portfolio...
echo =======================================================
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
node server.js
pause
