@echo off
chcp 65001 >nul
cd /d %~dp0
echo Starting local proxy, browser will open http://localhost:8765/
echo Keep this window open. Close it to stop.
py -3 proxy.py 2>nul || python proxy.py
pause
