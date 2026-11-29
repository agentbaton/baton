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
xcrun simctl boot "$U"; open -a Simulator --args -CurrentDeviceUDID "$U"; xcrun simctl bootstatus "$U" -b
sleep 20
xcrun simctl ui "$U" appearance dark
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 || true
shot() { # shot <name>
  xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" 2>> "$D/shot-errors.txt"
  for disp in internal external; do xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$1-$disp.png" 2>> "$D/shot-errors.txt" || true; done
  screencapture -x "$OUT/shots/$1-mac.png"
}
menus() { osascript -e 'tell application "System Events" to tell process "Simulator" to get {name of every menu bar item of menu bar 1, name of every menu item of menu 1 of menu bar item "Device" of menu bar 1}' 2>&1; }
shot 00-boot-home
menus > "$D/menus.txt"; cat "$D/menus.txt"
osascript -e 'tell application "System Events" to tell process "Simulator" to get entire contents of menu 1 of menu bar item "Device" of menu bar 1' > "$D/device-menu-full.txt" 2>&1
prep() { # prep <src app> <dst> <scene 0|1>
  rm -rf "$2"; cp -R "$1" "$2"
  [ "$3" = 1 ] && plutil -insert UIApplicationSceneManifest -json '{"UIApplicationSupportsMultipleScenes":true}' "$2/Info.plist"
  codesign -f -s - --deep "$2" > /dev/null 2>&1
}
run_variant() { # run_variant <label> <app>
  local v=$1 app=$2
  xcrun simctl uninstall "$U" com.batonai.app; xcrun simctl install "$U" "$app" || { echo "$v install failed" >> "$D/results.txt"; return; }
  for s in home session approve; do
    xcrun simctl launch "$U" com.batonai.app > "$D/launch-$v-$s.txt" 2>&1
    sleep 16
    if xcrun simctl spawn "$U" launchctl list | grep -q batonai; then st=running; else st=NOT-RUNNING; fi
    echo "$v $s $st" | tee -a "$D/results.txt"
    shot "$v-$s"
    [ $st = running ] || break
    [ $s = approve ] || xcrun simctl terminate "$U" com.batonai.app
  done
  xcrun simctl spawn "$U" log show --last 3m --style compact --predicate 'process == "Baton" OR eventMessage CONTAINS[c] "batonai"' > "$D/log-$v.txt" 2>&1
}
W="$RUNNER_TEMP/variants"; mkdir -p "$W"
[ -d "$IN/app26/Baton.app" ] && prep "$IN/app26/Baton.app" "$W/A.app" 0 && run_variant A-sdk26 "$W/A.app"
[ -d "$IN/app26/Baton.app" ] && prep "$IN/app26/Baton.app" "$W/A2.app" 1 && run_variant A2-sdk26-scene "$W/A2.app"
[ -d "$IN/app27/Baton.app" ] && prep "$IN/app27/Baton.app" "$W/B.app" 0 && run_variant B-sdk27 "$W/B.app"
[ -d "$IN/app27/Baton.app" ] && prep "$IN/app27/Baton.app" "$W/C.app" 1 && run_variant C-sdk27-scene "$W/C.app"
# Try every Device-menu item that looks like a fold/posture control on the last variant still running.
osascript -e 'tell application "System Events" to tell process "Simulator" to get name of every menu item of menu 1 of menu bar item "Device" of menu bar 1' | tr ',' '\n' | sed 's/^ *//' > "$D/device-items.txt"
i=0
grep -i -E "fold|posture|hinge|open|close|display|flip|half|tent" "$D/device-items.txt" | grep -v -i "window" | while read -r item; do
  i=$((i+1)); echo "click: $item" >> "$D/clicked.txt"
  osascript -e "tell application \"System Events\" to tell process \"Simulator\" to click menu item \"$item\" of menu 1 of menu bar item \"Device\" of menu bar 1" >> "$D/clicked.txt" 2>&1
  sleep 6; shot "zz-menu-$i"
done
for k in 124 124 123; do osascript -e 'tell application "Simulator" to activate' -e "tell application \"System Events\" to key code $k using command down" >> "$D/rotate.txt" 2>&1; sleep 6; shot "zz-rotate-$k-$RANDOM"; done
ls "$D/../shots" | head -100
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
true
