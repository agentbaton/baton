#!/bin/bash
# probe.sh <apps dir> <out>: SDK 27 build on the Duo simulator — native geometry log, DeviceHub controls, Apple's skill.
set -uo pipefail
IN="$1"; OUT="$2"; mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
mkdir -p "$OUT/skills"; perl -e "alarm 120; exec @ARGV" xcrun agent skills export --output-dir "$OUT/skills" < /dev/null > "$D/skill-export.txt" 2>&1; echo "rc=$?" >> "$D/skill-export.txt"
APP="$IN/app27/Baton.app"
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 15
xcrun simctl ui "$U" appearance dark
xcrun simctl install "$U" "$APP"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app"' > "$D/probe.log" 2>&1 &
LP=$!
mark() { echo "=== MARK $1 $(date +%T)" >> "$D/marks.txt"; }
shot() { for disp in 1 3; do xcrun simctl io "$U" screenshot --display=$disp "$OUT/shots/$1-d$disp.png" > /dev/null 2>&1; done; }
xcrun simctl launch "$U" com.batonai.app > /dev/null; sleep 18; mark closed-portrait; shot 01-closed
# DeviceHub GUI: open it on this device and dump every menu and window control it offers.
open -a "$XC/Contents/Applications/DeviceHub.app" --args -CurrentDeviceUDID "$U"; sleep 25
screencapture -x "$OUT/shots/mac-devicehub.png"
osascript > "$D/devicehub-ui.txt" 2>&1 <<'AS'
tell application "System Events"
  set out to ""
  repeat with p in (every process whose background only is false)
    set out to out & "PROC " & name of p & linefeed
  end repeat
  tell process "DeviceHub"
    repeat with m in menu bar items of menu bar 1
      set out to out & "MENU " & name of m & linefeed
      try
        repeat with i in menu items of menu 1 of m
          set out to out & "   " & name of i & linefeed
          try
            repeat with j in menu items of menu 1 of i
              set out to out & "      " & name of j & linefeed
            end repeat
          end try
        end repeat
      end try
    end repeat
    try
      set out to out & "WINDOWS " & (count of windows) & linefeed
      repeat with e in (entire contents of window 1)
        try
          set out to out & "  " & (class of e as text) & " | " & (name of e as text) & " | " & (description of e as text) & linefeed
        end try
      end repeat
    end try
  end tell
  return out
end tell
AS
echo "osascript rc=$?" >> "$D/devicehub-ui.txt"
mark after-devicehub; shot 02-after-devicehub
sleep 4; kill $LP 2>/dev/null
xcrun simctl spawn "$U" log show --last 3m --style compact --predicate 'process == "Baton"' > "$D/log-baton.txt" 2>&1
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
true
