#!/bin/bash
# App Preview videos: fake HOMEs → fixtures → the App on the mock → frames → captions/end card → H.264.
# debug-lab/shots/video/run.sh <out dir> [forms]   (repo root as cwd)
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; FORMS="${2:-phone ipad}"
L=debug-lab/shots
for d in mac server windows; do mkdir -p "$L/h-$d"; done
"$L/make-repo.sh" "$PWD/$L/h-mac" > /dev/null
# The video's turn commits and pushes the fix.
(cd "$L/h-mac/storefront" && GIT_AUTHOR_DATE=2026-11-29T17:41:20Z GIT_COMMITTER_DATE=2026-11-29T17:41:20Z \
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
cd "$L/video"
# iPhone Duo: Apple's official inner-landscape bezel (Apple Design Resources; used, never committed).
if [[ " $FORMS " == *" duo "* ]] && [ -z "${BEZEL:-}" ]; then
  B="$(cd "$OUT/.." && pwd)/duo-bezel"; mkdir -p "$B"; curl -sfL -o "$B/b.dmg" "https://devimages-cdn.apple.com/design/resources/download/Bezel-iPhone-Duo.dmg"
  { yes Y || true; } | PAGER=cat hdiutil attach -nobrowse -readonly -mountpoint "$B/m" "$B/b.dmg" > /dev/null
  cp "$B/m/PNG/iPhone Duo - Night Sky - Inner Open Landscape.png" "$B/inner-l.png"; hdiutil detach "$B/m" > /dev/null
  export BEZEL="$B/inner-l.png"
fi
for form in $FORMS; do for lang in ${LANGS:-en zh}; do
  px=886x1920; [ $form = ipad ] && px=1200x1600; [ $form = duo ] && px=1920x886
  F="$OUT/frames-$lang-$form"; rm -rf "$F"
  node record.cjs $lang $form "$F"
  node compose.cjs $lang $form "$F" "$OUT/preview-$lang-$px.mp4"
  rm -rf "$F"
done; done
