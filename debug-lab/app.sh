#!/bin/bash
set -u
OUT=$1; HERE=$(cd "$(dirname "$0")"; pwd); export LAB_OUT=$OUT LAB_SRC=$RUNNER_TEMP/src; mkdir -p "$OUT" "$LAB_SRC"
sw_vers; uname -m
curl -sL -o /tmp/B.dmg https://github.com/agentbaton/baton/releases/download/v2.0.6/Baton.dmg &
clang -fobjc-arc -dynamiclib -framework Cocoa -framework WebKit "$HERE/inject.m" -o /tmp/inject.dylib || exit 1
[ -n "${PW:-}" ] && (cd /tmp && npx -y playwright@1.53.0 install webkit) >/dev/null 2>&1
wait; screencapture -x "$LAB_SRC/a.png"; echo hello > "$LAB_SRC/b.txt"
hdiutil attach -quiet -nobrowse -mountpoint /tmp/m /tmp/B.dmg && cp -R /tmp/m/Baton.app /tmp/Baton.app
codesign --remove-signature /tmp/Baton.app; codesign -f -s - /tmp/Baton.app
S=$(date '+%Y-%m-%d %H:%M:%S')
[ -n "${PW:-}" ] && { W=$HOME/Library/Caches/ms-playwright/webkit-2182; export DYLD_FRAMEWORK_PATH=$W DYLD_LIBRARY_PATH=$W __XPC_DYLD_FRAMEWORK_PATH=$W __XPC_DYLD_LIBRARY_PATH=$W; }
DYLD_INSERT_LIBRARIES=/tmp/inject.dylib /tmp/Baton.app/Contents/MacOS/* 2>&1 | tee "$OUT/app.log"
sleep 3; screencapture -x "$OUT/screen.png"
cp ~/Library/Logs/DiagnosticReports/* "$OUT/" 2>/dev/null
log show --start "$S" --info --predicate 'process CONTAINS "WebKit" OR process CONTAINS[c] "baton" OR process == "ReportCrash"' 2>/dev/null | grep -iE "terminat|invalid message|crash|MESSAGE_CHECK|jetsam|exceed" | tail -200 > "$OUT/syslog.txt"
ls "$OUT"
