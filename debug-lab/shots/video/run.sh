#!/bin/bash
# App Preview videos: fake HOMEs → fixtures → the App on the mock → frames → captions/end card → H.264.
# debug-lab/shots/video/run.sh <out dir> [forms]   (repo root as cwd)
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; FORMS="${2:-phone ipad}"
L=debug-lab/shots
for d in mac server windows; do mkdir -p "$L/h-$d"; done
"$L/make-repo.sh" "$PWD/$L/h-mac" > /dev/null
for lang in en zh; do
  c=content.json; [ $lang = zh ] && c=content-zh.json
  for d in mac server windows; do CONTENT=./$c HOME="$PWD/$L/h-$d" node "$L/gen.mjs" $d "$L/fx-$d-$lang.json" > /dev/null; done
  node "$L/build.mjs" $lang
done
export PORT=${PORT:-5196}
(npx vite --port $PORT --strictPort > "$OUT/vite.log" 2>&1 &)
(cd "$L" && PORT=$((PORT+1)) HOME="$PWD/h-mac" node live.mjs > "$OUT/live.log" 2>&1 &)
for i in $(seq 60); do curl -sf http://localhost:$PORT/_shots/data-en.json > /dev/null && break; sleep 1; done
cd "$L/video"
for form in $FORMS; do for lang in en zh; do
  px=886x1920; [ $form = ipad ] && px=1200x1600
  F="$OUT/frames-$lang-$form"; rm -rf "$F"
  node record.cjs $lang $form "$F"
  node compose.cjs $lang $form "$F" "$OUT/preview-$lang-$px.mp4"
  rm -rf "$F"
done; done
