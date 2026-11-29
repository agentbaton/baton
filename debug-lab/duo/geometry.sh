#!/bin/bash
# geometry.sh <apps dir> <out>: drive Duo poses + rotation in Device Hub, log BATONPROBE + both displays per state.
set -uo pipefail
IN="$1"; OUT="$2"; mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"; HERE=$(cd "$(dirname "$0")" && pwd)
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
t 30 otool -L "$DH/Contents/MacOS/DeviceHub" > "$D/dh-otool.txt" 2>&1
APP="$IN/app27/Baton.app"; [ -n "${GEOM_APP:-}" ] && APP="$GEOM_APP"
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
xcrun simctl ui "$U" appearance dark
xcrun simctl install "$U" "$APP"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app" OR eventMessage CONTAINS[c] "orientation"' > "$D/probe.log" 2>&1 &
LP=$!
open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20
xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 15
t 120 osascript "$HERE/dh.applescript" dump > "$D/dh-ui.txt" 2>&1; echo "rc=$?" >> "$D/dh-ui.txt"
N=0
mark() { echo "=== MARK $1 $(date +%T)" | tee -a "$D/marks.txt"; }
shot() { N=$((N+1)); local n=$(printf %02d $N)-$1
  for disp in 1 3; do t 20 xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$n-d$disp.png" > /dev/null 2>&1; done
  t 20 screencapture -x "$OUT/shots/$n-mac.png"; }
# act <label> <menu subs, comma> <button subs, comma> [x y]: first of menu → button → coordinates that works.
act() { local r; IFS=, read -ra M <<< "$2"; IFS=, read -ra B <<< "$3"
  local x; r=$(t 30 osascript "$HERE/dh.applescript" menu "${M[@]}" 2>&1)
  if [ "${r#clicked}" = "$r" ] && [ ${#B[@]} -gt 0 ]; then x=$(t 60 osascript "$HERE/dh.applescript" button "${B[@]}" 2>&1); r="$r / $x"; fi
  if [ "${r#*clicked}" = "$r" ] && [ -n "${4:-}" ]; then x=$(t 30 osascript "$HERE/dh.applescript" xy "$4" "$5" 2>&1); r="$r / $x"; fi
  echo "$(date +%T) $1: $r" | tee -a "$D/actions.txt"; }
apple() { for b in com.apple.Preferences com.apple.mobilesafari com.apple.DocumentsApp; do
  t 30 xcrun simctl launch "$U" $b > /dev/null 2>&1; sleep 4; shot "$1-${b##*.}"; done
  xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 3; }
state() { sleep 6; mark "$1"; shot "$1"; [ -n "${2:-}" ] && apple "$1"; }
rot_r() { act rotate-right "Rotate Right,Rotate Clockwise" "Rotate Right,Rotate" 638 682; }
rot_l() { act rotate-left "Rotate Left,Rotate Counterclockwise" "Rotate Left" ; }
closed() { act closed "Folded,Closed,Fold" "Closed,Folded,Fold" 675 682; }
half() { act half "Half,Book,Partially,Tent,Laptop" "Half,Book,Partial" 709 682; }
openp() { act open "Unfolded,Unfold,Fully Open,Flat,Open" "Unfold,Open,Flat" 743 682; }
state 01-closed-portrait apple
rot_r; state 02-closed-landscape apple
rot_l; state 03-closed-portrait-back
openp; state 04-open-portrait apple
rot_r; state 05-open-landscape apple
rot_l; state 06-open-portrait-back
half; state 07-half-portrait apple
rot_r; state 08-half-landscape apple
rot_l; state 09-half-portrait-back
# fast sequence within one session
closed; sleep 2; mark 10-seq-closed-2s; shot 10-seq-closed-2s
openp; sleep 2; mark 11-seq-open-2s; shot 11-seq-open-2s
closed; sleep 2; mark 12-seq-closed-2s; shot 12-seq-closed-2s
state 13-seq-closed-8s
xcrun simctl spawn "$U" launchctl list | grep batonai > "$D/alive.txt" 2>&1
sleep 3; kill $LP 2>/dev/null; pkill -f "log stream"; pkill -f "simctl spawn"
t 60 xcrun simctl spawn "$U" log show --last 8m --style compact --predicate 'process == "Baton"' > "$D/log-baton.txt" 2>&1
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
t 60 xcrun simctl shutdown all > /dev/null 2>&1; t 20 osascript -e 'quit app "Device Hub"' > /dev/null 2>&1
exit 0
