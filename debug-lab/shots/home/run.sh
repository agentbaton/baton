#!/bin/bash
# Homepage demo film: fake HOMEs → fixtures → the App on the mock (iPhone, iPad, iPhone Duo, Mac) → film → H.264 master.
# debug-lab/shots/home/run.sh <out dir> [langs]   (repo root as cwd; macOS: Apple bezels via hdiutil)
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; LANGS="${2:-en zh}"
L=debug-lab/shots
for d in mac server windows; do mkdir -p "$L/h-$d"; done
"$L/make-repo.sh" "$PWD/$L/h-mac" > /dev/null
(cd "$L/h-mac/storefront" && GIT_AUTHOR_DATE=2026-11-29T17:41:33Z GIT_COMMITTER_DATE=2026-11-29T17:41:33Z \
  git commit -q -m "Wait for the payment confirmation before marking an order paid" && git update-ref refs/remotes/origin/fix/checkout HEAD \
  && (git remote add origin git@github.com:alex/storefront.git 2> /dev/null || true) \
  && git config branch.fix/checkout.remote origin && git config branch.fix/checkout.merge refs/heads/fix/checkout)
for lang in en zh; do
  c=content.json; [ $lang = zh ] && c=content-zh.json
  for d in mac server windows; do CONTENT=./$c HOME="$PWD/$L/h-$d" node "$L/gen.mjs" $d "$L/fx-$d-$lang.json" > /dev/null; done
  node "$L/build.mjs" $lang
done
export PORT=${PORT:-5196}
(npx vite --port $PORT --strictPort > "$OUT/vite.log" 2>&1 &)
(cd "$L" && PORT=$((PORT+1)) HOME="$PWD/h-mac" node live.mjs > "$OUT/live.log" 2>&1 &)
for i in $(seq 60); do curl -sf http://localhost:$PORT/_shots/data-en.json > /dev/null && break; sleep 1; done
# Apple's official bezels (Apple Design Resources; used, never committed), outside the uploaded out dir.
if [ -z "${BEZELS:-}" ]; then
  export BEZELS="$(cd "$OUT/.." && pwd)/home-bezels"; mkdir -p "$BEZELS"
  get(){ curl -sfL -o "$BEZELS/b.dmg" "https://devimages-cdn.apple.com/design/resources/download/$1.dmg"
    { yes Y || true; } | PAGER=cat hdiutil attach -nobrowse -readonly -mountpoint "$BEZELS/m" "$BEZELS/b.dmg" > /dev/null
    shift; while [ $# -gt 1 ]; do cp "$BEZELS/m/PNG/$1" "$BEZELS/$2"; shift 2; done; hdiutil detach "$BEZELS/m" > /dev/null; }
  get Bezel-iPhone-17 "iPhone 17 Pro/iPhone 17 Pro - Deep Blue - Portrait.png" iphone.png
  get Bezel-MacBook-Pro-M5 "MacBook Pro M5 14-inch Space Black.png" mac.png
  get "Bezel-iPad-Pro-(M5)" 'iPad Pro (M5) 11" - Space Black - Landscape.png' ipad.png
  get Bezel-iPhone-Duo "iPhone Duo - Night Sky - Inner Open Landscape.png" duo-inner.png "iPhone Duo - Night Sky - Outer Closed Portrait.png" duo-outer.png
fi
cd "$L/home"
for lang in $LANGS; do
  F="$OUT/frames-$lang"; rm -rf "$F"
  for s in phone ipad duo duo-outer mac mac-narrow; do node record.cjs $lang $s "$F/$s"; done
  for th in ${THEMES:-dark light}; do for fm in ${FORMATS:-wide portrait}; do
    FORMAT=$fm THEME=$th node film.cjs $lang "$F" "$OUT/home-$lang-$th-$fm-master.mp4"; done; done
  rm -rf "$F"
done
