#!/bin/bash
# geometry.sh <apps dir> <out>: drive Duo poses + rotation in Device Hub, log BATONPROBE + both displays per state.
set -uo pipefail
IN="$1"; OUT="$2"; mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"; HERE=$(cd "$(dirname "$0")" && pwd)
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"
{ strings -a "$DH/Contents/MacOS/"* | grep -E -i "fold|posture|hinge|rotate|pose|landscape|portrait" | grep -v -i folder | sort -u | head -300; } > "$D/devicehub-strings.txt" 2>&1
find "$XC" -maxdepth 8 -iname "SKILL.md" 2>/dev/null | head -50 > "$D/skill-files.txt"
APP="$IN/app27/Baton.app"
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
xcrun simctl ui "$U" appearance dark
xcrun simctl install "$U" "$APP"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app" OR eventMessage CONTAINS[c] "orientation"' > "$D/probe.log" 2>&1 &
LP=$!
open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20
xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 15
osascript "$HERE/dh.applescript" dump > "$D/dh-ui.txt" 2>&1; echo "rc=$?" >> "$D/dh-ui.txt"
N=0
mark() { echo "=== MARK $1 $(date +%T)" | tee -a "$D/marks.txt"; }
shot() { N=$((N+1)); local n=$(printf %02d $N)-$1
  for disp in 1 3; do xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$n-d$disp.png" > /dev/null 2>&1; done
  screencapture -x "$OUT/shots/$n-mac.png"; }
# act <label> <menu subs, comma> <button subs, comma> [x y]: first of menu → button → coordinates that works.
act() { local r; IFS=, read -ra M <<< "$2"; IFS=, read -ra B <<< "$3"
  r=$(osascript "$HERE/dh.applescript" menu "${M[@]}" 2>&1)
  [ "${r#clicked}" = "$r" ] && [ ${#B[@]} -gt 0 ] && r="$r / $(osascript "$HERE/dh.applescript" button "${B[@]}" 2>&1)"
  [ "${r%NOMATCH}" != "$r" ] && [ -n "${4:-}" ] && r="$r / $(osascript "$HERE/dh.applescript" xy "$4" "$5" 2>&1)"
  echo "$(date +%T) $1: $r" | tee -a "$D/actions.txt"; }
state() { sleep 6; mark "$1"; shot "$1"; }
rot_r() { act rotate-right "Rotate Right,Rotate Clockwise" "Rotate Right,Rotate" 638 682; }
rot_l() { act rotate-left "Rotate Left,Rotate Counterclockwise" "Rotate Left" ; }
closed() { act closed "Folded,Closed,Fold" "Closed,Folded,Fold" 675 682; }
half() { act half "Half,Book,Partially,Tent,Laptop" "Half,Book,Partial" 709 682; }
openp() { act open "Unfolded,Unfold,Fully Open,Flat,Open" "Unfold,Open,Flat" 743 682; }
state 01-closed-portrait
rot_r; state 02-closed-landscape
rot_l; state 03-closed-portrait-back
openp; state 04-open-portrait
rot_r; state 05-open-landscape
rot_l; state 06-open-portrait-back
half; state 07-half-portrait
rot_r; state 08-half-landscape
rot_l; state 09-half-portrait-back
# fast sequence within one session
closed; sleep 2; mark 10-seq-closed-2s; shot 10-seq-closed-2s
openp; sleep 2; mark 11-seq-open-2s; shot 11-seq-open-2s
closed; sleep 2; mark 12-seq-closed-2s; shot 12-seq-closed-2s
state 13-seq-closed-8s
xcrun simctl spawn "$U" launchctl list | grep batonai > "$D/alive.txt" 2>&1
sleep 3; kill $LP 2>/dev/null
xcrun simctl spawn "$U" log show --last 6m --style compact --predicate 'process == "Baton"' > "$D/log-baton.txt" 2>&1
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
true
