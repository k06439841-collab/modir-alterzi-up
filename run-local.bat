@echo off
cd /d "%~dp0"
start "مدير الترزي" http://localhost:8765
py -m http.server 8765
pause
