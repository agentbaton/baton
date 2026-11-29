#!/bin/bash
# sim.sh <out> <xcode>: simulator build with the committed project (shim + deployment target), launch screenshots.
set -uxo pipefail
OUT="$1"; XC="$2"; mkdir -p "$OUT"
sudo xcode-select -s "/Applications/Xcode_$XC.app/Contents/Developer"
xcodebuild -version; xcrun simctl list runtimes
rustup target add aarch64-apple-ios-sim
npm ci && npm run build || exit 1
mkdir -p src-tauri/gen/apple/assets
PBX=src-tauri/gen/apple/baton.xcodeproj/project.pbxproj
OPT="$PWD/src-tauri/gen/apple/ci_scripts/tauri-options.mjs"
sed -i '' "s#npm run -- tauri ios xcode-script#export PATH=$HOME/.cargo/bin:$(dirname "$(which node)"):\$PATH; node $OPT npm run -- tauri ios xcode-script#" "$PBX"
xcodebuild -project src-tauri/gen/apple/baton.xcodeproj -scheme baton_iOS -configuration debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$RUNNER_TEMP/dd" \
  CODE_SIGNING_ALLOWED=NO ARCHS=arm64 ONLY_ACTIVE_ARCH=NO build > "$OUT/xcodebuild.log" 2>&1 \
  || { grep -E "error:|\*\* BUILD" "$OUT/xcodebuild.log" | head -60; tail -60 "$OUT/xcodebuild.log"; exit 1; }
APP=$(find "$RUNNER_TEMP/dd/Build/Products" -maxdepth 2 -name "*.app" -type d | head -1)
otool -l "$APP/Baton" | grep -A4 LC_BUILD_VERSION | tee "$OUT/build-version.txt"
RT=$(xcrun simctl list runtimes -j | python3 -I -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS" and x["isAvailable"]]; print(sorted(r,key=lambda x:[int(p) for p in x["version"].split(".")])[-1]["identifier"])')
DEVS=$(xcrun simctl list devices available -j | python3 -I -c 'import json,sys; d=json.load(sys.stdin)["devices"].get(sys.argv[1],[]); ph=[x["udid"]+":"+x["name"].replace(" ","_") for x in d if "iPhone" in x["name"]][:1]; pd=[x["udid"]+":"+x["name"].replace(" ","_") for x in d if "iPad" in x["name"]][:1]; print(" ".join(ph+pd))' "$RT")
echo "RT=$RT DEVS=$DEVS"
for D in $DEVS; do
  U=${D%%:*}; T=${D#*:}
  xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b
  xcrun simctl install "$U" "$APP"
  xcrun simctl launch "$U" com.batonai.app
  sleep 20
  xcrun simctl io "$U" screenshot "$OUT/$T.png"
  xcrun simctl spawn "$U" log show --last 1m --predicate 'process == "Baton"' --style compact > "$OUT/$T-log.txt" 2>&1
  grep -i -E "exception|crash|scene" "$OUT/$T-log.txt" | head -20
  xcrun simctl shutdown "$U"
done
