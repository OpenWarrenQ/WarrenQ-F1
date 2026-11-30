@echo off
rem Stop prod services started by prod-start.bat (single-window launcher + servers).
rem Covers the desktop shell too, so a reinstall never hits file-in-use.
taskkill /F /IM ai-data-agent.exe 2>nul
taskkill /F /IM WarrenQ.exe 2>nul
taskkill /F /IM codex-web-server.exe 2>nul
taskkill /F /IM codex-app-server.exe 2>nul
echo Stopped ai-data-agent prod (launcher + desktop + web/app servers, if running).
