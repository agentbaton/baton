#!/bin/bash
# rot.sh <apps dir> <out>: Duo, closed pose: Baton + Settings/Safari/Files rotated by XCUITest; BATONPROBE log + both displays per MARK.
set -uo pipefail
IN="$1"; OUT="$2"; D="$OUT/rot"; S="$OUT/rot/shots"; mkdir -p "$S"; LAB="$(cd "$(dirname "$0")" && pwd)"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
(brew list xcodegen > /dev/null 2>&1 || t 300 brew install xcodegen) > "$D/xcodegen-install.txt" 2>&1
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$LAB/uitest" "$W"; (cd "$W" && t 120 xcodegen generate > "$D/xcodegen.txt" 2>&1)
t 600 xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; echo "uitest build rc=$?" >> "$D/notes.txt"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun 2>/dev/null | head -1)
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); t 60 xcrun simctl boot "$U"; t 300 xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
xcrun simctl ui "$U" appearance dark
t 120 xcrun simctl install "$U" "$IN/app27/Baton.app"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app"' > "$D/probe.log" 2>&1 &
LP=$!
t 30 xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 15
UI="$S/rot-ui.txt"; : > "$UI"
TEST_RUNNER_OUTDIR="$S" TEST_RUNNER_TAG=rot t 900 xcodebuild test-without-building -xctestrun "$XCTR" -destination "id=$U" \
  -only-testing:LabUITests/Tour/testPoses > "$D/xctest.txt" 2>&1 &
XP=$!; seen=0
while kill -0 $XP 2>/dev/null; do
  n=$(grep -c MARK "$UI" 2>/dev/null); n=${n:-0}
  if [ "$n" -gt "$seen" ]; then seen=$n; m=$(grep MARK "$UI" | tail -1 | sed 's/.*MARK \([^ ]*\).*/\1/')
    echo "$(date +%T.%N | cut -c1-12) $m" >> "$D/marks.txt"
    for disp in 1 3; do t 20 xcrun simctl io "$U" screenshot --display=$disp "$S/$(printf %02d $n)-$m-d$disp.png" > /dev/null 2>&1; done; fi
  sleep 0.5
done
echo "xctest rc: $(tail -3 "$D/xctest.txt")" >> "$D/notes.txt"
kill $LP 2>/dev/null; pkill -f "log stream"
t 60 xcrun simctl spawn "$U" log show --last 15m --style compact --predicate 'process == "Baton" AND eventMessage CONTAINS[c] "orientation"' > "$D/log-orient.txt" 2>&1
t 60 xcrun simctl shutdown all
exit 0
