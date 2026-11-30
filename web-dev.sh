#!/bin/sh
# Codex Web full dev (macOS/Linux): ./web-dev.sh
# Guarantees a LIVE backend: auto-builds codex + UI dist, waits for health.
set -e
cd "$(dirname "$0")"

WEB_PORT="${PORT:-21956}"
UI_PORT="${VITE_PORT:-5173}"
UPSTREAM_WS="${CODEX_APP_SERVER_WS:-ws://127.0.0.1:18705}"
CODEX_BIN="codex-rs/target/debug/codex"
DIST_DIR="web/server/dist"
LOG_DIR="log"
mkdir -p "$LOG_DIR"
# 每次重启清空 log/（只删内容，不删目录本身）
rm -rf "$LOG_DIR"/* 2>/dev/null || true

echo "=== Codex Web (full) ==="
# 双击/无参默认 test（vite --mode test，读 .env.test）；`./web-dev.sh dev` 切回普通 dev。
if [ "$1" = "dev" ]; then
  echo "MODE=dev"
else
  export CODEX_VITE_SCRIPT="dev:test"
  echo "MODE=test (vite --mode test, .env.test)"
fi
echo "WEB_PORT=$WEB_PORT UI_PORT=$UI_PORT UPSTREAM_WS=$UPSTREAM_WS"
# gildata 上游（两套网关：AI/模型网关照 GILDATA_AI_BASE_URL，其余照 GILDATA_BASE_URL；
# 已导出则不覆盖；生产用 https://pure.warrenq.com/cloudtest + https://api.gildata.com/aidata-assistant-srv）
: "${GILDATA_BASE_URL:=https://warrenqf1test.gildata.com:8082/cloudtest}"
: "${GILDATA_FRONT_BASE_URL:=https://warrenqf1test.gildata.com:8082}"
: "${GILDATA_AI_BASE_URL:=http://apigwtest.gildata.com:30088/aidata-assistant-srv}"
: "${GILDATA_COMP_AGENT_BASE_URL:=http://apigwtest.gildata.com:30088/aidata-assistant-srv/comp-agent}"
: "${GILDATA_AI_AUTH_STYLE:=raw}"
export GILDATA_BASE_URL GILDATA_FRONT_BASE_URL GILDATA_AI_BASE_URL \
  GILDATA_COMP_AGENT_BASE_URL GILDATA_AI_AUTH_STYLE
echo "GILDATA_BASE_URL=$GILDATA_BASE_URL"
echo "GILDATA_AI_BASE_URL=$GILDATA_AI_BASE_URL"

command -v cargo >/dev/null || { echo "ERROR: cargo not found"; exit 1; }
command -v pnpm >/dev/null || { echo "ERROR: pnpm not found (npm i -g pnpm)"; exit 1; }

echo "[1/5] deps..."
[ -d node_modules ] || pnpm install

echo "[2/5] ensuring sandbox helper (app-server runs via cargo run, auto-rebuilds)..."
# app-server itself runs via cargo run below, no manual codex binary build needed.
if [ ! -x "codex-rs/target/debug/codex-windows-sandbox-setup.exe" ] && [ ! -x "codex-rs/target/debug/codex-windows-sandbox-setup" ]; then
  echo "  sandbox helper missing, building..."
  cargo build --manifest-path codex-rs/Cargo.toml -p codex-windows-sandbox --bins
fi
echo "  helper ok."

echo "[3/5] building web UI dist if missing..."
if [ ! -f "$DIST_DIR/index.html" ]; then
  echo "  dist missing, running pnpm --dir web/ui build..."
  pnpm --dir web/ui build
fi
echo "  dist ok."

echo "[4/5] upstream app-server (cargo run, auto-rebuild)..."
# Remote-control (ChatGPT device loop) is not needed for API-key runs; disable it to avoid 1s retry log spam.
export CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED=1
# 控制台照常显示，另在 log/ 再记录一份
(cargo run --manifest-path codex-rs/Cargo.toml -p codex-cli -- app-server --listen "$UPSTREAM_WS" 2>&1 | tee "$LOG_DIR/app-server.log" &)
  echo "  waiting for upstream :18705 (10s)..."
  ok=0
  for _ in $(seq 1 20); do
    if (echo >/dev/tcp/127.0.0.1/18705) >/dev/null 2>&1; then ok=1; break; fi
    sleep 0.5
  done
  [ "$ok" = "1" ] || echo "WARN: upstream :18705 not accepting TCP yet (see $LOG_DIR/app-server.log)"

echo "[5/5] web/server on $WEB_PORT (single service, --dev auto-spawns vite)..."
# 控制台照常显示，另在 log/ 再记录一份；vite 独立文件由 web-server(dev.rs) 写 log/vite.log
(cargo run --manifest-path web/server/Cargo.toml -- \
  --port "$WEB_PORT" \
  --app-server-ws "$UPSTREAM_WS" --dev 2>&1 | tee "$LOG_DIR/web-server.log" &)
echo "  waiting for /healthz..."
ok=0
for _ in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:$WEB_PORT/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done
[ "$ok" = "1" ] || { echo "ERROR: web/server not ready (see $LOG_DIR/web-server.log)"; exit 1; }

echo "waiting for vite :$UI_PORT (native HMR)..."
ok_vite=0
for _ in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:$UI_PORT/" >/dev/null 2>&1; then ok_vite=1; break; fi
  sleep 0.5
done
[ "$ok_vite" = "1" ] || echo "WARN: vite :$UI_PORT not ready yet (see $LOG_DIR/vite*.log), opening anyway..."
echo "opening browser (frontend direct :$UI_PORT, HMR native)..."
(command -v xdg-open >/dev/null && xdg-open "http://127.0.0.1:$UI_PORT/") 2>/dev/null || (command -v open >/dev/null && open "http://127.0.0.1:$UI_PORT/") 2>/dev/null || true
echo "done. UI: http://127.0.0.1:$UI_PORT/  GATEWAY: http://127.0.0.1:$WEB_PORT/  UPSTREAM: $UPSTREAM_WS"
echo "Live check: header should show green dot, NOT mock/未连接."
wait
