#!/bin/sh
# Runs SearXNG and the search app in one container. SearXNG listens on localhost only.
set -eu

export SEARXNG_SECRET="${SEARXNG_SECRET:-$(head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9')}"
export SEARXNG_BIND_ADDRESS=127.0.0.1
export SEARXNG_PORT=8888
export GRANIAN_HOST=127.0.0.1
export SEARXNG_URL="http://127.0.0.1:${SEARXNG_PORT}"

# restart SearXNG whenever it exits, waiting longer each time it fails quickly
keep_searxng_running() {
  delay=2
  while true; do
    started=$(date +%s)
    ( cd /usr/local/searxng && exec ./entrypoint.sh ) || true
    if [ $(($(date +%s) - started)) -gt 60 ]; then delay=2; fi
    echo "SearXNG stopped, starting it again in ${delay}s" >&2
    sleep "$delay"
    if [ "$delay" -lt 60 ]; then delay=$((delay * 2)); fi
  done
}

keep_searxng_running &
searxng=$!

node server.js &
app=$!

stop() {
  kill "$app" "$searxng" 2>/dev/null || true
  exit 0
}
trap stop TERM INT

# the container exits when the app does, so the host restarts it
wait "$app"
exit 1
