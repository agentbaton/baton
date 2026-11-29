#!/bin/bash
# regress.sh <apps dir> <out> <device type name> [variants]: SDK 26 (A) vs SDK 27 (C) regression pass on one simulator.
# Each cold launch advances duo-tour.js's scene: home, session, approve, home, ...
# Per variant: L0 home/session/approve without rotation (safe-area on later cold starts), L1 home (first launch, storyboard) + rotation, L2 session (snapshot) + rotation + keyboard, L3 approve,
# system light: L4 home (launch snapshot must stay dark), web theme -> light: L5 session, L6 approve (light snapshot), L7 home.
set -uo pipefail
IN="$1"; OUT="$2"; DEV="$3"; VARIANTS="${4:-A C}"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/video" "$OUT/d" "$OUT/splash"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
{ sw_vers; xcodebuild -version; } > "$D/versions.txt" 2>&1
BID=com.batonai.app
T0=$(python3 -c 'import time;print(time.time())')
ts() { python3 -c 'import time;print("%.3f"%time.time())'; }
note() { echo "$(ts) $*" | tee -a "$D/timeline.txt"; }

# UI test runner (rotation, keyboard).
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > "$D/xcodegen-install.txt" 2>&1
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$LAB/uitest" "$W"
(cd "$W" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun 2>/dev/null | head -1)
xcrun swiftc -O "$LAB/snapstyle.swift" -o "$W/snapstyle" > "$D/snapstyle-build.txt" 2>&1

TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $TYPE $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
# No first-use keyboard tutorials (they replace the keyboard in shots).
for k in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction KeyboardDidShowProductivityTutorial; do
  xcrun simctl spawn "$U" defaults write com.apple.keyboard.preferences $k -bool true; done
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 > /dev/null 2>&1

shot() { xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" > /dev/null 2>&1; note "shot $1"; }
# cold <tag> <seconds before the screenshot>: record the launch, then a still.
cold() {
  local tag=$1 wait=$2 f="$OUT/video/$1.mp4"
  xcrun simctl io "$U" recordVideo --codec=h264 --force "$f" 2> "$D/rec-$tag.txt" &
  local rp=$!
  for _ in $(seq 50); do grep -q "Recording started" "$D/rec-$tag.txt" && break; sleep 0.1; done
  note "rec-started $tag"
  xcrun simctl launch "$U" $BID > "$D/launch-$tag.txt" 2>&1; note "launched $tag $(cat "$D/launch-$tag.txt")"
  sleep 7; kill -INT $rp; wait $rp 2> /dev/null; note "rec-stopped $tag"
  sleep $((wait > 7 ? wait - 7 : 0)); shot "$tag"
  pgrep -f "Baton.app/Baton" > /dev/null && note "alive $tag" || note "NOT-RUNNING $tag"
}
stop() { xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 3; }
uitest() { # uitest <tag> <testHome|testSession>
  [ -n "$XCTR" ] || return
  TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$1" xcodebuild test-without-building -xctestrun "$XCTR" \
    -destination "id=$U" -only-testing:LabUITests/Tour/$2 > "$D/xctest-$1.txt" 2>&1; note "uitest $1 rc=$?"
  shot "$1-after"
}
splash() { # copy the launch snapshots (wherever this runtime keeps them), classify with main.mm's rule
  local c; c=$(xcrun simctl get_app_container "$U" $BID data) || return
  local dst="$OUT/splash/$1" dev="$HOME/Library/Developer/CoreSimulator/Devices/$U/data"; mkdir -p "$dst"
  find "$dev" -name "*.ktx" 2> /dev/null | grep -i batonai > "$dst/files.txt"
  { find "$dev" -type d -name "*SplashBoard*" 2> /dev/null | head -20; find "$c/Library" -maxdepth 4 | head -80
    while read -r f; do ls -la "$f"; shasum "$f"; done < "$dst/files.txt"; } > "$dst/ls.txt" 2>&1
  local i=0; while read -r f; do i=$((i + 1)); cp "$f" "$dst/$i-$(basename "$f")"; "$W/snapstyle" "$f" >> "$dst/styles.txt" 2>&1; done < "$dst/files.txt"
  plutil -p "$c/Library/Application Support/BatonLaunchSnapshots/manifest.plist" >> "$dst/styles.txt" 2>&1
  plutil -p "$c/Library/Preferences/$BID.plist" >> "$dst/styles.txt" 2>&1
  note "splash $1: $(wc -l < "$dst/files.txt") ktx"
}
web_theme() { # set localStorage baton-theme (app not running): UTF-16LE blob
  local c db hex; c=$(xcrun simctl get_app_container "$U" $BID data)
  db=$(find "$c/Library/WebKit" -name localstorage.sqlite3 | head -1)
  hex=$(printf %s "$1" | iconv -f utf-8 -t utf-16le | xxd -p | tr -d '\n')
  echo "db=$db" >> "$D/theme.txt"; sqlite3 "$db" "select key, hex(value) from ItemTable" >> "$D/theme.txt" 2>&1
  sqlite3 "$db" "update ItemTable set value=cast(x'$hex' as blob) where key='baton-theme'" >> "$D/theme.txt" 2>&1
  sqlite3 "$db" "select key, hex(value) from ItemTable where key='baton-theme'" >> "$D/theme.txt" 2>&1; note "web theme $1"
}

for V in $VARIANTS; do
  case $V in A) APP="$IN/app26/Baton.app";; C) APP="$IN/app27/Baton.app";; esac
  [ -d "$APP" ] || { note "missing $V"; continue; }
  xcrun simctl uninstall "$U" $BID > /dev/null 2>&1
  xcrun simctl ui "$U" appearance dark
  xcrun simctl io "$U" screenshot /dev/null > /dev/null 2>&1
  xcrun simctl install "$U" "$APP" || { note "install failed $V"; continue; }
  xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app" OR eventMessage CONTAINS[c] "keyboard"' > "$D/stream-$V.txt" 2>&1 &
  LP=$!
  # L0*: no rotation yet, so a second cold start shows whether --sat survives without an orientation change.
  cold "$V-L0-home-install" 14; stop; cold "$V-L0b-session-2nd" 12; stop; cold "$V-L0c-approve-3rd" 12; stop
  cold "$V-L1-home" 14; uitest "$V-L1-home" testHome; stop; splash "$V-after-L1"
  cold "$V-L2-session" 12; uitest "$V-L2-session" testSession; stop; splash "$V-after-L2"
  cold "$V-L3-approve" 12; stop
  xcrun simctl ui "$U" appearance light; sleep 2
  cold "$V-L4-home-syslight" 12; stop; splash "$V-after-L4"
  web_theme light
  cold "$V-L5-session-light" 12; stop; splash "$V-after-L5"
  cold "$V-L6-approve-light" 12; stop; splash "$V-after-L6"
  cold "$V-L7-home-light" 12; uitest "$V-L7-home-light" testHome; stop
  kill $LP 2> /dev/null
  xcrun simctl spawn "$U" log show --start "$(python3 -c "import datetime;print(datetime.datetime.fromtimestamp($T0).strftime('%Y-%m-%d %H:%M:%S'))")" --style compact \
    --predicate 'process == "Baton"' > "$D/log-$V.txt" 2>&1
  T0=$(python3 -c 'import time;print(time.time())')
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls -R "$OUT" | head -200
true
