#!/usr/bin/env bash
set -euo pipefail

export VERDA_WEB_PORT="${PORT:-10000}"
envsubst '${VERDA_WEB_PORT}' < /app/apps/server/deploy/nginx.conf > /etc/nginx/conf.d/verda.conf

HOST=127.0.0.1 PORT=4000 node dist/index.js &
api_pid=$!
nginx -g 'daemon off;' &
web_pid=$!

trap 'kill -TERM "$api_pid" "$web_pid" 2>/dev/null || true' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
wait -n "$api_pid" "$web_pid"
