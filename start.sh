#!/bin/sh
set -eu
cd "$(dirname "$0")"
URL=http://127.0.0.1:4173/
if [ "${1:-}" = "--no-open" ]; then
    shift
elif [ "$#" = 0 ] && command -v open >/dev/null && [ "$(uname)" = Darwin ]; then
    ready() { curl --fail --silent --max-time 1 "${URL}api/health" | grep -Eq '"app": *"omni"'; }
    if ready; then open "$URL"; exit 0; fi
    (for i in $(seq 1 40); do
        sleep 0.1
        if ready; then open "$URL"; exit; fi
    done) &
fi
exec /usr/bin/env python3 server.py "$@"
