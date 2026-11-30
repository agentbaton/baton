#!/bin/bash
# sym.sh <out>: Swift/ObjC symbols + strings about posture/hinge in Device Hub, CoreDevice, simulator HID; devicectl help tree.
set -uo pipefail
OUT="$1"; D="$OUT/sym"; mkdir -p "$D"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"
P='[Pp]osture|[Hh]inge|[Ff]old|[Pp]ose[^r]|[Ll]id[A-Z ]|[Aa]ngle|displayConfiguration|DisplayConfiguration|[Ff]lex'
bins() {
  echo "$DH/Contents/MacOS/DeviceHub"
  for n in DeviceKit CoreDevice CoreDeviceUtilities SimulatorKit CoreSimulator; do
    find "$XC/Contents" /Library/Developer/PrivateFrameworks -maxdepth 6 -type d -name "$n.framework" 2>/dev/null | while read -r f; do
      [ -f "$f/Versions/A/$n" ] && echo "$f/Versions/A/$n" || { [ -f "$f/$n" ] && echo "$f/$n"; }; done
  done
  RTR=$(xcrun simctl list runtimes -j | python3 -c "import json,sys;r=[x for x in json.load(sys.stdin)['runtimes'] if x['platform']=='iOS' and x['isAvailable']];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1].get('runtimeRoot',''))")
  echo "RUNTIME $RTR" >&2
  for f in usr/libexec/dthidd usr/libexec/dtuhidd usr/libexec/dtdeviceinfod System/Library/Frameworks/SimulatorHID.framework/SimulatorHID \
    System/Library/PrivateFrameworks/SimulatorHID.framework/SimulatorHID System/Library/PrivateFrameworks/BackBoardServices.framework/BackBoardServices \
    System/Library/PrivateFrameworks/SpringBoardFoundation.framework/SpringBoardFoundation; do [ -f "$RTR/$f" ] && echo "$RTR/$f"; done
  find /Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/Platforms/iphoneos -type f \( -name "SimulatorHID" -o -name "dthidd" -o -name "dtdeviceinfod" -o -name "dtuhidd" \) 2>/dev/null
}
bins 2> "$D/runtime.txt" | sort -u > "$D/bins.txt"
while read -r b; do
  echo "=== $b"
  t 120 nm -gU "$b" 2>/dev/null | awk '{print $NF}' | t 120 xcrun swift-demangle --simplified 2>/dev/null | grep -E "$P" | grep -v -i folder | sort -u | head -200
  echo "--- strings"
  t 60 strings -a "$b" 2>/dev/null | grep -E "$P" | grep -v -i folder | sort -u | head -120
done < "$D/bins.txt" > "$D/symbols.txt" 2>&1
# devicectl help tree
{ for c in "device" "list" "manage" "diagnose"; do echo "##### $c"; t 30 xcrun devicectl $c --help 2>&1; done
  for c in $(t 30 xcrun devicectl device --help 2>&1 | awk '/SUBCOMMANDS:/{f=1;next} f&&/^  [a-z]/{print $1}'); do echo "##### device $c"; t 30 xcrun devicectl device $c --help 2>&1
    for s in $(t 30 xcrun devicectl device $c --help 2>&1 | awk '/SUBCOMMANDS:/{f=1;next} f&&/^  [a-z]/{print $1}'); do echo "##### device $c $s"; t 30 xcrun devicectl device $c $s --help 2>&1; done; done
} > "$D/devicectl-tree.txt" 2>&1
grep -n -i -E "hinge|posture|fold|simulat|orient|rotat" "$D/devicectl-tree.txt" > "$D/devicectl-hits.txt"
exit 0
