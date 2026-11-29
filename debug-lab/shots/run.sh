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
for lang in en zh; do for form in ipad; do
  for s in home approve live terminal git files; do SHOT_LANG=$lang node shoot.cjs $s $form || echo "FAILED $s $form $lang"; done
done; done
# Apple's official iPad Pro (M5) 13" bezel (Apple Design Resources; used, never committed).
if [ ! -f bezel-ipad13.png ]; then
  B=$(mktemp -d); curl -sfL -o "$B/b.dmg" "https://devimages-cdn.apple.com/design/resources/download/Bezel-iPad-Pro-(M5).dmg"
  if command -v hdiutil > /dev/null; then { yes Y || true; } | PAGER=cat hdiutil attach -nobrowse -readonly -mountpoint "$B/m" "$B/b.dmg" > /dev/null; cp "$B/m/PNG/iPad Pro (M5) 13\" - Space Black - Portrait.png" bezel-ipad13.png; hdiutil detach "$B/m" > /dev/null
  else 7z x -y -o"$B/x" "$B/b.dmg" > /dev/null; cp "$B"/x/*/PNG/"iPad Pro (M5) 13\" - Space Black - Portrait.png" bezel-ipad13.png; fi
fi
for lang in en zh; do for form in ipad; do node compose.cjs $lang $form; done; done
cp -R out final "$OUT/"
