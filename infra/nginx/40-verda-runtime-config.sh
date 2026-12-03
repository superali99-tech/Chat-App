#!/bin/sh
# Writes the runtime configuration of the web app. VERDA_API_URL empty = same origin under /api (this nginx).
set -eu
api=$(printf '%s' "${VERDA_API_URL:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
printf 'window.__VERDA_CONFIG__ = {"apiUrl":"%s"};\n' "$api" > /usr/share/nginx/html/runtime-config.js
