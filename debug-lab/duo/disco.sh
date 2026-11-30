#!/bin/bash
# disco.sh <out>: where can Duo posture be driven from? XCTest headers, TCC, Device Hub resources, private classes.
set -uo pipefail
OUT="$1"; D="$OUT/disco"; mkdir -p "$D"; LAB="$(cd "$(dirname "$0")" && pwd)"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DEV="$XC/Contents/Developer"; DH="$XC/Contents/Applications/DeviceHub.app"
P='[Pp]osture|[Hh]inge|[Ff]old|[Uu]nfold|Duo|[Dd]isplay|XCUIScreen'
for fw in $(find "$DEV/Platforms/iPhoneOS.platform/Developer/Library" "$DEV/Platforms/iPhoneSimulator.platform/Developer/Library" -maxdepth 3 -name "*.framework" \( -name "XCTest*" -o -name "XCUI*" -o -name "XCTAutomation*" \) 2>/dev/null); do
  echo "== $fw"; grep -rn -E "$P" "$fw" --include=*.h --include=*.swiftinterface 2>/dev/null | grep -v -i folder | sed 's/^.*Headers\///' | head -80
done > "$D/xctest-grep.txt" 2>&1
{ t 20 csrutil status; for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  echo "== $db"; t 20 sudo sqlite3 "$db" "select service,client,auth_value from access where service in ('kTCCServiceAccessibility','kTCCServicePostEvent','kTCCServiceListenEvent','kTCCServiceScreenCapture') order by 1,2;"; done; } > "$D/tcc.txt" 2>&1
{ find "$DH" -maxdepth 4 | head -200; } > "$D/dh-ls.txt" 2>&1
find "$DH" \( -name "*.strings" -o -name "*.loctable" -o -name "*.xcstrings" \) 2>/dev/null | grep -E "/(en|Base|English)\.lproj/|loctable|xcstrings" | while read -r f; do
  echo "== $f"; t 20 plutil -p "$f" 2>/dev/null | grep -i -E "rotat|fold|pose|postur|hinge|open|closed|flat|book|tent|landscape|portrait" | head -80; done > "$D/dh-strings.txt" 2>&1
find "$DH" -name "*.nib" 2>/dev/null | while read -r f; do h=$(t 20 strings -a "$f" | grep -i -E "rotat|fold|postur|hinge|pose" | sort -u | head -30); [ -n "$h" ] && printf '== %s\n%s\n' "$f" "$h"; done > "$D/dh-nibs.txt" 2>&1
{ t 30 xcrun devicectl help; t 30 xcrun devicectl device help; t 30 xcrun devicectl list devices; } > "$D/devicectl.txt" 2>&1
# Private classes: every ObjC class/method in the simulator frameworks + Device Hub's own frameworks matching posture words.
xcrun swiftc -O "$LAB/objcdump.swift" -o "$D/../objcdump" > "$D/objcdump-build.txt" 2>&1
{ ls -d /Library/Developer/PrivateFrameworks/CoreSimulator.framework "$DEV/Library/PrivateFrameworks/SimulatorKit.framework" \
    "$XC/Contents/SharedFrameworks/"CoreDevice*.framework "$DH/Contents/Frameworks/"*.framework 2>/dev/null; } > "$D/fw-list.txt"
while read -r fw; do echo "== $fw"; t 60 "$D/../objcdump" "$fw" 2>&1 | grep -E "[Pp]osture|[Hh]inge|[Ff]old|[Uu]nfold|[Oo]rientation|[Rr]otat" | head -150; done < "$D/fw-list.txt" > "$D/objc.txt" 2>&1
while read -r fw; do b="$fw/$(basename "$fw" .framework)"; [ -f "$b" ] || b="$fw/Versions/A/$(basename "$fw" .framework)"
  h=$(t 30 strings -a "$b" 2>/dev/null | grep -E "[Pp]osture|[Hh]inge|[Uu]nfold|[Ff]olded" | sort -u | head -60); [ -n "$h" ] && printf '== %s\n%s\n' "$b" "$h"; done < "$D/fw-list.txt" > "$D/fw-strings.txt" 2>&1
h=$(t 30 strings -a "$DH/Contents/MacOS/"* 2>/dev/null | grep -E "[Pp]osture|[Hh]inge|[Uu]nfold|[Ff]olded|[Rr]otate" | sort -u | head -80); echo "$h" > "$D/dh-main-strings.txt"
exit 0
