#!/bin/bash
# headers.sh <out>: iOS 27 SDK API surface for Duo, Apple's Duo agent skill, DeviceHub fold controls.
set -uo pipefail
OUT="$1"; mkdir -p "$OUT"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path); echo "$SDK" > "$OUT/sdk.txt"
H="$SDK/System/Library/Frameworks/UIKit.framework/Headers"
grep -n -i -E "reservedRegion|ReservedRegion|verticalBar|VerticalBar|hinge|fold|posture" "$H"/*.h > "$OUT/uikit-grep.txt" 2>&1
for f in $(grep -l -i -E "ReservedRegion|VerticalBarEdge" "$H"/*.h); do cp "$f" "$OUT/"; done
grep -rn -i -E "safe-area|viewport-segment|segment" "$SDK/System/Library/Frameworks/WebKit.framework/Headers" > "$OUT/webkit-grep.txt" 2>&1
grep -n -i -E "reservedRegion|obscured|safeArea|minimumViewport|maximumViewport" "$SDK/System/Library/Frameworks/WebKit.framework/Headers"/*.h >> "$OUT/webkit-grep.txt" 2>&1
(xcrun agent skills export --help; xcrun agent skills --help) > "$OUT/skill-help.txt" 2>&1
mkdir -p "$OUT/skills"; (cd "$OUT/skills" && xcrun agent skills export . ) >> "$OUT/skill-help.txt" 2>&1
(cd "$OUT/skills" && xcrun agent skills export ) >> "$OUT/skill-help.txt" 2>&1
find ~ -newer "$OUT/sdk.txt" -name "*.md" -path "*kill*" 2>/dev/null | head -50 > "$OUT/skill-files.txt"
while read -r f; do mkdir -p "$OUT/skills-found"; cp "$f" "$OUT/skills-found/$(echo "$f" | tr '/' '_')"; done < "$OUT/skill-files.txt"
DH="$XC/Contents/Applications/DeviceHub.app"
find "$DH" -type f \( -perm -u+x -o -name "*.dylib" \) | while read -r f; do
  h=$(strings -a "$f" 2>/dev/null | grep -E -i "\b(fold|folded|unfold|posture|hinge|pose|poses|tent|book|tabletop|closed|open(ed)?) " | grep -v -i folder | sort -u | head -60)
  [ -n "$h" ] && printf '== %s\n%s\n' "$f" "$h"
done > "$OUT/devicehub-strings.txt"
strings -a "$DH/Contents/MacOS/"* | grep -i -E "fold|posture|hinge" | grep -v -i folder | sort -u > "$OUT/devicehub-main.txt"
find "$DH" -name "*.strings" -o -name "*.loctable" -o -name "*.xcstrings" | head -40 > "$OUT/devicehub-locs.txt"
while read -r f; do plutil -p "$f" 2>/dev/null | grep -i -E "fold|posture|hinge|pose|open|close" ; done < "$OUT/devicehub-locs.txt" | sort -u | head -200 > "$OUT/devicehub-loc-hits.txt"
ls -R "$DH/Contents" | head -300 > "$OUT/devicehub-ls.txt"
true
