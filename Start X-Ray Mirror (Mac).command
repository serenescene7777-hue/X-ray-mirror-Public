#!/bin/bash
# X-Ray Mirror local launcher (macOS/Linux). Serves this folder on localhost and opens the app.
cd "$(dirname "$0")"
PORT=8787
while lsof -i :$PORT >/dev/null 2>&1; do PORT=$((PORT+1)); done
URL="http://localhost:$PORT/x-ray-mirror.html"
echo "X-Ray Mirror is running at $URL — close this window to stop."
( sleep 1; open "$URL" 2>/dev/null || xdg-open "$URL" ) &
exec python3 -m http.server $PORT --bind 127.0.0.1
