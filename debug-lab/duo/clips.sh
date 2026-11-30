#!/bin/bash
# clips.sh <apps dir> <out>: Duo pose clips + stills + probe log of the combined native + web build.
# Poses through Device Hub's toolbar (AXPress, click.swift); the page takes commands from 127.0.0.1:8765 (duo-tour.js).
set -uo pipefail
IN="$1"; OUT="$2"; D="$OUT/clips"; S="$D/stills"; V="$D/video"; mkdir -p "$S" "$V"; LAB="$(cd "$(dirname "$0")" && pwd)"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
note() { echo "$(date +%T) $*" | tee -a "$D/notes.txt"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
DH="$XC/Contents/Applications/DeviceHub.app"; W="$RUNNER_TEMP/lab"; rm -rf "$W"; mkdir -p "$W/srv"
t 300 xcrun swiftc -O "$LAB/click.swift" -o "$W/click" > "$D/click-build.txt" 2>&1; note "click build rc=$?"
cat > "$W/srv.py" <<'EOF'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        b = open(sys.argv[1], 'rb').read()
        self.send_response(200); self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', 8765), H).serve_forever()
EOF
CID=0; : > "$W/cmd"; python3 "$W/srv.py" "$W/cmd" & SP=$!
cmd() { CID=$((CID+1)); printf '%s\n%s' "$CID" "$1" > "$W/cmd.tmp"; mv "$W/cmd.tmp" "$W/cmd"; note "cmd $CID $1"; sleep 1; }
SESSION="(document.querySelector('[data-sid=\"6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11\"]')||document.querySelector('[data-sid]')).click()"
FILES="document.querySelector('.project-files-entry[aria-label=\"Project files\"]').click()"
NOFILES="window.deactivateProjectFiles&&window.deactivateProjectFiles()"
HOME_="window.navigateUp&&window.navigateUp()"
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if 'Duo' in t['name']][-1])")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any('Duo' in t['name'] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
U=$(xcrun simctl create duo "$TYPE" "$RT"); t 60 xcrun simctl boot "$U"; t 300 xcrun simctl bootstatus "$U" -b > /dev/null; sleep 10
note "device $TYPE $RT $U"
xcrun simctl ui "$U" appearance dark
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 > /dev/null 2>&1
t 120 xcrun simctl install "$U" "$IN/app27/Baton.app"
xcrun simctl spawn "$U" log stream --style compact --predicate 'eventMessage CONTAINS "BATONPROBE" OR eventMessage CONTAINS "Terminating app"' > "$D/probe.log" 2>&1 &
LP=$!
open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20
t 90 xcrun simctl launch "$U" com.batonai.app > "$D/launch.txt" 2>&1; note "launch: $(cat "$D/launch.txt")"; sleep 15
if pgrep -f "Baton.app/Baton" > /dev/null; then note "alive after launch"; else note "NOT-RUNNING after launch"
  t 40 xcrun simctl launch --console-pty "$U" com.batonai.app > "$D/console.txt" 2>&1; note "console relaunch rc=$?"
  t 30 xcrun simctl launch "$U" com.batonai.app >> "$D/launch.txt" 2>&1; sleep 12; fi
DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"
press() { t 30 "$W/click" press "$DHP" "$1" >> "$D/clicks.txt" 2>&1; note "press $1: $(tail -1 "$D/clicks.txt")"; }
N=0
shot() { N=$((N+1)); local n=$(printf %02d $N)-$1
  for disp in 1 3; do t 20 xcrun simctl io "$U" screenshot --display=$disp "$S/$n-d$disp.png" > /dev/null 2>&1; done
  note "STILL $n"; }
RP=()
rec() { for disp in "$@"; do xcrun simctl io "$U" recordVideo --codec=h264 --display=$disp --force "$V/$CLIP-d$disp.mp4" > "$D/rec-$CLIP-d$disp.txt" 2>&1 & RP+=($!); done
  for _ in $(seq 50); do grep -q "Recording started" "$D/rec-$CLIP-d${!#}.txt" 2>/dev/null && break; sleep 0.1; done; note "REC START $CLIP $*"; }
stop() { for p in "${RP[@]}"; do kill -INT "$p" 2>/dev/null; done
  for _ in $(seq 100); do alive=0; for p in "${RP[@]}"; do kill -0 "$p" 2>/dev/null && alive=1; done; [ $alive = 0 ] && break; sleep 0.1; done
  for p in "${RP[@]}"; do kill -9 "$p" 2>/dev/null; done; RP=(); note "REC STOP $CLIP"; }
rot4() { press "Rotate Right"; sleep 2; press "Rotate Right"; sleep 2; press "Rotate Right"; sleep 3; } # completes a full turn after one Rotate Right
shot 00-home-closed
panel() { grep "dylib) BATONPROBE cls=TaoUIWindow" "$D/probe.log" | tail -1 | sed 's/.*panel=//'; }
files_on() { for _ in 1 2 3; do [ "$(panel)" = projectFilesPage ] && break; cmd "$FILES"; sleep 4; done; note "panel=$(panel)"; }
mark() { note "MARK $1"; }
if [ -n "${FINAL:-}" ]; then
  BOTTOM="var c=document.getElementById('content');c.scrollTop=c.scrollHeight"
  cmd "$SESSION"; sleep 3; press Open; sleep 5; cmd "$NOFILES"; sleep 2; shot f0-open-session
  CLIP=c4-book-flat; rec 3; sleep 1.5; press "Partially Open"; mark book; sleep 4; press Open; mark flat; sleep 3.5; stop
  shot f1-after-book-flat
  press "Partially Open"; sleep 4; shot f1b-book; press Open; sleep 4; shot f1c-flat-again
  press "Rotate Right"; sleep 4; shot f2-inner-portrait
  CLIP=c5-tabletop; rec 3; sleep 1.5; press "Partially Open"; mark tabletop; sleep 4; press Open; mark flat; sleep 3.5; stop
  shot f3-after-tabletop
  press "Rotate Right"; sleep 2; press "Rotate Right"; sleep 2; press "Rotate Right"; sleep 3
  press Closed; sleep 5; cmd "$BOTTOM"; sleep 2; shot f4-closed-bottom
  CLIP=c7-bottom; rec 3; sleep 1; for st in Open "Rotate Right" "Rotate Right" "Partially Open" Open Closed; do press "$st"; mark "c7 $st"; sleep 1.5; done; stop
  shot f5-c7-end-closed
  # same sequence again with a still per step (gap check)
  cmd "$BOTTOM"; sleep 2; i=0
  for st in Open "Rotate Right" "Rotate Right" "Partially Open" Open Closed; do i=$((i+1)); press "$st"; sleep 3; mark "seq $i $st"; shot "f6-$i-${st// /}"; done
  kill $LP $SP 2>/dev/null; pkill -f "log stream"; t 60 xcrun simctl shutdown all; exit 0
fi
if [ -n "${ONLY6:-}" ]; then
  cmd "$SESSION"; sleep 3; press Open; sleep 5
  for k in 1 2; do files_on; shot 6-$k-open-files; CLIP=c6a-fold-back-files-$k; rec 1; sleep 1.5; press Closed; sleep 6; stop
    sleep 2; shot 6-$k-closed-after; note "after fold: $(grep 'dylib) BATONPROBE cls=TaoUIWindow' "$D/probe.log" | tail -1 | sed 's/.*win=\({{[^}]*}, {[^}]*}}\).*/\1/') panel=$(panel)"
    press Open; sleep 5; done
  kill $LP $SP 2>/dev/null; pkill -f "log stream"; t 60 xcrun simctl shutdown all; exit 0
fi
# 1. outer display: Home -> Session -> Files (rail) -> back
CLIP=c1-outer-home-session-files; rec 1; sleep 1.5; cmd "$SESSION"; sleep 2.5; cmd "$FILES"; sleep 2.5; cmd "$NOFILES"; sleep 1.5; stop
shot 01-outer-session; cmd "$FILES"; sleep 2; shot 02-outer-files
# 2. unfold with Files open
CLIP=c2-unfold-files; rec 3; sleep 1.5; press Open; sleep 7; stop
shot 03-open-files-docked
# 3. Open -> Rotate Right (inner portrait) with Files docked
CLIP=c3-rotate-inner-files; rec 3; sleep 1.5; press "Rotate Right"; sleep 6; stop
shot 04-inner-portrait-files
rot4; shot 05-open-landscape-back
# 4. Session without tool: Open -> Partially Open (book) -> Open
cmd "$NOFILES"; sleep 2; shot 06-open-session-notool
CLIP=c4-book; rec 3; sleep 1.5; press "Partially Open"; sleep 4; press Open; sleep 3; stop
press "Partially Open"; sleep 4; shot 07-book-session; press Open; sleep 3
# 5. inner portrait: Partially Open (tabletop) -> Open
press "Rotate Right"; sleep 4; shot 08-inner-portrait-session
CLIP=c5-tabletop; rec 3; sleep 1.5; press "Partially Open"; sleep 4; press Open; sleep 3; stop
press "Partially Open"; sleep 4; shot 09-tabletop-session; press Open; sleep 3
rot4; shot 10-open-landscape-back2
# 6a. fold back with a docked tool
cmd "$FILES"; sleep 3; shot 11-open-files-docked-again
CLIP=c6a-fold-back-files; rec 1; sleep 1.5; press Closed; sleep 6; stop
shot 12-closed-after-fold-files
# 6b. unfold again, no tool, fold back
press Open; sleep 5; cmd "$NOFILES"; sleep 3; shot 13-open-notool-before-fold
CLIP=c6b-fold-back-notool; rec 1; sleep 1.5; press Closed; sleep 6; stop
shot 14-closed-after-fold-notool
cmd "$HOME_"; sleep 3; shot 15-closed-home
pgrep -f "Baton.app/Baton" > /dev/null && note alive || note NOT-RUNNING
kill $LP $SP 2>/dev/null; pkill -f "log stream"
t 90 xcrun simctl spawn "$U" log show --last 20m --style compact --predicate 'process == "Baton" OR eventMessage CONTAINS "com.batonai"' > "$D/log-baton.txt" 2>&1
find ~/Library/Logs/DiagnosticReports "$HOME/Library/Developer/CoreSimulator/Devices/$U/data/Library/Logs/CrashReporter" -name "Baton*" -exec cp {} "$D/" \; 2>/dev/null
t 60 xcrun simctl shutdown all
exit 0
