#!/bin/bash
# verify.sh <apps dir> <out> <device type name> [variants]: A (app26) vs N (PR build) acceptance pass on one simulator.
# Apps: <apps>/app26/Baton.app (A), <apps>/appN/Baton.app (N); rotprobe.dylib injected into both.
# The duo-tour scene is chosen per launch by writing localStorage duoN (0 home, 1 session, 2 approve) while the app is stopped.
set -uo pipefail
IN="$1"; OUT="$2"; DEV="$3"; VARIANTS="${4:-A N}"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app
DUO=0; case "$DEV" in *Duo*) DUO=1;; esac
IPAD=0; case "$DEV" in iPad*) IPAD=1;; esac
note() { echo "$(date +%T) $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$LAB/uitest" "$W"
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > /dev/null 2>&1
(cd "$W" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun | head -1)
xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios15.0-simulator -framework UIKit -framework WebKit \
  "$LAB/rotprobe.m" -o "$W/rotprobe.dylib" > "$D/dylib-build.txt" 2>&1; note "dylib rc=$?"; codesign -f -s - "$W/rotprobe.dylib"

TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
for k in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction KeyboardDidShowProductivityTutorial; do
  xcrun simctl spawn "$U" defaults write com.apple.keyboard.preferences $k -bool true; done
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
xcrun simctl ui "$U" appearance dark
xcrun simctl io "$U" enumerate > "$D/enumerate.txt" 2>&1

DISP=""; [ $DUO = 1 ] && DISP="--display=1"
shot() { xcrun simctl io "$U" screenshot $DISP "$OUT/shots/$1.png" > /dev/null 2>&1; }
cmd() { echo "$1" > "$W/rot.cmd"; sleep 1; }
launch() { SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$W/rotprobe.dylib" SIMCTL_CHILD_ROTLAB_CMD="$W/rot.cmd" xcrun simctl launch "$U" $BID > "$D/launch-$1.txt" 2>&1
  note "launch $1 $(cat "$D/launch-$1.txt")"; }
stop() { xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 2; }
scene() { # scene <0 home|1 session|2 approve>: next launch shows it
  local c db hex; c=$(xcrun simctl get_app_container "$U" $BID data) || return
  db=$(find "$c/Library/WebKit" -name localstorage.sqlite3 | head -1); [ -n "$db" ] || { note "no localstorage db"; return; }
  hex=$(printf %s "$1" | iconv -f utf-8 -t utf-16le | xxd -p | tr -d '\n')
  sqlite3 "$db" "update ItemTable set value=cast(x'$hex' as blob) where key='duoN'"
}
uitest() { # uitest <tag> <test>; one retry when the runner itself fails (it sometimes crashes before the test starts)
  local rc
  for try in 1 2; do
    TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$1" xcodebuild test-without-building -xctestrun "$XCTR" \
      -destination "id=$U" -only-testing:LabUITests/Tour/$2 > "$D/xctest-$1-$try.txt" 2>&1; rc=$?; note "uitest $1 $2 try $try rc=$rc"
    [ $rc = 0 ] && break
  done
}

for V in $VARIANTS; do
  case $V in A) APP="$IN/app26/Baton.app";; N) APP="$IN/appN/Baton.app";; *) APP="$IN/$V/Baton.app";; esac
  [ -d "$APP" ] || { note "missing $V"; continue; }
  xcrun simctl uninstall "$U" $BID > /dev/null 2>&1
  xcrun simctl install "$U" "$APP" || { note "install failed $V"; continue; }
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "erminat" OR eventMessage CONTAINS "xception")' > "$D/log-$V.txt" 2>&1 &
  LP=$!
  # 1/2: four cold starts without any rotation; the first is the install launch, sampled quickly.
  launch "$V-c1-home"; for i in $(seq -w 1 16); do shot "$V-c1-f$i"; sleep 0.25; done; sleep 4; shot "$V-c1-home"; stop
  scene 1; launch "$V-c2-session"; sleep 12; shot "$V-c2-session"; stop
  scene 0; launch "$V-c3-home"; sleep 12; shot "$V-c3-home"; stop
  scene 1; launch "$V-c4-session"; for i in $(seq -w 1 12); do shot "$V-c4-f$i"; sleep 0.25; done; sleep 6; shot "$V-c4-session"
  # 3: rotation x3 on the Session page (not on the Duo's outer display).
  if [ $DUO = 0 ]; then
    cmd "pre-rot"; uitest "$V-rot" testRotate3; sleep 2; cmd "post-rot"; shot "$V-rot-post"
  fi
  # 7: background / foreground, then keyboard open/close.
  xcrun simctl launch "$U" com.apple.Preferences > /dev/null 2>&1; sleep 4; shot "$V-bg"
  launch "$V-fg"; sleep 4; cmd "fg"; shot "$V-fg"
  uitest "$V-kb" testKeyboard; cmd "after-kb"
  # 5: second scene request.
  cmd "request"; sleep 5; cmd "after-request"; shot "$V-request"
  stop
  # A second Session cold start rotated 3x again (iPhone), for a second sample of the bottom gap.
  if [ $DUO = 0 ] && [ $IPAD = 0 ]; then
    scene 1; launch "$V-rot2"; sleep 14; cmd "pre-rot2"; uitest "$V-rot2" testRotate3; sleep 2; cmd "post-rot2"; shot "$V-rot2-post"; stop
  fi
  # Lab fallbacks for the landscape safe area (FALLBACK=1, iPhone, PR build only): applied after launch, then rotated.
  if [ -n "${FALLBACK:-}" ] && [ $V = N ] && [ $DUO = 0 ] && [ $IPAD = 0 ]; then
    for f in reroot attempt; do
      scene 1; launch "$V-fb-$f"; sleep 12; cmd "$f"; cmd "fb-$f-portrait"
      uitest "$V-fb-$f" testLand; cmd "fb-$f-after"; stop
    done
  fi
  sleep 2; kill $LP 2> /dev/null
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls "$OUT/shots" | wc -l
true
