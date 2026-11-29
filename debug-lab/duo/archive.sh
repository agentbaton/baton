#!/bin/bash
# archive.sh <out> <xcode> <deployment target> <fix path|patch|no> [swift-rs version]: CI-equivalent unsigned release device archive.
set -uxo pipefail
OUT="$1"; XC="$2"; DT="$3"; SHIM="$4"; SRS="${5:-}"
mkdir -p "$OUT"
sudo xcode-select -s "/Applications/Xcode_$XC.app/Contents/Developer"
xcodebuild -version; swift --version
PBX=src-tauri/gen/apple/baton.xcodeproj/project.pbxproj
sed -i '' "s/IPHONEOS_DEPLOYMENT_TARGET = 15.0;/IPHONEOS_DEPLOYMENT_TARGET = $DT;/" "$PBX"
sed -i '' "s/    iOS: 15.0/    iOS: $DT/" src-tauri/gen/apple/project.yml
sed -i '' "s/\"minimumSystemVersion\": \"15.0\"/\"minimumSystemVersion\": \"$DT\"/" src-tauri/tauri.conf.json
[ "$SHIM" = path ] || sed -i '' 's#export PATH=\\"${SRCROOT:?}/bin:$PATH\\"\\n##' "$PBX"
grep -n "IPHONEOS_DEPLOYMENT_TARGET\|shellScript" "$PBX"; grep -n minimumSystemVersion src-tauri/tauri.conf.json
npm ci || exit 1
[ -z "$SRS" ] || CARGO_NET_OFFLINE=false cargo update --manifest-path src-tauri/Cargo.toml -p swift-rs --precise "$SRS" || exit 1
mkdir -p src-tauri/gen/apple/assets
PRE=""; [ "$SHIM" = path ] && PRE="$PWD/src-tauri/gen/apple/bin:"
[ "$SHIM" = patch ] && printf '\n[patch.crates-io]\nswift-rs = { path = "../debug-lab/duo/swift-rs" }\n' >> src-tauri/Cargo.toml && tail -3 src-tauri/Cargo.toml
# Rebuild every crate that runs swift-rs, so the cache cannot hide the Swift build.
cargo clean --manifest-path src-tauri/Cargo.toml --release --target aarch64-apple-ios -p tauri -p tauri-plugin-in-app-browser -p tauri-plugin-speech -p tauri-plugin-file-download -p tauri-plugin-preview-webview -p tauri-plugin-clipboard-manager -p tauri-plugin-push -p tauri-plugin-log -p tauri-plugin-opener -p tauri-plugin-barcode-scanner
date -u
START=$(date +%s)
PATH="$PRE$PATH" npm run tauri -- ios build --ci --no-sign --archive-only > "$OUT/build.log" 2>&1
RC=$?
echo "exit=$RC seconds=$(( $(date +%s) - START ))" | tee "$OUT/result.txt"
grep -n -E "error[:\[]|warning: .*deployment|deployment target|Undefined symbol|unable to resolve|BUILD|ARCHIVE" "$OUT/build.log" | head -80 | tee "$OUT/errors.txt"
[ $RC -eq 0 ] || { tail -120 "$OUT/build.log"; exit $RC; }
find "${CARGO_TARGET_DIR:-src-tauri/target}" -path "*swift-rs*" -name "*.a" -exec stat -f "%Sm %N" {} + | tee "$OUT/swift-libs.txt"
ARC=$(find src-tauri/gen/apple/build -maxdepth 2 -name "*.xcarchive" -type d | head -1)
echo "archive=$ARC" | tee -a "$OUT/result.txt"
APP=$(find "$ARC/Products/Applications" -maxdepth 1 -name "*.app" | head -1)
BIN="$APP/$(defaults read "$PWD/$APP/Info.plist" CFBundleExecutable)"
{ otool -l "$BIN" | grep -A4 LC_BUILD_VERSION
  for x in "$APP"/PlugIns/*.appex; do echo "$x"; otool -l "$x/$(defaults read "$PWD/$x/Info.plist" CFBundleExecutable)" | grep -A4 LC_BUILD_VERSION; plutil -p "$x/Info.plist" | grep -E "MinimumOS|DTSDK|DTXcode\""; done
  plutil -p "$APP/Info.plist" | grep -E "MinimumOS|DTSDK|DTXcode\"|DTPlatformVersion"
  plutil -extract UIApplicationSceneManifest json -o - "$APP/Info.plist"
  ls -la "$APP" | grep -i launch
  nm -gU "$BIN" | grep -c " T " ; } 2>&1 | tee "$OUT/archive-info.txt"
