@echo off
rem ai-data-agent prod entry (single window, no popups).
rem Delegates to ai-data-agent.exe: it owns codex-app-server + codex-web-server
rem in ONE console with prefixed logs, then opens the browser itself.
rem No `start` popups here, so nothing flashes.
rem Works from repo root (uses dist\prod) or from inside dist\prod.
setlocal
cd /d "%~dp0"
if exist "dist\prod\ai-data-agent.exe" cd dist\prod

if defined PORT (
  set WEB_PORT=%PORT%
) else (
  set WEB_PORT=21956
)
if defined CODEX_APP_SERVER_WS (
  set UPSTREAM_WS=%CODEX_APP_SERVER_WS%
) else (
  set UPSTREAM_WS=ws://127.0.0.1:18705
)
set GILDATA_BASE_URL=https://warrenqf1test.gildata.com:8082/cloudtest
set GILDATA_FRONT_BASE_URL=https://warrenqf1test.gildata.com:8082
set GILDATA_AI_BASE_URL=http://apigwtest.gildata.com:30088/aidata-assistant-srv
set GILDATA_COMP_AGENT_BASE_URL=http://apigwtest.gildata.com:30088/aidata-assistant-srv/comp-agent
set GILDATA_AI_AUTH_STYLE=raw

echo === ai-data-agent prod (single window) ===
echo WEB_PORT=%WEB_PORT% UPSTREAM_WS=%UPSTREAM_WS%
echo GILDATA_BASE_URL=%GILDATA_BASE_URL%

echo [restart] stopping previous instances (if any)...
taskkill /F /IM ai-data-agent.exe >nul 2>&1
taskkill /F /IM WarrenQ.exe >nul 2>&1
taskkill /F /IM codex-web-server.exe >nul 2>&1
taskkill /F /IM codex-app-server.exe >nul 2>&1
for %%T in (%WEB_PORT% 18705) do (
  for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%%T " ^| findstr LISTENING 2^>nul') do (
    echo   port %%T held by PID %%P, killing...
    taskkill /F /PID %%P >nul 2>&1
  )
)
timeout /t 1 /nobreak >nul

if not exist "ai-data-agent.exe" (
  echo ERROR: ai-data-agent.exe not found. Run web-build-prod.bat first.
  pause
  exit /b 1
)
if not exist "codex-app-server.exe" (
  echo ERROR: codex-app-server.exe not found. Run web-build-prod.bat first.
  pause
  exit /b 1
)
if not exist "codex-web-server.exe" (
  echo ERROR: codex-web-server.exe not found. Run web-build-prod.bat first.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo ERROR: dist index.html not found. Run web-build-prod.bat first.
  pause
  exit /b 1
)

echo [run] single window below (app-server + web-server logs, browser opens automatically).
echo   Close this window to stop everything. Or run prod-stop.bat.
rem Remote-control (ChatGPT device loop) is not needed for API-key runs.
rem It also blocks competing host auth under %USERPROFILE%/.codex/auth.json,
rem which would otherwise trigger first-party workspace routing discovery.
set CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED=1
ai-data-agent.exe --port %WEB_PORT% --upstream-ws %UPSTREAM_WS%
endlocal & exit /b %errorlevel%
