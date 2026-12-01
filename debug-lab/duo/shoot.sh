#!/bin/bash
# shoot.sh <apps dir> <out>: iPhone Duo simulator discovery + screenshots of each app variant.
set -uo pipefail
IN="$1"; OUT="$2"; mkdir -p "$OUT/shots" "$OUT/disc"
D="$OUT/disc"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1)
sudo xcode-select -s "$XC/Contents/Developer"
{ sw_vers; ls /Applications | grep Xcode; xcodebuild -version; } > "$D/versions.txt" 2>&1
xcrun simctl list devicetypes > "$D/devicetypes.txt"; xcrun simctl list runtimes > "$D/runtimes.txt"
xcrun simctl list -j > "$D/simctl.json"
cat "$D/versions.txt"; grep -i duo "$D/devicetypes.txt"; cat "$D/runtimes.txt"
for c in "" io ui boot status_bar; do xcrun simctl help $c > "$D/help-${c:-main}.txt" 2>&1; done
python3 -c "import json;d=json.load(open('$D/simctl.json'));print('\\n'.join(t['bundlePath'] for t in d['devicetypes'] if 'Duo' in t['name']))" > "$D/duo-types.txt"
while read -r t; do
  n=$(basename "$t" .simdevicetype); mkdir -p "$D/type-$n"
  for f in "$t"/Contents/Resources/*.plist; do plutil -p "$f" > "$D/type-$n/$(basename "$f").txt" 2>&1; done
  ls -laR "$t" > "$D/type-$n/ls.txt"
done < "$D/duo-types.txt"
SIM="$XC/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator"
strings "$SIM" | grep -i -E "fold|posture|hinge|unfold|duo" | sort -u > "$D/simulator-strings.txt"
strings "$(xcrun -f simctl)" | grep -i -E "fold|posture|hinge|duo" | sort -u > "$D/simctl-strings.txt"
grep -il -E "fold|posture|hinge" "$D"/help-*.txt
TYPE=$(python3 -c "import json,sys;d=json.load(open('$D/simctl.json'));print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(python3 -c "import json;d=json.load(open('$D/simctl.json'));r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
echo "TYPE=$TYPE RT=$RT" | tee "$D/chosen.txt"
U=$(xcrun simctl create duo "$TYPE" "$RT"); echo "UDID=$U" >> "$D/chosen.txt"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b
sleep 20
xcrun simctl ui "$U" appearance dark
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 || true
ls "$XC/Contents/Developer/Applications" "$XC/Contents/Applications" > "$D/xcode-apps.txt" 2>&1
xcrun simctl io "$U" enumerate > "$D/enumerate-boot.txt" 2>&1
shot() { # shot <name>: both displays
  for disp in 1 3; do xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$1-d$disp.png" >> "$D/shot-errors.txt" 2>&1 || echo "$1 d$disp failed" >> "$D/shot-errors.txt"; done
}
cfg() { echo "+ screenConfig $*" >> "$D/posture.txt"; xcrun simctl io "$U" screenConfig "$@" >> "$D/posture.txt" 2>&1; echo "rc=$?" >> "$D/posture.txt"; }
fold_open() { cfg --display=3 power on; cfg --display=1 power off; }
fold_close() { cfg --display=1 power on; cfg --display=3 power off; }
prep() { # prep <src app> <dst> <scene 0|1> [nols]
  rm -rf "$2"; cp -R "$1" "$2"
  [ "$3" = 1 ] && plutil -insert UIApplicationSceneManifest -json '{"UIApplicationSupportsMultipleScenes":true}' "$2/Info.plist"
  [ "${4:-}" = nols ] && rm -rf "$2/Base.lproj/LaunchScreen.storyboardc" "$2/LaunchScreen.storyboardc"
  codesign -f -s - --deep "$2" > /dev/null 2>&1
}
alive() { xcrun simctl spawn "$U" launchctl list | grep -q batonai; }
run_variant() { # run_variant <label> <app> <posture test 0|1>
  local v=$1 app=$2
  xcrun simctl uninstall "$U" com.batonai.app; xcrun simctl install "$U" "$app" || { echo "$v install failed" >> "$D/results.txt"; return; }
  for s in home session approve; do
    xcrun simctl launch "$U" com.batonai.app > "$D/launch-$v-$s.txt" 2>&1
    sleep 16
    if alive; then st=running; else st=NOT-RUNNING; fi
    echo "$v $s $st" | tee -a "$D/results.txt"
    shot "$v-$s"
    [ $st = running ] || break
    [ $s = approve ] || xcrun simctl terminate "$U" com.batonai.app
  done
  if [ "$3" = 1 ] && alive; then
    echo "== $v" >> "$D/posture.txt"
    fold_open; sleep 1; shot "$v-p1-open-1s"; sleep 5; shot "$v-p2-open-6s"
    fold_close; sleep 6; shot "$v-p3-closed"
    fold_open; sleep 6; shot "$v-p4-open-again"
    xcrun simctl io "$U" enumerate > "$D/enumerate-$v-open.txt" 2>&1
    cfg --display=3 geometry 2853x2007; sleep 6; shot "$v-p5-open-geom-landscape"
    cfg --display=3 geometry 2007x2853; sleep 3
    cfg --display=1 power on; cfg --display=3 power on; sleep 6; shot "$v-p6-both-on"
    echo "$v after posture: $(alive && echo running || echo NOT-RUNNING)" >> "$D/results.txt"
  fi
  xcrun simctl spawn "$U" log show --last 3m --style compact --predicate 'process == "Baton"' > "$D/log-$v.txt" 2>&1
}
shot 00-boot-home
W="$RUNNER_TEMP/variants"; mkdir -p "$W"
A26="$IN/app26/Baton.app"; A27="$IN/app27/Baton.app"
[ -d "$A26" ] && prep "$A26" "$W/A.app" 0 && run_variant A-sdk26 "$W/A.app" 1
[ -d "$A27" ] && prep "$A27" "$W/C2.app" 1 nols && run_variant C2-sdk27-scene-nolaunchsb "$W/C2.app" 1
[ -d "$A27" ] && prep "$A27" "$W/C.app" 1 && run_variant C-sdk27-scene "$W/C.app" 0
[ -d "$A26" ] && prep "$A26" "$W/A2.app" 1 && run_variant A2-sdk26-scene "$W/A2.app" 0
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
ls "$OUT/shots"
true
