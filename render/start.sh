#!/bin/sh
# Starts the render service: a virtual screen for the pipeline, Chrome's own
# sandbox if this machine allows it (it did on Railway), then the server.
set -e
export CHROME_BIN="${CHROME_BIN:-$(cat /home/worker/chrome-bin)}"
Xvfb :99 -screen 0 1280x1024x24 -nolisten tcp >/dev/null 2>&1 &
export DISPLAY=:99
if timeout 60 "$CHROME_BIN" --headless --disable-dev-shm-usage --dump-dom 'data:text/html,<p>sandbox-ok</p>' 2>/dev/null | grep -q sandbox-ok; then
  export CHROME_SANDBOX=1
  echo "render: Chrome runs with its own sandbox"
else
  # Without it, every page the pipeline draws is still our own local files.
  export CHROME_SANDBOX=0
  echo "render: Chrome's sandbox isn't available on this machine; running without it"
fi
exec node /home/worker/render/server.mjs
