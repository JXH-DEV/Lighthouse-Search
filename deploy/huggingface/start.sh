#!/bin/sh
# Runs SearXNG and the search app in one container. SearXNG listens on localhost only.
set -eu

export SEARXNG_SECRET="${SEARXNG_SECRET:-$(head -c 24 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9')}"
export SEARXNG_BIND_ADDRESS=127.0.0.1
export SEARXNG_PORT=8888
export GRANIAN_HOST=127.0.0.1
export SEARXNG_URL="http://127.0.0.1:${SEARXNG_PORT}"

( cd /usr/local/searxng && exec ./entrypoint.sh ) &
searxng=$!

node server.js &
app=$!

stop() {
  kill "$app" "$searxng" 2>/dev/null || true
  exit 0
}
trap stop TERM INT

# The app is the service. If SearXNG stops, web sources report an error and the rest keep working.
while kill -0 "$app" 2>/dev/null; do
  if ! kill -0 "$searxng" 2>/dev/null; then
    echo "SearXNG stopped, web sources are unavailable" >&2
    searxng=$app
  fi
  sleep 5
done
exit 1
