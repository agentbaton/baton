#!/bin/bash
# poses.sh <apps dir> <out>: click Device Hub's pose buttons with CGEvent (direct, via Terminal, via launchctl asuser),
# rotate with XCUITest, and log BATONPROBE + both displays per state. Writes into <out>/poses as it goes.
set -uo pipefail
IN="$1"; OUT="$2"; D="$OUT/poses"; S="$D/shots"; mkdir -p "$S"; LAB="$(cd "$(dirname "$0")" && pwd)"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
note() { echo "$(date +%T) $*" | tee -a "$D/notes.txt"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"; W="$RUNNER_TEMP/lab"; rm -rf "$W"; mkdir -p "$W"
t 300 xcrun swiftc -O "$LAB/click.swift" -o "$W/click" > "$D/click-build.txt" 2>&1; note "click build rc=$?"
(brew list xcodegen > /dev/null 2>&1 || t 300 brew install xcodegen) > /dev/null 2>&1
cp -R "$LAB/uitest" "$W/ui"; (cd "$W/ui" && t 120 xcodegen generate > /dev/null 2>&1)
t 600 xcodebuild build-for-testing -project "$W/ui/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun 2>/dev/null | head -1)
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); t 60 xcrun simctl boot "$U"; t 300 xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
xcrun simctl ui "$U" appearance dark
t 120 xcrun simctl install "$U" "$IN/app27/Baton.app"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app"' > "$D/probe.log" 2>&1 &
LP=$!
open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20
t 30 xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 12
N=0
shot() { N=$((N+1)); local n=$(printf %02d $N)-$1
  for disp in 1 3; do t 20 xcrun simctl io "$U" screenshot --display=$disp "$S/$n-d$disp.png" > /dev/null 2>&1; done
  t 20 screencapture -x "$S/$n-mac.png"; note "shot $n win=$(curwin)"; }
curwin() { grep "dylib) BATONPROBE" "$D/probe.log" | tail -1 | sed 's/.*state=\([0-9]\) win={{[^}]*}, {\([^}]*\)}}.*/state=\1 \2/'; }
# AX/permission probes: direct, then from Terminal.app.
DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"
t 30 "$W/click" ax "$DHP" > "$D/ax-direct.txt" 2>&1
cat > "$W/ax.command" <<EOF
#!/bin/bash
"$W/click" ax $DHP > "$D/ax-terminal.txt" 2>&1
EOF
chmod +x "$W/ax.command"; open -a Terminal "$W/ax.command"; sleep 8
t 30 sudo launchctl asuser "$(id -u)" "$W/click" > "$D/perm-asuser.txt" 2>&1
shot closed-portrait
# click <x> <y> with method $1: direct | terminal | asuser
click() { local m=$1 x=$2 y=$3; open -a "$DH"; sleep 1
  case $m in
    direct) t 20 "$W/click" "$x" "$y" >> "$D/clicks.txt" 2>&1;;
    terminal) printf '#!/bin/bash\nopen -a "%s"; sleep 2\n"%s" %s %s >> "%s" 2>&1\n' "$DH" "$W/click" "$x" "$y" "$D/clicks.txt" > "$W/c.command"; chmod +x "$W/c.command"
      open -a Terminal "$W/c.command"; sleep 5;;
    asuser) t 20 sudo launchctl asuser "$(id -u)" "$W/click" "$x" "$y" >> "$D/clicks.txt" 2>&1;;
  esac; note "click $m $x,$y"; }
METHOD=""
for m in direct terminal asuser; do
  b=$(curwin); click $m 743 682; sleep 7; a=$(curwin); note "method $m: before [$b] after [$a]"
  t 20 screencapture -x "$S/try-$m-mac.png"
  if [ "$a" != "$b" ]; then METHOD=$m; break; fi
done
note "METHOD=${METHOD:-none}"
[ -z "$METHOD" ] && { kill $LP; exit 0; }
turn() { [ -n "$XCTR" ] && TEST_RUNNER_OUTDIR="$D" TEST_RUNNER_TAG=turn TEST_RUNNER_ORIENT=$1 t 120 xcodebuild test-without-building -xctestrun "$XCTR" \
  -destination "id=$U" -only-testing:LabUITests/Tour/testTurn > "$D/xctest-turn-$1.txt" 2>&1; note "turn $1 rc=$?"; sleep 3; }
apple() { for b in com.apple.Preferences com.apple.mobilesafari com.apple.DocumentsApp; do
  t 30 xcrun simctl launch "$U" $b > /dev/null 2>&1; sleep 5; shot "$1-${b##*.}"; done
  t 30 xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 4; }
pose() { click $METHOD "$2" 682; sleep 7; shot "$1"; }
sleep 2; shot open-portrait; apple open-portrait
turn 3; shot open-landscapeL; apple open-landscapeL
turn 4; shot open-landscapeR
turn 1; shot open-portrait-back
pose half-portrait 709; apple half-portrait
turn 3; shot half-landscapeL; apple half-landscapeL
turn 1; shot half-portrait-back
# live sequence in one session
click $METHOD 675 682; sleep 1; shot seq-closed-1s; sleep 5; shot seq-closed-6s
click $METHOD 743 682; sleep 1; shot seq-open-1s; sleep 5; shot seq-open-6s
click $METHOD 675 682; sleep 1; shot seq-closed2-1s; sleep 5; shot seq-closed2-6s
turn 3; shot closed-landscapeL; turn 1
pgrep -f "Baton.app/Baton" > /dev/null && note alive || note NOT-RUNNING
kill $LP 2>/dev/null; pkill -f "log stream"
t 60 xcrun simctl spawn "$U" log show --last 20m --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS[c] "orientation" OR eventMessage CONTAINS "BATONPROBE-EV")' > "$D/log-orient.txt" 2>&1
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
t 60 xcrun simctl shutdown all
exit 0
