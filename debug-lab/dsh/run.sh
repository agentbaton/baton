#!/bin/bash
# PR regression: desktop app only (no npm dsh, no shim, no API key), Bridge code from fix/dsh-desktop.
set -u
OUT="$1"; mkdir -p "$OUT"
LAB="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$LAB/../.." && pwd)"
P() { node "$LAB/probe.mjs" "$@" 2>&1; }
exec > >(tee "$OUT/run.log") 2>&1
sw_vers; uname -m; node --version
DMG_URL=https://download.deepseek.com/desktop/dsh-latest-macos-$( [ "$(uname -m)" = arm64 ] && echo arm64 || echo x64 ).dmg
curl -fsSL -o /tmp/dsh.dmg "$DMG_URL"
MNT=$(hdiutil attach -nobrowse -noautoopen /tmp/dsh.dmg | awk -F'\t' '/\/Volumes\//{print $NF}')
cp -R "$MNT"/*.app /Applications/; hdiutil detach "$MNT" -quiet
plutil -p /Applications/DeepSeek\ Harness.app/Contents/Info.plist | grep CFBundleShortVersionString
cd "$REPO/bridge" && npm ci --no-audit --no-fund >/dev/null 2>&1 && echo "bridge npm ci ok"; cd "$REPO"
echo "## before the app has run (no ~/.dsh)"; P find
open -a "/Applications/DeepSeek Harness.app"; sleep 30; osascript -e 'quit app "DeepSeek Harness"'; sleep 3; pkill -f "DeepSeek Harness.app" ; true
echo "## Bridge's own adapter, desktop only"; P find; P adapter
echo "## Bridge's own adapter, app open at the same time"; open -a "/Applications/DeepSeek Harness.app"; sleep 20; P adapter
pgrep -fl "runtime/cli\|--profile acp" || echo "no leftover dsh process"
