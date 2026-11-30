#!/bin/bash
# rootcause.sh <apps dir> <out>: variant C launch crash — full exception text, ibtool vs linked SDK, fixed storyboard.
set -uo pipefail
IN="$1"; OUT="$2"; mkdir -p "$OUT/shots" "$OUT/d"
D="$OUT/d"; LAB="$PWD/debug-lab/duo"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1)
sudo xcode-select -s "$XC/Contents/Developer"
xcodebuild -version | tee "$D/versions.txt"
SB="$PWD/src-tauri/gen/apple/LaunchScreen.storyboard"
W="$RUNNER_TEMP/v"; mkdir -p "$W"
ib() { xcrun ibtool --compile "$2" "$1" --target-device iphone --target-device ipad --minimum-deployment-target 17.0 \
  --errors --warnings --notices --output-format human-readable-text > "$D/ibtool-$3.txt" 2>&1; echo "ibtool $3 rc=$?" >> "$D/ibtool-$3.txt"; }
ib "$SB" "$W/orig27.storyboardc" orig
ib "$LAB/LaunchScreen.fixed.storyboard" "$W/fix27.storyboardc" fix
A26="$IN/app26/Baton.app"; A27="$IN/app27/Baton.app"
cp -R "$A26/LaunchScreen.storyboardc" "$W/orig26.storyboardc"
for f in orig26 orig27 fix27; do (cd "$W/$f.storyboardc" && ls -la && shasum *) > "$D/sbc-$f.txt"; done
cmp -s "$W/orig26.storyboardc/Y6W-OH-hqX-view-5EZ-qb-Rvc.nib" "$A27/LaunchScreen.storyboardc/Y6W-OH-hqX-view-5EZ-qb-Rvc.nib"; echo "nib26 vs app27 nib cmp=$?" >> "$D/sbc.txt"
cmp -s "$W/orig27.storyboardc/Y6W-OH-hqX-view-5EZ-qb-Rvc.nib" "$A27/LaunchScreen.storyboardc/Y6W-OH-hqX-view-5EZ-qb-Rvc.nib"; echo "nib27 vs app27 nib cmp=$?" >> "$D/sbc.txt"

prep() { # prep <src app> <dst> <storyboardc|-> : scene manifest always on
  rm -rf "$2"; cp -R "$1" "$2"
  plutil -insert UIApplicationSceneManifest -json '{"UIApplicationSupportsMultipleScenes":true}' "$2/Info.plist"
  [ "$3" != - ] && rm -rf "$2/LaunchScreen.storyboardc" && cp -R "$3" "$2/LaunchScreen.storyboardc"
  codesign -f -s - --deep "$2" > /dev/null 2>&1
}
prep "$A27" "$W/C.app" -
prep "$A27" "$W/Cfix.app" "$W/fix27.storyboardc"
prep "$A27" "$W/Csb26.app" "$W/orig26.storyboardc"
prep "$A26" "$W/Asb27.app" "$W/orig27.storyboardc"
prep "$A26" "$W/Aorig.app" -

simjson() { xcrun simctl list -j; }
TYPE=$(simjson | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(simjson | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
echo "TYPE=$TYPE RT=$RT" | tee "$D/chosen.txt"

run() { # run <label> <app>: fresh device per variant so one crash cannot poison the next
  local v=$1 app=$2 U
  U=$(xcrun simctl create "duo-$v" "$TYPE" "$RT"); xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null
  sleep 15
  xcrun simctl install "$U" "$app" || { echo "$v install-failed" >> "$D/results.txt"; return; }
  ( xcrun simctl launch --console-pty "$U" com.batonai.app > "$D/console-$v.txt" 2>&1 & echo $! > "$W/pid" )
  sleep 20
  if xcrun simctl spawn "$U" launchctl list | grep -q batonai; then st=running; else st=CRASHED; fi
  echo "$v $st" | tee -a "$D/results.txt"
  for disp in 1 3; do xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$v-d$disp.png" > /dev/null 2>&1; done
  xcrun simctl spawn "$U" log show --last 2m --style compact \
    --predicate 'process == "Baton" OR process == "splashboardd"' > "$D/log-$v.txt" 2>&1
  grep -E "Terminating app|reason:|Unable to install constraint|launch image" "$D/console-$v.txt" "$D/log-$v.txt" | cut -c1-600 > "$D/key-$v.txt"
  kill "$(cat "$W/pid")" 2>/dev/null
  find ~/Library/Logs/DiagnosticReports -name "Baton*" -newer "$W/pid" -exec cp {} "$D/$v-crash.ips" \; 2>/dev/null
  xcrun simctl shutdown "$U"; xcrun simctl delete "$U"
}
run C "$W/C.app"
run Cfix "$W/Cfix.app"
run Csb26 "$W/Csb26.app"
run Asb27 "$W/Asb27.app"
run Aorig "$W/Aorig.app"
cat "$D/results.txt"

# Fold control discovery: what DeviceHub / CoreSimulator expose for posture.
{ for b in "$XC/Contents/Applications/DeviceHub.app" /Library/Developer/PrivateFrameworks/CoreSimulator.framework "$XC/Contents/Developer/Library/PrivateFrameworks/SimulatorKit.framework" "$XC/Contents/Developer/Library/PrivateFrameworks/CoreSimulatorUtilities.framework"; do
    find "$b" -type f -perm -u+x 2>/dev/null | while read -r f; do
      h=$(strings -a "$f" 2>/dev/null | grep -i -E "fold|posture|hinge|unfold|closed ?state|lid" | grep -v -i -E "folder|scaffold|manifold|threshold" | sort -u | head -80)
      [ -n "$h" ] && printf '== %s\n%s\n' "$f" "$h"
    done
  done; } > "$D/fold-strings.txt" 2>&1
xcrun simctl help 2>&1 | grep -i -E "fold|posture" >> "$D/fold-strings.txt"
true
