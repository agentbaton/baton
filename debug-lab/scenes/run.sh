#!/bin/bash
# run.sh <iphone|ipad|duo> <app27 dir> <out>: scene-lifecycle variants of the app27 build, lab dylib injected.
set -uo pipefail
KIND="$1"; IN="$2"; OUT="$3"; mkdir -p "$OUT/shots" "$OUT/logs"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
HERE=$(cd "$(dirname "$0")" && pwd)
xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios17.0-simulator \
  -framework UIKit -framework UserNotifications "$HERE/lab.m" -o "$RUNNER_TEMP/lab.dylib" || exit 1
codesign -f -s - "$RUNNER_TEMP/lab.dylib"
case $KIND in iphone) PAT='iPhone 17 Pro$';; ipad) PAT='iPad Pro 13';; duo) PAT='Duo';; esac
read -r TYPE RT < <(xcrun simctl list -j | python3 -c "
import json,sys,re;d=json.load(sys.stdin)
ts=[t for t in d['devicetypes'] if re.search('$PAT',t['name'])];t=ts[-1]
r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(s['identifier']==t['identifier'] for s in x.get('supportedDeviceTypes',[]))]
print(t['identifier'],sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
echo "$KIND $TYPE $RT" | tee "$OUT/device.txt"
U=$(xcrun simctl create lab "$TYPE" "$RT"); xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 15
xcrun simctl ui "$U" appearance dark
T() { perl -e 'alarm shift; exec @ARGV' "$@"; }
shot() { if [ $KIND = duo ]; then for d in 1 3; do T 20 xcrun simctl io "$U" screenshot --display=$d "$OUT/shots/$1-d$d.png" > /dev/null 2>&1; done
  else T 20 xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" > /dev/null 2>&1; fi; }
fold() { [ $KIND = duo ] || return 0; echo "=== fold $1 $(date +%T)" >> "$OUT/logs/fold.txt"
  if [ $1 = open ]; then T 30 xcrun simctl io "$U" screenConfig --display=3 power on; T 30 xcrun simctl io "$U" screenConfig --display=1 power off
  else T 30 xcrun simctl io "$U" screenConfig --display=1 power on; T 30 xcrun simctl io "$U" screenConfig --display=3 power off; fi >> "$OUT/logs/fold.txt" 2>&1; sleep 8; }
post() { echo "$1" > "$RUNNER_TEMP/lab.cmd"; }
PB=/usr/libexec/PlistBuddy
variant() { # variant <name> <multi true|false|none> <delegate> <mode>
  local N=$1 A="$RUNNER_TEMP/v-$1/Baton.app"
  rm -rf "$RUNNER_TEMP/v-$1"; mkdir -p "$RUNNER_TEMP/v-$1"; cp -R "$IN/Baton.app" "$A"
  if [ "$2" = none ]; then $PB -c "Delete :UIApplicationSceneManifest" "$A/Info.plist"
  else
    $PB -c "Set :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes $2" "$A/Info.plist"
    $PB -c "Set :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName $3" "$A/Info.plist"
  fi
  codesign -f -s - "$A" > /dev/null 2>&1
  plutil -p "$A/Info.plist" | grep -A12 SceneManifest > "$OUT/logs/$N-plist.txt"
  xcrun simctl uninstall "$U" com.batonai.app; xcrun simctl install "$U" "$A"
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "BATON" OR eventMessage CONTAINS "rror" OR eventMessage CONTAINS "erminat" OR eventMessage CONTAINS "panic" OR eventMessage CONTAINS "xception")' > "$OUT/logs/$N.log" 2>&1 &
  local LP=$!; sleep 2
  echo "=== $N launch $(date +%T)" >> "$OUT/logs/$N.log.marks"
  SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$RUNNER_TEMP/lab.dylib" SIMCTL_CHILD_BATONLAB_MODE="$4" SIMCTL_CHILD_BATONLAB_CMD="$RUNNER_TEMP/lab.cmd" T 60 xcrun simctl launch "$U" com.batonai.app > "$OUT/logs/$N-launch.txt" 2>&1
  sleep 1.2; shot "$N-01-t1"; sleep 2; shot "$N-02-t3"; sleep 9; shot "$N-03-t12"
  # background / foreground
  echo "=== bg $(date +%T)" >> "$OUT/logs/$N.log.marks"
  xcrun simctl launch "$U" com.apple.Preferences > /dev/null; sleep 4; shot "$N-04-bg"
  echo "=== fg $(date +%T)" >> "$OUT/logs/$N.log.marks"
  xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 4; shot "$N-05-fg"
  # foreground push (willPresent path) and openurl (no scheme registered: expect Safari / error)
  printf '{"Simulator Target Bundle":"com.batonai.app","aps":{"alert":{"title":"proj · sess","body":"Done"}},"rootSessionId":"lab-1"}' > "$RUNNER_TEMP/p.apns"
  [ $KIND != duo ] && T 30 xcrun simctl push "$U" com.batonai.app "$RUNNER_TEMP/p.apns" >> "$OUT/logs/$N-launch.txt" 2>&1; sleep 1.5; shot "$N-06-push"
  if [ $KIND != iphone ]; then
    fold open; shot "$N-07-unfolded"
    echo "=== request $(date +%T)" >> "$OUT/logs/$N.log.marks"
    post request; sleep 0.4; shot "$N-08-req0.4"; sleep 0.8; shot "$N-09-req1.2"; sleep 3; shot "$N-10-req4"
    post dump; sleep 6; shot "$N-11-req10"; post dump
  fi
  sleep 1; post dump; sleep 1; fold close
  T 30 xcrun simctl terminate "$U" com.batonai.app; sleep 1; kill $LP 2>/dev/null
  xcrun simctl spawn "$U" log show --last 2m --style compact --predicate 'process == "Baton" AND messageType == fault' > "$OUT/logs/$N-faults.txt" 2>&1
}
variant multi true TaoSceneDelegate none
[ $KIND = ipad ] && variant multi-destroy true TaoSceneDelegate destroy
[ $KIND != iphone ] && variant multi-redirect true TaoSceneDelegate redirect
[ $KIND != duo ] && variant single-tao false TaoSceneDelegate none
variant single-custom false BatonSceneDelegate none
[ $KIND = iphone ] && variant nomanifest none - none
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$OUT/logs/" \; 2>/dev/null
true
