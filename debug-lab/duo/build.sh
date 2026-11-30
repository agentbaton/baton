#!/bin/bash
# build.sh <out> <xcode version> [deployment target]: simulator debug build of the real app on the store-shots mock.
set -euxo pipefail
OUT="$1"; XC="$2"; DT="${3:-}"
mkdir -p "$OUT"
sudo xcode-select -s "/Applications/Xcode_$XC.app/Contents/Developer"
sw_vers; xcodebuild -version; xcodebuild -showsdks | grep -i iphone
rustup target add aarch64-apple-ios-sim
npm ci
(cd bridge && npm ci)
L=debug-lab/shots
for d in mac server windows; do mkdir -p "$L/h-$d"; done
"$L/make-repo.sh" "$PWD/$L/h-mac"
for d in mac server windows; do CONTENT=./content.json HOME="$PWD/$L/h-$d" node "$L/gen.mjs" $d "$L/fx-$d-en.json" > /dev/null; done
node "$L/build.mjs" en
npm run build
mkdir -p src-tauri/gen/apple/assets
WRAP=""; case "$XC" in 27*) WRAP="$PWD/debug-lab/duo:";; esac
[ -n "${NOWRAP:-}" ] && WRAP="" && echo "no swift wrapper (swift-rs patch)"
PBX=src-tauri/gen/apple/baton.xcodeproj/project.pbxproj
OPT="$PWD/src-tauri/gen/apple/ci_scripts/tauri-options.mjs"
NODEDIR="$(dirname "$(which node)")"
sed -i '' "s#shellScript = \"npm run -- tauri ios xcode-script#shellScript = \"export PATH=${WRAP:-}$HOME/.cargo/bin:$NODEDIR:\$PATH; node $OPT npm run -- tauri ios xcode-script#" "$PBX"
grep -q "node $OPT" "$PBX"
EXTRA=()
[ -n "$DT" ] && EXTRA+=("IPHONEOS_DEPLOYMENT_TARGET=$DT") && export IPHONEOS_DEPLOYMENT_TARGET="$DT"
xcodebuild -project src-tauri/gen/apple/baton.xcodeproj -scheme baton_iOS -configuration debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$RUNNER_TEMP/dd" \
  CODE_SIGNING_ALLOWED=NO ARCHS=arm64 ONLY_ACTIVE_ARCH=NO ${EXTRA[@]+"${EXTRA[@]}"} build > "$OUT/xcodebuild.log" 2>&1 || { grep -E "error:|\*\* BUILD" "$OUT/xcodebuild.log" | head -100; tail -80 "$OUT/xcodebuild.log"; exit 1; }
APP=$(find "$RUNNER_TEMP/dd/Build/Products" -maxdepth 2 -name "*.app" -type d | head -1)
tar -czf "$OUT/app.tgz" -C "$(dirname "$APP")" "$(basename "$APP")"
otool -l "$APP/$(defaults read "$APP/Info.plist" CFBundleExecutable)" | grep -A5 LC_BUILD_VERSION > "$OUT/build-version.txt" || true
plutil -p "$APP/Info.plist" > "$OUT/info.txt"
tail -40 "$OUT/xcodebuild.log"
