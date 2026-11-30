#!/bin/bash
# Reproduce baton-dsh-desktop-postmortem.md on a fresh Mac with only DSH Desktop installed.
set -u
OUT="$1"; mkdir -p "$OUT"
LAB="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$LAB/../.." && pwd)"
P() { node "$LAB/probe.mjs" "$@" 2>&1; }
step() { echo; echo "################ $*"; }
exec > >(tee "$OUT/run.log") 2>&1

step S0 environment
sw_vers; uname -m; which -a node; node --version
DMG_URL=https://download.deepseek.com/desktop/dsh-latest-macos-$( [ "$(uname -m)" = arm64 ] && echo arm64 || echo x64 ).dmg
curl -fsSIL "$DMG_URL" | grep -i 'content-disposition\|content-length'
curl -fsSL -o /tmp/dsh.dmg "$DMG_URL"
MNT=$(hdiutil attach -nobrowse -noautoopen /tmp/dsh.dmg | awk -F'\t' '/\/Volumes\//{print $NF}')
ls "$MNT"; cp -R "$MNT"/*.app /Applications/; hdiutil detach "$MNT" -quiet
APP=$(ls -d /Applications/DeepSeek*Harness*.app | head -1); echo "APP=$APP"
plutil -p "$APP/Contents/Info.plist" | grep -i 'CFBundleShortVersionString\|CFBundleIdentifier'

step S1 what the desktop app ships
find "$APP/Contents/Resources" -maxdepth 4 -name 'dsh' -o -maxdepth 4 -name '*.asar' | head
LAUNCHER=$(find "$APP/Contents/Resources" -path '*cli/bin/dsh' | head -1); echo "LAUNCHER=$LAUNCHER"
file "$LAUNCHER"; head -40 "$LAUNCHER"
ls -la "$APP/Contents/Resources" | head -30
"$LAUNCHER" --version 2>&1 | head -3
"$LAUNCHER" --help 2>&1 | grep -i 'profile\|patch' | head
node -e "try{require('fs').readdirSync(process.argv[1])}catch(e){console.log('readdir app.asar/dsh:',e.code)}" "$APP/Contents/Resources/app.asar/dsh"
find / -path '*/node_modules/@deepseek-ai/dsh/package.json' 2>/dev/null | grep -v "^$APP" | head

step S2 first GUI launch of the desktop app: what it writes under ~/.dsh
ls -la ~/.dsh 2>&1 | head
open -a "$APP"; sleep 30
screencapture -x "$OUT/desktop-first-launch.png"
find ~/.dsh -maxdepth 3 2>/dev/null | grep -v '/sessions/' | head -60
for f in ~/.dsh/profiles/*/cordis.patch.yml; do echo "== $f"; cat "$f"; done 2>/dev/null
ls ~/.dsh/.credentials.yaml 2>&1
osascript -e "quit app \"$(basename "$APP" .app)\"" 2>/dev/null; sleep 3; pkill -f "$APP" 2>/dev/null; true

step S3 Bridge discovery with desktop only, before and after the "dsh command" symlink
cd "$REPO/bridge" && npm ci --no-audit --no-fund >/dev/null 2>&1 && echo "bridge npm ci ok"; cd "$REPO"
P find
P adapter
sudo mkdir -p /usr/local/bin && sudo ln -sf "$LAUNCHER" /usr/local/bin/dsh && ls -la /usr/local/bin/dsh
dsh --version 2>&1 | head -2
P find
echo "-- node <launcher> (Baton's node+bin spawn shape on the launcher itself):"
node "$LAUNCHER" --version 2>&1 | head -5

step S4 postmortem shim: npm layout + process.execve to the launcher
SHIM=~/.npm-global/lib/node_modules/@deepseek-ai/dsh; mkdir -p "$SHIM/lib" ~/.npm-global/bin
VER=$("$LAUNCHER" --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+[^ ]*' | head -1)
printf '{"name":"@deepseek-ai/dsh","version":"%s","bin":{"dsh":"lib/bin.js"}}\n' "$VER" > "$SHIM/package.json"
printf '#!/usr/bin/env node\nconst L=%s;\nprocess.execve(L,[L,...process.argv.slice(2)],process.env);\n' "$(node -p 'JSON.stringify(process.argv[1])' "$LAUNCHER")" > "$SHIM/lib/bin.js"
ln -sf "$SHIM/lib/bin.js" ~/.npm-global/bin/dsh
node "$SHIM/lib/bin.js" --version
P find

step S5 ACP through the shim with the stock acp profile: model route
P defaultModel
P acp-new /tmp/sid-official
SID=$(cat /tmp/sid-official 2>/dev/null); echo "SID=$SID"
P adapter

step S6 defaultModel regex vs the desktop patch shape
mkdir -p ~/.dsh/profiles/desktop
if ! grep -q agent-default-model ~/.dsh/profiles/desktop/cordis.patch.yml 2>/dev/null; then
  echo "(app wrote no desktop default model; using the postmortem's shape)"
  printf -- '- id: agent-default-model\n  name: "@deepseek-ai/dsh-agent-default-model"\n  config:\n    provider: deepseek-account\n    model: deepseek-flash\n    reasoningEffort: high\n' > ~/.dsh/profiles/desktop/cordis.patch.yml.lab
  DESK=~/.dsh/profiles/desktop/cordis.patch.yml.lab
  cp "$DESK" ~/.dsh/profiles/desktop/cordis.patch.yml.lab-check
  DSH_HOME_CHECK=$(mktemp -d); mkdir -p "$DSH_HOME_CHECK/profiles/desktop"; cp "$DESK" "$DSH_HOME_CHECK/profiles/desktop/cordis.patch.yml"
  DSH_HOME="$DSH_HOME_CHECK" P defaultModel
else
  P defaultModel
fi

step S7 postmortem fix 4.2: acp default model to deepseek-account
mkdir -p ~/.dsh/profiles/acp
[ -f ~/.dsh/profiles/acp/cordis.patch.yml ] && { echo "existing acp patch:"; cat ~/.dsh/profiles/acp/cordis.patch.yml; cp ~/.dsh/profiles/acp/cordis.patch.yml /tmp/acp.bak; }
printf -- '- id: agent-default-model\n  config:\n    provider: deepseek-account\n    model: deepseek-flash\n    reasoningEffort: high\n' > ~/.dsh/profiles/acp/cordis.patch.yml
cat ~/.dsh/profiles/acp/cordis.patch.yml
P defaultModel
P acp-new /tmp/sid-account '["deepseek-account","deepseek-flash"]'
P adapter

step S8 resume the session created in S5 after the fix
[ -n "$SID" ] && P acp-resume "$SID"

step S9 best practice candidate: spawn the Desktop launcher directly, fd 3 ask_user_question
rm -f ~/.dsh/profiles/acp/cordis.patch.yml.lab*; [ -f /tmp/acp.bak ] && cp /tmp/acp.bak ~/.dsh/profiles/acp/cordis.patch.yml
DSH_LAUNCHER="$LAUNCHER" P acp-new /tmp/sid-direct
echo "-- through the /usr/local/bin/dsh symlink, with ask_user_question:"
DSH_LAUNCHER=/usr/local/bin/dsh ASK=1 P acp-new /tmp/sid-ask
echo "-- through the npm shim, with ask_user_question:"
ASK=1 P acp-new /tmp/sid-ask2

cp -R ~/.dsh "$OUT/dsh-home" 2>/dev/null; rm -f "$OUT/dsh-home/.credentials.yaml"
echo; echo "################ done"
