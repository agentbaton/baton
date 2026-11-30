#!/bin/bash
# run2.sh <apps dir> <out> <device type name>: landscape fix variants on the N3 build (+ A app26 control), rotated by XCUITest.
set -uo pipefail
IN="$1"; OUT="$2"; DEV="$3"
DL="$(cd "$(dirname "$0")/../duo" && pwd)"; SL="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app
note() { echo "$(date +%T) $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$DL/uitest" "$W"
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > /dev/null 2>&1
(cd "$W" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun | head -1)
CC="xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios17.0-simulator -framework UIKit -framework WebKit -framework UserNotifications"
$CC "$DL/rotprobe.m" -o "$W/rotprobe.dylib" > "$D/dylib-build.txt" 2>&1; note "rotprobe rc=$?"
$CC "$SL/fix.m" -o "$W/fix.dylib" >> "$D/dylib-build.txt" 2>&1; note "fix rc=$?"
$CC "$SL/lab.m" -o "$W/lab.dylib" >> "$D/dylib-build.txt" 2>&1; note "lab rc=$?"
for f in "$W"/*.dylib; do codesign -f -s - "$f"; done
# V4: N3 with Tao's multi-scene manifest.
rm -rf "$IN/appV4"; mkdir -p "$IN/appV4"; cp -R "$IN/appN/Baton.app" "$IN/appV4/"
P=/usr/libexec/PlistBuddy; I="$IN/appV4/Baton.app/Info.plist"
$P -c "Set :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes true" "$I"
$P -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName TaoSceneDelegate" "$I"
$P -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneConfigurationName TaoScene" "$I"
codesign -f -s - "$IN/appV4/Baton.app" > /dev/null 2>&1; plutil -p "$I" | grep -A12 SceneManifest > "$D/v4-plist.txt"

TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
for k in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction KeyboardDidShowProductivityTutorial; do
  xcrun simctl spawn "$U" defaults write com.apple.keyboard.preferences $k -bool true; done
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
xcrun simctl ui "$U" appearance dark
T() { perl -e 'alarm shift; exec @ARGV' "$@"; }
shot() { T 20 xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" > /dev/null 2>&1; }
cmd() { echo "$1" > "$W/rot.cmd"; sleep 1; }
launch() { # launch <tag> <dylibs> <BATONFIX> <BATONLAB_MODE>
  SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$2" SIMCTL_CHILD_ROTLAB_CMD="$W/rot.cmd" SIMCTL_CHILD_BATONFIX="$3" SIMCTL_CHILD_BATONLAB_MODE="$4" \
    T 60 xcrun simctl launch "$U" $BID > "$D/launch-$1.txt" 2>&1; note "launch $1 $(cat "$D/launch-$1.txt")"; }
stop() { T 30 xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 2; }
scene() {
  local c db hex; c=$(xcrun simctl get_app_container "$U" $BID data) || return
  db=$(find "$c/Library/WebKit" -name localstorage.sqlite3 | head -1); [ -n "$db" ] || { note "no localstorage db"; return; }
  hex=$(printf %s "$1" | iconv -f utf-8 -t utf-16le | xxd -p | tr -d '\n')
  sqlite3 "$db" "update ItemTable set value=cast(x'$hex' as blob) where key='duoN'"
}
uitest() {
  TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$1" T 240 xcodebuild test-without-building -xctestrun "$XCTR" \
    -destination "id=$U" -only-testing:LabUITests/Tour/$2 > "$D/xctest-$1.txt" 2>&1; note "uitest $1 $2 rc=$?"
}
PROBE="$W/rotprobe.dylib"
for V in A V0 V1 V2 V3 V5 V4; do
  APP="$IN/appN/Baton.app"; LIBS="$PROBE:$W/fix.dylib"; FIX=$V; MODE=none
  case $V in A) APP="$IN/app26/Baton.app"; LIBS="$PROBE";; V4) APP="$IN/appV4/Baton.app"; LIBS="$PROBE:$W/lab.dylib:$W/fix.dylib"; FIX=V0; MODE=redirect;; esac
  xcrun simctl uninstall "$U" $BID > /dev/null 2>&1
  xcrun simctl install "$U" "$APP" || { note "install failed $V"; continue; }
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "FIXLAB" OR eventMessage CONTAINS "BATONLAB" OR eventMessage CONTAINS "erminat" OR eventMessage CONTAINS "xception")' > "$D/log-$V.txt" 2>&1 &
  LP=$!
  launch "$V-c1" "$LIBS" $FIX $MODE; sleep 10; shot "$V-c1-home"; stop
  scene 1; launch "$V-c2" "$LIBS" $FIX $MODE; sleep 12; shot "$V-c2-session"
  cmd "pre-rot"; uitest "$V-rot" testRotate3; sleep 2; cmd "post-rot"; shot "$V-rot-post"
  uitest "$V-kb" testKeyboard; cmd "after-kb"
  xcrun simctl launch "$U" com.apple.Preferences > /dev/null 2>&1; sleep 4
  launch "$V-fg" "$LIBS" $FIX $MODE; sleep 4; cmd "fg"; shot "$V-fg"
  stop; sleep 2; kill $LP 2> /dev/null
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls "$OUT/shots" | wc -l
true
