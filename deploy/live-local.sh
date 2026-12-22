#!/usr/bin/env bash
set -euo pipefail
# Cloud workspace helper. Node/Java/Go setup from onboarding must already exist.
root=/workspace
mkdir -p "$root/setup/logs"
cd "$root/whiteboard-server"
/workspace/setup/jdk/jdk-21.0.9+10/bin/java -jar build/libs/whiteboard-server-0.1.0.jar --server.port=8090 > "$root/setup/logs/live-server-run.log" 2>&1 &
server_pid=$!
cd "$root/whiteboard-socket"
WHITEBOARD_API_ORIGIN=http://127.0.0.1:8090 PORT=8091 "$root/setup/bin/socket" > "$root/setup/logs/live-socket-run.log" 2>&1 &
socket_pid=$!
cd "$root/whiteboard-mcp"
WHITEBOARD_API_ORIGIN=http://127.0.0.1:8090 WHITEBOARD_LIVE_WS_ORIGIN=ws://127.0.0.1:8091/ws/live/boards PORT=3000 node dist/index.js > "$root/setup/logs/live-mcp-run.log" 2>&1 &
mcp_pid=$!
cd "$root/whiteboard-web"
VITE_REMOTE_MODE=true VITE_API_URL=http://127.0.0.1:8090 VITE_WS_URL=ws://127.0.0.1:8091 node node_modules/vite/bin/vite.js --host 0.0.0.0 --port 5173 --strictPort > "$root/setup/logs/live-web-run.log" 2>&1 &
web_pid=$!
trap 'kill "$web_pid" "$mcp_pid" "$socket_pid" "$server_pid" 2>/dev/null || true' EXIT
wait -n "$server_pid" "$socket_pid" "$mcp_pid" "$web_pid"
