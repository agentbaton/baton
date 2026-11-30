#!/bin/bash
# run3.sh <apps dir> <out>: iPhone Duo pose sequence (closed → Open → Rotate Right ×2 → Closed) per fix variant on N3.
set -uo pipefail
IN="$1"; OUT="$2"; DL="$(cd "$(dirname "$0")/../duo" && pwd)"; SL="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
note() { echo "$(date +%T) $*" | tee -a "$D/timeline.txt"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"; W="$RUNNER_TEMP/lab"; rm -rf "$W"; mkdir -p "$W"
t 300 xcrun swiftc -O "$SL/click.swift" -o "$W/click" > "$D/click-build.txt" 2>&1; note "click rc=$?"
CC="xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios17.0-simulator -framework UIKit -framework WebKit -framework UserNotifications"
$CC "$DL/rotprobe.m" -o "$W/rotprobe.dylib" > "$D/dylib-build.txt" 2>&1; $CC "$SL/fix.m" -o "$W/fix.dylib" >> "$D/dylib-build.txt" 2>&1
$CC "$SL/lab.m" -o "$W/lab.dylib" >> "$D/dylib-build.txt" 2>&1; for f in "$W"/*.dylib; do codesign -f -s - "$f"; done; note "dylibs $(ls "$W")"
rm -rf "$IN/appV4"; mkdir -p "$IN/appV4"; cp -R "$IN/appN/Baton.app" "$IN/appV4/"
P=/usr/libexec/PlistBuddy; I="$IN/appV4/Baton.app/Info.plist"
$P -c "Set :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes true" "$I"
$P -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName TaoSceneDelegate" "$I"
$P -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneConfigurationName TaoScene" "$I"
codesign -f -s - "$IN/appV4/Baton.app" > /dev/null 2>&1
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); t 60 xcrun simctl boot "$U"; t 300 xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
xcrun simctl ui "$U" appearance dark; note "device $TYPE $RT"
open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20
DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"
press() { t 30 "$W/click" press "$DHP" "$1" >> "$D/clicks.txt" 2>&1; note "press $1: $(tail -1 "$D/clicks.txt")"; }
shot() { for d in 1 3; do t 20 xcrun simctl io "$U" screenshot --display=$d "$OUT/shots/$1-d$d.png" > /dev/null 2>&1; done; }
cmd() { echo "$1" > "$W/rot.cmd"; sleep 1.5; }
step() { cmd "$1"; shot "$1"; }
for V in A V0 V1 V2 V4; do
  APP="$IN/appN/Baton.app"; LIBS="$W/rotprobe.dylib:$W/fix.dylib"; FIX=$V; MODE=none
  case $V in A) APP="$IN/app26/Baton.app"; LIBS="$W/rotprobe.dylib";; V4) APP="$IN/appV4/Baton.app"; LIBS="$W/rotprobe.dylib:$W/lab.dylib:$W/fix.dylib"; FIX=V0; MODE=redirect;; esac
  xcrun simctl uninstall "$U" com.batonai.app > /dev/null 2>&1; t 120 xcrun simctl install "$U" "$APP" || { note "install failed $V"; continue; }
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "FIXLAB" OR eventMessage CONTAINS "BATONLAB" OR eventMessage CONTAINS "erminat" OR eventMessage CONTAINS "xception")' > "$D/log-$V.txt" 2>&1 &
  LP=$!
  SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$LIBS" SIMCTL_CHILD_ROTLAB_CMD="$W/rot.cmd" SIMCTL_CHILD_BATONFIX="$FIX" SIMCTL_CHILD_BATONLAB_MODE="$MODE" \
    t 60 xcrun simctl launch "$U" com.batonai.app > "$D/launch-$V.txt" 2>&1; note "launch $V $(cat "$D/launch-$V.txt")"; sleep 14
  step "$V-1-closed"
  press Open; sleep 7; step "$V-2-open"
  press "Rotate Right"; sleep 6; step "$V-3-rotR1"
  press "Rotate Right"; sleep 6; step "$V-4-rotR2"
  press Closed; sleep 7; step "$V-5-closed"; sleep 4; step "$V-6-closed+4s"
  pgrep -f "Baton.app/Baton" > /dev/null && note "$V alive" || note "$V NOT-RUNNING"
  press "Rotate Right"; sleep 2; press "Rotate Right"; sleep 3
  t 30 xcrun simctl terminate "$U" com.batonai.app > /dev/null 2>&1; sleep 2; kill $LP 2> /dev/null
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
true
