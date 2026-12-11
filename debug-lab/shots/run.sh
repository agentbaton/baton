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
# iPhone Duo in Chromium: its touch emulation gives (pointer: coarse), so the App docks tools as on the device.
for lang in en zh; do
  for s in home calltree approve terminal git files; do SHOT_LANG=$lang BROWSER=chromium node shoot.cjs $s duo-inner || echo "FAILED $s duo-inner $lang"; done
  for s in home live; do SHOT_LANG=$lang BROWSER=chromium node shoot.cjs $s duo-outer || echo "FAILED $s duo-outer $lang"; done
done
# Apple's official iPhone Duo bezels (Apple Design Resources; used, never committed).
if [ ! -f bezel-duo-inner-l.png ]; then
  B=$(mktemp -d); curl -sfL -o "$B/b.dmg" "https://devimages-cdn.apple.com/design/resources/download/Bezel-iPhone-Duo.dmg"
  { yes Y || true; } | PAGER=cat hdiutil attach -nobrowse -readonly -mountpoint "$B/m" "$B/b.dmg" > /dev/null
  cp "$B/m/PNG/iPhone Duo - Night Sky - Inner Open Landscape.png" bezel-duo-inner-l.png
  cp "$B/m/PNG/iPhone Duo - Night Sky - Outer Closed Portrait.png" bezel-duo-outer-p.png
  hdiutil detach "$B/m" > /dev/null
fi
for lang in en zh; do BROWSER=chromium node compose-duo.cjs $lang; done
# iPad frame 5 (agents) again, with every runtime: WebKit as for the rest of the iPad set.
for lang in en zh; do SHOT_LANG=$lang node shoot.cjs home ipad || echo "FAILED home ipad $lang"
  SHOT_LANG=$lang node shoot.cjs calltree ipad || echo "FAILED calltree ipad $lang"
  for s in terminal git files; do SHOT_LANG=$lang BROWSER=chromium node shoot.cjs $s ipad-dock || echo "FAILED $s ipad-dock $lang"; done; done
if [ ! -f bezel-ipad13.png ]; then
  B=$(mktemp -d); curl -sfL -o "$B/b.dmg" "https://devimages-cdn.apple.com/design/resources/download/Bezel-iPad-Pro-(M5).dmg"
  { yes Y || true; } | PAGER=cat hdiutil attach -nobrowse -readonly -mountpoint "$B/m" "$B/b.dmg" > /dev/null
  cp "$B/m/PNG/iPad Pro (M5) 13\" - Space Black - Portrait.png" bezel-ipad13.png; hdiutil detach "$B/m" > /dev/null
fi
for lang in en zh; do node compose.cjs $lang ipad calltree agents terminal git files; done
cp -R out final "$OUT/"
