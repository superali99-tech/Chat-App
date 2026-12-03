#!/bin/sh
# Creates infra/.env for docker compose with random secrets (existing values are kept).
#   ./setup.sh                          local trial on http://localhost:8080
#   ./setup.sh chat.example.com         public server with HTTPS (then: docker compose --profile tls up -d)
set -eu
cd "$(dirname "$0")"

rand() { openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

[ -f .env ] || cp .env.example .env

set_var() { # set_var NAME VALUE – replaces an empty or missing assignment only unless FORCE=1
  name=$1 value=$2
  current=$(sed -n "s/^$name=//p" .env | tail -n 1)
  if [ -n "$current" ] && [ "${FORCE:-0}" != 1 ]; then return; fi
  if grep -q "^$name=" .env; then
    tmp=$(mktemp)
    awk -v n="$name" -v v="$value" 'BEGIN{FS=OFS="="} $1==n{print n "=" v; next} {print}' .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
  else
    printf '%s=%s\n' "$name" "$value" >> .env
  fi
}

for v in POSTGRES_PASSWORD JWT_SECRET OTP_PEPPER TURN_SECRET; do set_var "$v" "$(rand)"; done

if [ $# -ge 1 ]; then
  domain=$1
  FORCE=1 set_var DOMAIN "$domain"
  FORCE=1 set_var PUBLIC_URL "https://$domain"
fi
chmod 600 .env

echo "infra/.env ist bereit."
if [ $# -ge 1 ]; then
  echo "Start:  docker compose --profile tls up -d --build      (HTTPS für $1)"
  echo "TURN:   in .env TURN_URLS=turn:$1:3478?transport=udp,turn:$1:3478?transport=tcp setzen,"
  echo "        dann  docker compose --profile tls --profile turn up -d --build"
else
  echo "Start:  docker compose up -d --build   →  http://localhost:8080"
fi
echo "SMS-Codes stehen ohne Twilio im Log:  docker compose logs server | grep SMS"
