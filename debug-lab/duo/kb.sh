#!/bin/bash
# kb.sh <apps dir> <out> <ipad11|ipad13|duo|iphone>: keyboard open -> type -> close clips with docked tools.
# The store-shots mock has no terminal backend ("Remote terminal timed out"), so terminal typing is not covered.
# Apps: <apps>/appN (combined native + web PR build), <apps>/app26 (A). rotprobe.dylib logs keyboard notes + 10 Hz layout
# traces; the XCUITest testType taps the target, types, closes and logs MARK epochs (clips are trimmed on Linux).
set -uo pipefail
IN="$1"; OUT="$2"; PROFILE="$3"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d" "$OUT/video"; D="$OUT/d"
t() { perl -e 'alarm shift; exec @ARGV' "$@"; }
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app
note() { echo "$(date +%s.%N | cut -c1-14) $(date +%T) $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; cp -R "$LAB/uitest" "$W"
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > /dev/null 2>&1
(cd "$W" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
t 900 xcodebuild build-for-testing -project "$W/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun | head -1)
xcrun -sdk iphonesimulator clang -dynamiclib -fobjc-arc -target arm64-apple-ios15.0-simulator -framework UIKit -framework WebKit \
  "$LAB/rotprobe.m" -o "$W/rotprobe.dylib" > "$D/dylib-build.txt" 2>&1; note "dylib rc=$?"; codesign -f -s - "$W/rotprobe.dylib"
t 300 xcrun swiftc -O "$LAB/click.swift" -o "$W/click" > "$D/click-build.txt" 2>&1; note "click rc=$?"

case $PROFILE in final|unfold) DEV='iPhone Duo';; ipad11) DEV='iPad Pro 11-inch (M5)';; ipad13) DEV='iPad Pro 13-inch (M5)';; duo) DEV='iPhone Duo';; iphone) DEV='iPhone 17 Pro Max';; esac
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
for k in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction KeyboardDidShowProductivityTutorial; do
  xcrun simctl spawn "$U" defaults write com.apple.keyboard.preferences $k -bool true; done
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
xcrun simctl ui "$U" appearance dark
xcrun simctl io "$U" enumerate > "$D/enumerate.txt" 2>&1

DISP=""
shot() { t 20 xcrun simctl io "$U" screenshot $DISP "$OUT/shots/$1.png" > /dev/null 2>&1; }
cmd() { echo "$1" > "$W/rot.cmd"; sleep 1; }
js() { cmd "js:$1"; }
stop() { xcrun simctl terminate "$U" $BID > /dev/null 2>&1; sleep 2; }
LP=""
install() { # install <A|N>
  [ -n "$LP" ] && kill $LP 2> /dev/null
  local app="$IN/appN/Baton.app"; [ "$1" = A ] && app="$IN/app26/Baton.app"
  xcrun simctl uninstall "$U" $BID > /dev/null 2>&1; xcrun simctl install "$U" "$app"; note "installed $1"
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "erminat")' > "$D/log-$1.txt" 2>&1 &
  LP=$!
  launch "$1-first"; sleep 12; stop
}
launch() { SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$W/rotprobe.dylib" SIMCTL_CHILD_ROTLAB_CMD="$W/rot.cmd" xcrun simctl launch "$U" $BID > "$D/launch-$1.txt" 2>&1
  note "launch $1 $(cat "$D/launch-$1.txt")"; }
session() { # session <A|N>: Session page (duo-tour scene 1)
  local c db; c=$(xcrun simctl get_app_container "$U" $BID data); db=$(find "$c/Library/WebKit" -name localstorage.sqlite3 | head -1)
  [ -n "$db" ] && sqlite3 "$db" "insert or replace into ItemTable(key, value) values('duoN', cast(x'3100' as blob))"
  launch "$1-session"; sleep 10
  # The tour's counter is not reliable on iPad: route to the Session directly.
  js "if(!/6f1c2b9e/.test(location.hash))location.hash='#/pc-mac/-Users-alex-code-storefront/6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11'"; sleep 6
  cmd "dump-session"
}
page_ok() { # page_ok <A|N>: the Session page is rendered (not a blank WebView after a WebKit GPU-process hang)
  cmd "check-page"; sleep 2
  grep "(rotprobe.dylib) ROTLAB check-page js\[0\]" "$D/log-$1.txt" | tail -1 | grep -q '"ch":[1-9]'
}
session_ok() { # session_ok <A|N>: session, and once more after rebooting the simulator if the page is blank
  session $1
  page_ok $1 && return 0
  note "page blank ($1): rebooting the simulator"; shot "$1-blank-page"
  xcrun simctl shutdown "$U"; sleep 5; xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
  kill $LP 2> /dev/null
  xcrun simctl spawn "$U" log stream --style compact --predicate 'process == "Baton" AND (eventMessage CONTAINS "ROTLAB" OR eventMessage CONTAINS "erminat")' >> "$D/log-$1.txt" 2>&1 &
  LP=$!
  session $1
  page_ok $1 && note "page ok after reboot ($1)" || note "page still blank ($1)"
}
term_center() { # center of the docked terminal screen from the latest trace (points)
  grep "ROTLAB trace {" "$D/log-$1.txt" | tail -1 | sed 's/.*ROTLAB trace //' | python3 -c "
import json,sys
try:
  r=json.loads(sys.stdin.read()); x,y,w,h=r['term']; print(int(x+w/2), int(y+h/2))
except Exception: print('')"
}
REC=""
clip() { # clip <name> <A|N> <target> [KEY=VALUE ...]: record the display, run testType
  local name=$1 v=$2 target=$3; shift 3
  local tap=""; [ "$target" = terminal ] && tap=$(term_center $v)
  local go="$W/go-$name"; rm -f "$go"
  local envs=(TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$name" TEST_RUNNER_TARGET="$target" TEST_RUNNER_GO="$go")
  [ -n "$tap" ] && envs+=(TEST_RUNNER_TAPX="${tap% *}" TEST_RUNNER_TAPY="${tap#* }")
  for kv in "$@"; do envs+=("TEST_RUNNER_$kv"); done
  env "${envs[@]}" perl -e 'alarm shift; exec @ARGV' 240 xcodebuild test-without-building -xctestrun "$XCTR" -destination "id=$U" \
    -only-testing:LabUITests/Tour/testType > "$D/xctest-$name.txt" 2>&1 &
  local XP=$!
  # Record only the interaction (the runner's own start-up is not in the clip); never kill the recorder by alarm.
  for _ in $(seq 600); do grep -q "MARK ready" "$OUT/shots/$name-ui.txt" 2> /dev/null && break; kill -0 $XP 2> /dev/null || break; sleep 0.1; done
  xcrun simctl io "$U" recordVideo --codec=h264 $DISP --force "$OUT/video/$name.mp4" 2> "$D/rec-$name.txt" &
  REC=$!
  for _ in $(seq 50); do grep -q "Recording started" "$D/rec-$name.txt" && break; sleep 0.1; done
  # The trace starts with the interaction (the test taps ~1 s after the go file).
  echo "trace:22" > "$W/rot.cmd"; note "rec-start $name"; touch "$go"
  if [ -n "${MACSHOT:-}" ]; then
    (for _ in $(seq 600); do grep -q "MARK typed" "$OUT/shots/$name-ui.txt" 2> /dev/null && break; sleep 0.1; done; macshot "$MACSHOT") &
  fi
  # xterm without a backend may not take focus from a tap: focus its textarea from script as well.
  [ "$target" = terminal ] && (sleep 3; echo "js:document.querySelector('#projectTerminalPage .xterm-helper-textarea')?.focus()" > "$W/rot.cmd") &
  wait $XP; note "clip $name rc=$? tap=[$tap]"
  sleep 1; kill -INT $REC; for _ in $(seq 100); do kill -0 $REC 2> /dev/null || break; sleep 0.2; done; note "rec-stop $name"
  shot "$name-end"
}
DH="$XC/Contents/Applications/DeviceHub.app"; DHP=""
hub() { open -a "$DH" --args -CurrentDeviceUDID "$U"; sleep 20; DHP=$(pgrep -x DeviceHub | head -1); note "DeviceHub pid=$DHP"
  t 30 "$W/click" ax "$DHP" > "$D/ax.txt" 2>&1; }
press() { # one retry: AX calls into Device Hub sometimes hang
  for try in 1 2; do
    t 45 "$W/click" press "$DHP" "$1" >> "$D/clicks.txt" 2>&1 && break
    note "press $1 try $try failed"; sleep 3
  done
  note "press $1: $(tail -1 "$D/clicks.txt")"; sleep 7; }
winw() { cmd "dump-win"; sleep 1; grep "(rotprobe.dylib) ROTLAB dump-win native" "$D/log-N.txt" | tail -1 | sed 's/.* win={{0, 0}, {\([0-9.]*\),.*/\1/'; }
tools_off() { js "window.closeProjectTerminal?.();window.deactivateProjectFiles?.();"; sleep 2; }
files() { tools_off; js "window.openProjectFiles()"; sleep 4; cmd "dump-files"; }
terminal() { tools_off; js "window.openProjectTerminalPage()"; sleep 6; cmd "dump-terminal"; }

case $PROFILE in
  unfold)
    # Fold/unfold investigation: simulator-side (simctl, display 3 / 1) and Mac-screen (ffmpeg) recordings at once,
    # for Baton (N), Settings, Safari and A, plus N in light; press times in timeline.txt, window/canvas trace in the log.
    U2="$OUT/unfold"; mkdir -p "$U2"
    defaults write com.apple.CrashReporter DialogType -string none; defaults write com.apple.CrashReporter UseUNC 1
    (brew install ffmpeg > "$D/brew-ffmpeg.txt" 2>&1; echo "brew ffmpeg rc=$?" >> "$D/brew-ffmpeg.txt") &
    install N; session_ok N; hub
    t 20 "$W/click" fit "$DHP" > "$D/fit.txt" 2>&1; t 20 "$W/click" pressany "$DHP" "hide sidebar" >> "$D/fit.txt" 2>&1
    t 20 "$W/click" menu "$DHP" "zoom to fit" >> "$D/fit.txt" 2>&1
    for _ in $(seq 150); do grep -q "brew ffmpeg rc" "$D/brew-ffmpeg.txt" 2> /dev/null && break; sleep 2; done; note "$(tail -1 "$D/brew-ffmpeg.txt")"
    ffmpeg -hide_banner -f avfoundation -list_devices true -i "" > "$D/avf-devices.txt" 2>&1
    SCR=$(grep -m1 "Capture screen 0" "$D/avf-devices.txt" | sed -E 's/.*\[([0-9]+)\] Capture screen.*/\1/'); note "screen index [$SCR]"
    fold() { # fold <tag> <Open|Closed>: both recordings around one press
      local tag=$1 pose=$2 disp=3; [ $pose = Closed ] && disp=1
      xcrun simctl io "$U" recordVideo --codec=h264 --display=$disp --force "$U2/$tag-sim.mp4" 2> "$D/rec-$tag.txt" &
      local R1=$!
      for _ in $(seq 50); do grep -q "Recording started" "$D/rec-$tag.txt" && break; sleep 0.1; done; note "sim-rec-start $tag"
      if command -v ffmpeg > /dev/null; then
        ffmpeg -hide_banner -y -f avfoundation -framerate 30 -capture_cursor 0 -i "${SCR:-1}:none" -t 9 -pix_fmt yuv420p "$U2/$tag-mac.mp4" > "$D/ff-$tag.txt" 2>&1 &
      else screencapture -v -V 9 -x "$U2/$tag-mac.mov" > "$D/sc-$tag.txt" 2>&1 & fi
      local R2=$!; note "mac-rec-start $tag"
      [ -n "${TRACE:-}" ] && echo "trace:9" > "$W/rot.cmd"
      sleep 1; note "press $tag $pose"; t 30 "$W/click" press "$DHP" "$pose" >> "$D/clicks.txt" 2>&1; note "pressed $tag"
      wait $R2; kill -INT $R1; for _ in $(seq 60); do kill -0 $R1 2> /dev/null || break; sleep 0.2; done; note "rec-stop $tag"
      sleep 3
    }
    app() { xcrun simctl launch "$U" "$1" > /dev/null 2>&1; sleep 8; }
    TRACE=1 fold N-open Open; TRACE=1 fold N-close Closed
    app com.apple.Preferences; fold Settings-open Open; fold Settings-close Closed
    app com.apple.mobilesafari; fold Safari-open Open; fold Safari-close Closed
    # N in light (web theme + system appearance): is the gap white (our canvas) or black (system)?
    launch N-relaunch; sleep 10; js "window.batonTheme&&batonTheme.set('light')"; xcrun simctl ui "$U" appearance light; sleep 4
    TRACE=1 fold N-light-open Open; TRACE=1 fold N-light-close Closed
    xcrun simctl ui "$U" appearance dark
    install A; session A; sleep 4; fold A-open Open; fold A-close Closed
    ;;
  final)
    # Release shots on the Duo: closed (outer), the unfold (whole Mac screen), open landscape, open portrait, keyboards.
    F="$OUT/final"; mkdir -p "$F"
    # The store-shots Files/Git answers: live.mjs on the fake HOME, at http://localhost:1 (the mock asks port+1 of tauri://).
    ROOT="$(cd "$LAB/../.." && pwd)"
    (cd "$ROOT/bridge" && npm ci --silent > "$D/bridge-npm.txt" 2>&1)
    "$ROOT/debug-lab/shots/make-repo.sh" "$ROOT/debug-lab/shots/h-mac" > "$D/make-repo.txt" 2>&1
    (cd "$ROOT/debug-lab/shots" && sudo env PATH="$PATH" PORT=1 HOME="$PWD/h-mac" node live.mjs > "$D/live.txt" 2>&1 &)
    sleep 3; curl -s -X POST -d '{"method":"project_files","params":{"operation":"list","projectHash":"-Users-alex-code-storefront","path":""}}' http://localhost:1/ | head -c 300 > "$D/live-probe.txt"
    clean() { js "document.getElementById('duo-readout')?.style.setProperty('display','none')"; }
    # Deliverable: the whole Mac screen (Device Hub window with the device frame) + the window rect for cropping;
    # the simctl display capture is kept as an extra.
    nodialogs() { pkill -f "Problem Reporter" 2> /dev/null; pkill -x UserNotificationCenter 2> /dev/null
      osascript -e 'tell application "System Events" to repeat with p in (every process whose name contains "Problem Reporter") to tell p to click button "Ignore" of window 1' > /dev/null 2>&1; true; }
    macshot() { local try; nodialogs; sleep 0.5; for try in 1 2 3 4; do rm -f "$F/$1-mac.png"; screencapture -x "$F/$1-mac.png" 2>> "$D/screencapture.txt"
        [ -s "$F/$1-mac.png" ] && break; note "screencapture $1 try $try empty"; sleep 2; done
      t 20 "$W/click" win "$DHP" | grep WIN > "$F/$1-win.txt"; note "mac $1 $(stat -f%z "$F/$1-mac.png" 2> /dev/null) $(cat "$F/$1-win.txt")"; }
    fshot() { local n=$1; clean; sleep 1; macshot "$n"
      for try in 1 2; do t 20 xcrun simctl io "$U" screenshot $DISP "$F/$n-sim.png" > /dev/null 2>&1; [ -s "$F/$n-sim.png" ] && break; sleep 2; done
      note "final $n $(stat -f%z "$F/$n-sim.png" 2> /dev/null)"; }
    home() { js "sessionStorage.setItem('duoScene','home');sessionStorage.removeItem('baton-nav');history.replaceState(null,'',location.pathname);location.reload()"; sleep 9; }
    sess() { js "sessionStorage.setItem('duoScene','session');location.hash='#/pc-mac/-Users-alex-code-storefront/6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';location.reload()"; sleep 9; }
    # No crash-reporter dialogs over the desktop (a simulator app crashing must not cover the shots).
    defaults write com.apple.CrashReporter DialogType -string none; defaults write com.apple.CrashReporter UseUNC 1
    (brew install ffmpeg > "$D/brew-ffmpeg.txt" 2>&1; echo "brew ffmpeg rc=$?" >> "$D/brew-ffmpeg.txt") &
    install N; session_ok N; hub
    # A larger desktop if the virtual display offers one, then Device Hub fills it.
    (brew install jakehilborn/jakehilborn/displayplacer > "$D/displayplacer.txt" 2>&1 && displayplacer list >> "$D/displayplacer.txt" 2>&1
     MODE=$(grep -E "mode [0-9]+: res:" "$D/displayplacer.txt" | sed -E 's/.*res:([0-9]+)x([0-9]+).*/\1 \2/' | sort -n -k1 | tail -1)
     ID=$(grep -m1 "Persistent screen id" "$D/displayplacer.txt" | awk '{print $NF}')
     [ -n "$MODE" ] && [ -n "$ID" ] && displayplacer "id:$ID res:${MODE% *}x${MODE#* }" >> "$D/displayplacer.txt" 2>&1) || true
    sleep 3; t 20 "$W/click" fit "$DHP" > "$D/fit.txt" 2>&1; sleep 3; cat "$D/fit.txt" >> "$D/timeline.txt"
    # Device Hub: no sidebar, device zoomed to fit the window.
    zoomfit() { t 20 "$W/click" pressany "$DHP" "hide sidebar" >> "$D/zoom.txt" 2>&1
      t 30 "$W/click" menus "$DHP" > "$D/menus.txt" 2>&1
      for m in "zoom to fit" "fit to window" "fit screen" "scale to fit" "fit"; do
        t 20 "$W/click" menu "$DHP" "$m" >> "$D/zoom.txt" 2>&1; tail -1 "$D/zoom.txt" | grep -q "NOT FOUND" || break; done
      tail -1 "$D/zoom.txt" | grep -q "NOT FOUND" && t 20 "$W/click" pressany "$DHP" "fit" >> "$D/zoom.txt" 2>&1
      t 20 "$W/click" menu "$DHP" "zoom in" >> "$D/zoom.txt" 2>&1
      sleep 2; t 30 "$W/click" ax "$DHP" > "$D/ax-after-zoom.txt" 2>&1; note "zoom: $(tr '\n' ' ' < "$D/zoom.txt" | tail -c 300)"; }
    zoomfit
    DISP="--display=1"
    home; fshot 01-closed-home
    sess; page_ok N || { note "closed session blank, relaunch"; stop; session_ok N; }; fshot 02-closed-session
    # The unfold, recorded from the Mac screen with Device Hub visible.
    for _ in $(seq 90); do grep -q "brew ffmpeg rc" "$D/brew-ffmpeg.txt" 2> /dev/null && break; sleep 2; done; note "$(tail -1 "$D/brew-ffmpeg.txt")"
    ffmpeg -hide_banner -f avfoundation -list_devices true -i "" > "$D/avf-devices.txt" 2>&1
    SCR=$(grep -m1 "Capture screen 0" "$D/avf-devices.txt" | sed -E 's/.*\[([0-9]+)\] Capture screen.*/\1/')
    note "avfoundation screen index [$SCR]"
    nodialogs
    if command -v ffmpeg > /dev/null; then
      ffmpeg -hide_banner -y -f avfoundation -framerate 30 -capture_cursor 0 -i "${SCR:-1}:none" -t 11 -pix_fmt yuv420p "$F/03-unfold.mp4" > "$D/ffmpeg-unfold.txt" 2>&1 &
    else
      screencapture -v -V 11 -x "$F/03-unfold.mov" > "$D/screencapture-v.txt" 2>&1 &
    fi
    SC=$!; sleep 2; press Open; wait $SC; note "unfold recorded rc=$? $(ls -la "$F"/03-unfold.* 2> /dev/null | awk '{print $5, $9}')"
    t 20 "$W/click" win "$DHP" | grep WIN > "$F/03-unfold-win.txt"; zoomfit
    w=$(winw); [ "${w%.*}" -lt 700 ] 2> /dev/null && { note "still outer ($w), pressing Open again"; press Open; w=$(winw); }
    t 20 "$W/click" fit "$DHP" >> "$D/fit.txt" 2>&1; sleep 2
    DISP="--display=3"; page_ok N || { note "open session blank, relaunch"; stop; session_ok N; }
    fshot 05-open-session
    files; fshot 06-open-files-docked
    clean; MACSHOT=09-kb-landscape-files-docked clip kb-final-open-landscape-files N composer
    tools_off; clean; MACSHOT=10-kb-landscape-no-panel clip kb-final-open-landscape-nopanel N composer
    home; fshot 04-open-home
    press "Rotate Right"; t 20 "$W/click" fit "$DHP" >> "$D/fit.txt" 2>&1; zoomfit; sess
    files; fshot 07-portrait-files-docked
    clean; MACSHOT=11-kb-portrait-files-docked clip kb-final-portrait-files N composer
    tools_off; clean; MACSHOT=12-kb-portrait-no-panel clip kb-final-portrait-nopanel N composer
    home; fshot 08-portrait-home
    screencapture -x "$F/mac-final.png"
    ;;
  ipad11)
    install A; session_ok A; clip kb-1-ipad11-A-portrait-fullscreen-composer A composer ORIENT=1; stop
    install N; session_ok N
    clip kb-1-ipad11-N-portrait-fullscreen-composer N composer ORIENT=1
    files; clip kb-1-ipad11-portrait-files-composer N composer ORIENT=1
    ;;
  ipad13)
    install A; session A; clip kb-1-ipad13-A-landscape-fullscreen-composer A composer ORIENT=3; stop
    install N; session N
    files; clip kb-1-ipad13-landscape-files-composer N composer ORIENT=3
    ;;
  iphone)
    for v in A N; do
      install $v; session $v
      clip kb-6-iphone17pm-$v-portrait-composer $v composer ORIENT=1
      stop
    done
    ;;
  duo)
    install N; session N; hub
    press Open; w=$(winw); [ "${w%.*}" -lt 700 ] 2> /dev/null && { note "still outer ($w), pressing Open again"; press Open; w=$(winw); }
    note "after Open window width $w"; DISP="--display=3"; cmd "dump-open"
    files; clip kb-3-duo-inner-landscape-files-composer N composer
    press "Partially Open"; cmd "dump-book"
    clip kb-4-duo-book-files-composer N composer
    press Open; press Closed
    ;;
esac
stop; [ -n "$LP" ] && kill $LP 2> /dev/null
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
ls "$OUT/video"
true
