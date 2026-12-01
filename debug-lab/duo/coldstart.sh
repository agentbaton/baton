#!/bin/bash
# coldstart.sh <app dir> <out> <duo|iphone>: simulator-side recordings of cold starts (fresh WebKit data ×3 + cached ×1)
# per pose, plus a Home → Session → back clip; SKELLAB probe log gives native overlay / page state times (epoch).
set -uo pipefail
IN="$1"; OUT="$2"; PROFILE="$3"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/video" "$OUT/shots" "$OUT/d"; D="$OUT/d"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app
note() { echo "$(python3 -c 'import time;print("%.3f"%time.time())') $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; mkdir -p "$W"
xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios15.0-simulator -framework UIKit -framework WebKit \
  "$LAB/skelprobe.m" -o "$W/skelprobe.dylib" > "$D/dylib-build.txt" 2>&1; note "dylib rc=$?"; codesign -f -s - "$W/skelprobe.dylib"
t 300 xcrun swiftc -O "$LAB/click.swift" -o "$W/click" > "$D/click-build.txt" 2>&1; note "click rc=$?"
case $PROFILE in duo) DEV='iPhone Duo';; iphone*) DEV='iPhone 17 Pro Max';; esac
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
# Fresh runners mount simulator runtimes a while after boot: wait for one that supports the device.
for i in $(seq 60); do
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'] if r else '')" "$TYPE")
[ -n "$RT" ] && break; [ $i = 1 ] && xcrun simctl runtime list > "$D/runtimes-wait.txt" 2>&1; sleep 10; done
xcrun simctl runtime list > "$D/runtimes.txt" 2>&1
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
sw_vers > "$D/versions.txt"; xcodebuild -version >> "$D/versions.txt"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
xcrun simctl ui "$U" appearance dark
xcrun simctl io "$U" enumerate > "$D/enumerate.txt" 2>&1
xcrun simctl install "$U" "$IN/Baton.app"; note "installed"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "SKELLAB" OR eventMessage CONTAINS "napshot" OR eventMessage CONTAINS "denylist"' > "$D/log.txt" 2>&1 &
LP=$!
DISP=""
shot() { t 20 xcrun simctl io "$U" screenshot $DISP "$OUT/shots/$1.png" > /dev/null 2>&1; }
stop() { xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 2; }
launch() { SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$W/skelprobe.dylib" SIMCTL_CHILD_SKEL_CMD="$W/cmd" xcrun simctl launch "$U" $BID > "$D/launch-$1.txt" 2>&1
  note "launch $1 $(cat "$D/launch-$1.txt")"; }
js() { echo "js:$1" > "$W/cmd"; }
REC=""
recstart() { xcrun simctl io "$U" recordVideo --codec=h264 $DISP --force "$OUT/video/$1.mp4" 2> "$D/rec-$1.txt" &
  REC=$!; for _ in $(seq 80); do grep -q "Recording started" "$D/rec-$1.txt" && break; sleep 0.05; done; note "recstart $1"; }
recstop() { kill -INT $REC; for _ in $(seq 100); do kill -0 $REC 2> /dev/null || break; sleep 0.2; done; note "recstop $1"; }
cold() { # cold <tag> <fresh 1|0>: terminated app; fresh = no localStorage / IndexedDB (Web skeleton path)
  stop
  if [ "$2" = 1 ]; then local c; c=$(xcrun simctl get_app_container "$U" $BID data); rm -rf "$c/Library/WebKit" "$c/Library/Caches" "$c/tmp/"*; fi
  sleep 1; recstart "$1"; sleep 0.8; launch "$1"; sleep 16; recstop "$1"; shot "$1-end"
}
nav() { # nav <tag>: Home (cached) → tap the first Session card → Session → back
  stop; launch "$1-pre"; sleep 9; shot "$1-home"
  recstart "$1"; sleep 0.6
  note "tap $1"; js "(document.querySelector('.active-card:not(.skeleton-card)')||document.querySelector('a.recent-session')).click()"; sleep 2.2
  shot "$1-session"; note "back $1"; js "history.back()"; sleep 1.8; recstop "$1"
}
first() { # first <tag>: a fresh install (no localStorage, no native defaults), recorded from launch
  stop; xcrun simctl uninstall "$U" $BID > /dev/null 2>&1; xcrun simctl install "$U" "$IN/Baton.app"; note "reinstalled $1"
  sleep 1; recstart "$1"; sleep 0.8; launch "$1"; sleep 16; recstop "$1"; shot "$1-end"
}
pose_set() { # pose_set <prefix> [n cold]
  for i in $(seq ${2:-3}); do cold "$1-cold$i" 1; done
  [ "$PROFILE" = iphone-rel ] && return
  cold "$1-cached" 0
  [ "$PROFILE" = duo ] && { first "$1-first"; launch "$1-after"; sleep 10; }
  true
}
# First launch (permission prompts, theme sync), then a second one so SplashBoard has had a chance to snapshot.
launch first; sleep 12; shot first; stop; launch second; sleep 8; stop
DH="$XC/Contents/Applications/DeviceHub.app"
hub() { open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20; DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"; }
press() { for try in 1 2; do t 45 "$W/click" press "$DHP" "$1" >> "$D/clicks.txt" 2>&1 && break; sleep 3; done
  note "press $1: $(tail -1 "$D/clicks.txt")"; sleep 7; }
width() { grep "SKELLAB.*native win=" "$D/log.txt" | tail -1 | sed 's/.*win={\([0-9.]*\),.*/\1/'; }
case $PROFILE in
  iphone-rel) pose_set iphone 5 ;;
  iphone)
    pose_set iphone; hub; launch pose; sleep 6; press "Rotate Right"; note "rotated width $(width)"; pose_set land ;;
  duo)
    hub
    DISP="--display=1"; pose_set outer
    launch pose; sleep 6
    press Open; w=$(width); [ "${w%.*}" -lt 700 ] 2> /dev/null && { note "still outer ($w), pressing Open again"; press Open; w=$(width); }
    note "open width $w"; DISP="--display=3"; pose_set inner
    launch pose2; sleep 6; press "Rotate Right"; note "rotated width $(width)"; pose_set portrait
    ;;
esac
stop; kill $LP 2> /dev/null
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls -la "$OUT/video"; true
