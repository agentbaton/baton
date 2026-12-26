#!/bin/bash
set -u
OUT=$1; SRC=$RUNNER_TEMP/src; mkdir -p "$OUT" "$SRC"; HERE=$(cd "$(dirname "$0")"; pwd)
sw_vers
cp /System/Library/CoreServices/DefaultDesktop.heic /tmp/d.heic; sips -s format png -Z 1000 /tmp/d.heic --out "$SRC/a.png" >/dev/null || screencapture -x "$SRC/a.png"
echo hello > "$SRC/b.txt"; ls -la "$SRC"
python3 -m venv /tmp/v && /tmp/v/bin/pip -q install python-pptx && /tmp/v/bin/python -c "
from pptx import Presentation
p=Presentation()
for i in range(3):
  s=p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text='语义智能层 %d'%i; s.placeholders[1].text='hello'
  s.shapes.add_picture('$SRC/a.png',0,0,3000000)
p.save('$HERE/site/lab.pptx')"
cat > /tmp/srv.py <<'P'
from http.server import *
class H(BaseHTTPRequestHandler):
  def c(s): s.send_response(200); s.send_header('Access-Control-Allow-Origin','*'); s.send_header('Access-Control-Allow-Methods','*'); s.send_header('Content-Length','0'); s.end_headers()
  do_OPTIONS=c
  def do_PUT(s): s.rfile.read(int(s.headers['content-length'])); s.c()
ThreadingHTTPServer(('127.0.0.1',8099),H).serve_forever()
P
python3 /tmp/srv.py 2>/dev/null & 
swiftc -O "$HERE/lab.swift" -o /tmp/lab || exit 1
run(){ echo "##### $1"; S=$(date '+%Y-%m-%d %H:%M:%S'); /tmp/lab "$HERE/site" "$SRC" 2>&1 | tee "$OUT/$1.log"
 log show --start "$S" --info --predicate '(subsystem == "com.apple.WebKit" OR process CONTAINS "WebKit" OR process == "lab") AND (eventMessage CONTAINS[c] "terminat" OR eventMessage CONTAINS[c] "invalid message" OR eventMessage CONTAINS[c] "crash" OR eventMessage CONTAINS[c] "MESSAGE_CHECK" OR eventMessage CONTAINS[c] "blob")' > "$OUT/$1.syslog" 2>&1; }
run system
if [[ $(sw_vers -productVersion) == 15* ]]; then
 (cd /tmp && npx -y playwright@1.53.0 install webkit) >/dev/null 2>&1; W=$(ls -d ~/Library/Caches/ms-playwright/webkit-2182); ls "$W"
 export DYLD_FRAMEWORK_PATH=$W DYLD_LIBRARY_PATH=$W __XPC_DYLD_FRAMEWORK_PATH=$W __XPC_DYLD_LIBRARY_PATH=$W
 run pw185
fi
sleep 5; cp ~/Library/Logs/DiagnosticReports/* "$OUT/" 2>/dev/null; ls "$OUT"
