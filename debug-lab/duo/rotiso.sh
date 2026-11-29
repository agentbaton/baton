#!/bin/bash
# rotiso.sh <apps dir> <out> <device type name> [variants]: isolate "not at bottom after rotation" (finding 1).
# Variants: A app26, A2 app26 + app27's scene manifest (multi, TaoSceneDelegate), C app27, C1 app27 single scene
# (multi false + BatonSceneDelegate from rotprobe.m). All run with rotprobe.dylib injected.
# Per variant: two Session cold starts (duo-tour scenes home, session, approve, home, session), each rotated 3x.
set -uo pipefail
IN="$1"; OUT="$2"; DEV="$3"; VARIANTS="${4:-A A2 C C1}"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app; PB=/usr/libexec/PlistBuddy
note() { echo "$(date +%T) $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$LAB/uitest" "$W"
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > /dev/null 2>&1
(cd "$W" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun | head -1)
xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios17.0-simulator -framework UIKit -framework WebKit \
  "$LAB/rotprobe.m" -o "$W/rotprobe.dylib" > "$D/dylib-build.txt" 2>&1; note "dylib rc=$?"; codesign -f -s - "$W/rotprobe.dylib"

TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
for k in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction KeyboardDidShowProductivityTutorial; do
  xcrun simctl spawn "$U" defaults write com.apple.keyboard.preferences $k -bool true; done
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
xcrun simctl ui "$U" appearance dark

prep() { # prep <variant> -> path of the app to install
  local A="$W/v-$1/Baton.app"; rm -rf "$W/v-$1"; mkdir -p "$W/v-$1"
  case $1 in
    A) cp -R "$IN/app26/Baton.app" "$A";;
    A2) cp -R "$IN/app26/Baton.app" "$A"; $PB -c "Delete :UIApplicationSceneManifest" "$A/Info.plist" 2> /dev/null
        plutil -insert UIApplicationSceneManifest -json '{"UIApplicationSupportsMultipleScenes":true,"UISceneConfigurations":{"UIWindowSceneSessionRoleApplication":[{"UISceneConfigurationName":"TaoScene","UISceneDelegateClassName":"TaoSceneDelegate"}]}}' "$A/Info.plist";;
    C) cp -R "$IN/app27/Baton.app" "$A";;
    C1) cp -R "$IN/app27/Baton.app" "$A"
        $PB -c "Set :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes false" "$A/Info.plist"
        $PB -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName BatonSceneDelegate" "$A/Info.plist";;
  esac
  codesign -f -s - "$A" > /dev/null 2>&1
  plutil -p "$A/Info.plist" | grep -A10 SceneManifest > "$D/$1-plist.txt"
  echo "$A"
}
shot() { xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" > /dev/null 2>&1; }
cmd() { echo "$1" > "$W/rot.cmd"; sleep 1; }
launch() { SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$W/rotprobe.dylib" SIMCTL_CHILD_ROTLAB_CMD="$W/rot.cmd" xcrun simctl launch "$U" $BID > "$D/launch-$1.txt" 2>&1; note "launch $1 $(cat "$D/launch-$1.txt")"; }
stop() { xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 2; }

for V in $VARIANTS; do
  APP=$(prep $V); xcrun simctl uninstall "$U" $BID > /dev/null 2>&1
  xcrun simctl install "$U" "$APP" || { note "install failed $V"; continue; }
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "erminat")' > "$D/log-$V.txt" 2>&1 &
  LP=$!
  for round in 1 2; do
    launch "$V-home$round"; sleep 8; stop
    launch "$V-s$round"; sleep 14; cmd "pre-$V-s$round"; shot "$V-s$round-pre"
    TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$V-s$round" xcodebuild test-without-building -xctestrun "$XCTR" \
      -destination "id=$U" -only-testing:LabUITests/Tour/testRotate3 > "$D/xctest-$V-s$round.txt" 2>&1; note "uitest $V-s$round rc=$?"
    sleep 2; cmd "post-$V-s$round"; shot "$V-s$round-post"; stop
    [ $round = 1 ] && { launch "$V-approve"; sleep 6; stop; }
  done
  sleep 2; kill $LP 2> /dev/null
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls "$OUT/shots" | head -100
true
