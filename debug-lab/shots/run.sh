#!/bin/bash
# Renders every App Store frame on this machine: fake HOMEs → fixtures → the real App on the mock → frames.
# run.sh <out dir>   (repo root as cwd; BROWSER=webkit on macOS)
set -euo pipefail
OUT="$1"; mkdir -p "$OUT"
L=debug-lab/shots
for d in mac server windows; do mkdir -p "$L/h-$d"; done
"$L/make-repo.sh" "$PWD/$L/h-mac"
for lang in en zh; do
  c=content.json; [ $lang = zh ] && c=content-zh.json
  for d in mac server windows; do CONTENT=./$c HOME="$PWD/$L/h-$d" node "$L/gen.mjs" $d "$L/fx-$d-$lang.json" > /dev/null; done
  node "$L/build.mjs" $lang
done
export PORT=${PORT:-5180}
(npx vite --port $PORT --strictPort > "$OUT/vite.log" 2>&1 &)
(cd "$L" && PORT=$((PORT+1)) HOME="$PWD/h-mac" node live.mjs > "$OUT/live.log" 2>&1 &)
for i in $(seq 60); do curl -sf http://localhost:$PORT/_shots/data-en.json > /dev/null && break; sleep 1; done
cd "$L"
for lang in ${LANGS:-zh}; do for form in desktop; do
  for s in ${SCENES:-home approveFiles terminal git}; do SHOT_LANG=$lang node shoot.cjs $s $form || echo "FAILED $s $form $lang"; done
done; done
for lang in ${LANGS:-zh}; do node compose-mac.cjs $lang ${FRAMES:-terminal home approve git}; done
cp -R out final "$OUT/"
