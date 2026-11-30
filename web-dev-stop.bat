@echo off
rem Stop the processes started by web-dev.bat (single-service version).
taskkill /F /IM codex-web-server.exe 2>nul
taskkill /F /IM codex.exe 2>nul
rem Also kill cargo-run wrappers that keep ports held.
for /f "tokens=2 delims=," %%P in ('tasklist /FI "WINDOWTITLE eq codex-web-server*" /FO CSV /NH 2^>nul') do taskkill /F /PID %%P 2>nul
for /f "tokens=2 delims=," %%P in ('tasklist /FI "WINDOWTITLE eq codex app-server*" /FO CSV /NH 2^>nul') do taskkill /F /PID %%P 2>nul
rem Free the hidden vite dev port (auto-spawned by --dev, default 5173) in case it orphaned.
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":5173 " ^| findstr LISTENING 2^>nul') do taskkill /F /PID %%P >nul 2>&1
echo Stopped web/server (incl. auto-spawned vite) and app-server (if running).
echo Logs kept in log\ (app-server.log, web-server.log, vite.log).
