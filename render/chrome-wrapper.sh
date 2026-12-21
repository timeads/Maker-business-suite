#!/bin/sh
# What the pipeline runs as "Chrome" inside the worker image (CHROME_PATH).
#
#   CHROME_BIN                 the real chrome-headless-shell
#   CHROME_SANDBOX=1           keep Chrome's own sandbox (needs the seccomp profile in seccomp/chrome.json)
#   CONTENTSKILLS_EGRESS_PROXY the worker's filtering proxy: pages reach public sites only
set -e
# The flags are split on spaces below and nothing else: no file-name matching on "[::1]".
set -f
flags="--disable-dev-shm-usage"
[ "$CHROME_SANDBOX" = "1" ] || flags="$flags --no-sandbox"
# Chrome sends two kinds of address direct whatever proxy it is given: this machine's own (loopback) and link-local
# ones (169.254.0.0/16, where cloud metadata services answer). "<-loopback>" takes both exceptions away; this
# machine's own names are then listed one by one, so the pipeline's local page server is still reached direct and
# a link-local address goes to the proxy, which refuses it.
[ -z "$CONTENTSKILLS_EGRESS_PROXY" ] || flags="$flags --proxy-server=$CONTENTSKILLS_EGRESS_PROXY --proxy-bypass-list=<-loopback>;127.0.0.1;localhost;[::1]"
# shellcheck disable=SC2086
exec "$CHROME_BIN" $flags "$@"
