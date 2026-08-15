#!/bin/zsh
set -euo pipefail
TOOLS_DIR=${0:A:h}
URL=${TRAILER_URL:-http://127.0.0.1:4173/}

if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then
  print -u2 'ffmpeg and ffprobe are required.'
  exit 1
fi
if ! curl -fsS "$URL" >/dev/null; then
  print -u2 "Bumbá Rush is not reachable at $URL"
  print -u2 'Start it from the repository root with:'
  print -u2 '  npm run dev -- --host 127.0.0.1 --port 4173'
  exit 1
fi

cd "$TOOLS_DIR"
npm install
node make-overlays.mjs
node capture.mjs
zsh encode-short.sh
zsh encode-30s.sh

print 'Created:'
ls -lh "$TOOLS_DIR/../bumba-rush-trailer.mp4" "$TOOLS_DIR/../bumba-rush-trailer-30s.mp4"
