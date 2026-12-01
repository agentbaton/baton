#!/bin/bash
# coldstart.sh <app dir> <out> <duo|iphone>: simulator-side recordings of cold starts per pose (wiped / restored / kept WebKit data); SKELLAB probe log gives native overlay / page state times (epoch).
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
XCTR=""
if [ "$PROFILE" = iphone ]; then
  (brew list xcodegen > /dev/null 2>&1 || t 300 brew install xcodegen) > /dev/null 2>&1
  cp -R "$LAB/uitest" "$W/ui"; (cd "$W/ui" && t 120 xcodegen generate > "$D/xcodegen.txt" 2>&1)
  t 600 xcodebuild build-for-testing -project "$W/ui/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
  XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun 2> /dev/null | head -1)
fi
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
container() { xcrun simctl get_app_container "$U" $BID data; }
# home <launch log line>: wait (≤ 40 s) until the probe reports rendered Home cards after that point, then 3 s more.
home() { for _ in $(seq 80); do tail -n +"$1" "$D/log.txt" | grep -q "page .*cards=[1-9]" && break; sleep 0.5; done; sleep 3; }
cold() { # cold <tag> <1 wiped WebKit | 0 kept | S restored inner-portrait snapshot>
  stop; local c; c=$(container)
  case $2 in 1) rm -rf "$c/Library/WebKit" "$c/Library/Caches" "$c/tmp/"*;;
    S) rm -rf "$c/Library/WebKit" "$c/Library/Caches"; cp -R "$W/lsnap" "$c/Library/WebKit";; esac
  sleep 1; recstart "$1"; sleep 0.8; local n; n=$(($(wc -l < "$D/log.txt") + 1)); launch "$1"; home "$n"; recstop "$1"; shot "$1-end"
}
lpose() { stop; local n; n=$(($(wc -l < "$D/log.txt") + 1)); launch "$1"; home "$n"; }
# First launch (permission prompts, theme sync), then a second one so SplashBoard has had a chance to snapshot.
launch first; sleep 12; shot first; stop; launch second; sleep 8; stop
DH="$XC/Contents/Applications/DeviceHub.app"
hub() { open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20; DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"; }
press() { for try in 1 2; do t 45 "$W/click" press "$DHP" "$1" >> "$D/clicks.txt" 2>&1 && break; sleep 3; done
  note "press $1: $(tail -1 "$D/clicks.txt")"; sleep 7; }
width() { grep "SKELLAB.*native win=" "$D/log.txt" | tail -1 | sed 's/.*win={\([0-9.]*\),.*/\1/'; }
case $PROFILE in
  iphone)
    cold iphone-cold1 1; cold iphone-cold2 1; cold iphone-cached 0
    if [ -n "$XCTR" ]; then
      TEST_RUNNER_OUTDIR="$D" TEST_RUNNER_TAG=turn TEST_RUNNER_ORIENT=3 TEST_RUNNER_NOACTIVATE=1 t 300 xcodebuild test-without-building \
        -xctestrun "$XCTR" -destination "id=$U" -only-testing:LabUITests/Tour/testTurn > "$D/xctest-turn.txt" 2>&1; note "turn rc=$?"
    fi
    lpose pose; note "rotated width $(width)"
    cold land-cold1 1; cold land-cold2 1; cold land-cached 0 ;;
  duo)
    hub
    DISP="--display=1"; cold outer-wiped1 1; cold outer-wiped2 1; cold outer-wiped3 1
    lpose pose; press Open; w=$(width); [ "${w%.*}" -lt 700 ] 2> /dev/null && { note "still outer ($w), pressing Open again"; press Open; w=$(width); }
    note "open width $w"; DISP="--display=3"; cold inner-land1 1; cold inner-land2 1
    lpose pose2; press "Rotate Right"; note "rotated width $(width)"; cold inner-port1 1; cold inner-port2 1
    # localStorage holding only inner-portrait values (no Home cache, so the outer start draws the skeleton)
    cold inner-port-prep 1
    js "localStorage.removeItem('apeek_home_cache');localStorage.getItem('__baton_safe_area')"; sleep 4
    note "prep ls: $(grep 'cmd-result' "$D/log.txt" | tail -1)"
    stop; sleep 2; rm -rf "$W/lsnap"; cp -R "$(container)/Library/WebKit" "$W/lsnap"; note "snapshot $(du -sk "$W/lsnap" | cut -f1) KB"
    press Closed; DISP="--display=1"
    lpose pose3; w=$(width); note "closed width $w"
    for _ in 1 2 3; do [ "${w%.*}" -lt 600 ] 2> /dev/null && break; press "Rotate Right"; w=$(width); note "outer width $w"; done
    cold outer-stale1 S; cold outer-stale2 S; cold outer-cached 0
    ;;
esac
stop; kill $LP 2> /dev/null
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls -la "$OUT/video"; true
