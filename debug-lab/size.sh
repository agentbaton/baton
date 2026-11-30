#!/bin/bash
# size.sh <out> <xcode version>: unsigned release archive of the checkout, then IPA-equivalent sizes.
set -uo pipefail
OUT="$1"; XC="$2"; mkdir -p "$OUT"
sudo xcode-select -s "/Applications/Xcode_$XC.app/Contents/Developer"
xcodebuild -version | tee "$OUT/xcode.txt"; git log --oneline -1 | tee "$OUT/commit.txt"
rustup target add aarch64-apple-ios > /dev/null
npm ci > "$OUT/npm.log" 2>&1
mkdir -p src-tauri/gen/apple/assets
npm run tauri -- ios build --ci --no-sign --archive-only > "$OUT/build.log" 2>&1; echo "build rc=$?" | tee -a "$OUT/result.txt"
ARCH=$(find src-tauri/gen/apple/build -name "*.xcarchive" -maxdepth 3 | head -1); APP=$(find "$ARCH/Products/Applications" -name "*.app" -maxdepth 1 | head -1)
echo "app=$APP" >> "$OUT/result.txt"
W="$RUNNER_TEMP/ipa"; rm -rf "$W"; mkdir -p "$W/Payload"; cp -R "$APP" "$W/Payload/"
(cd "$W" && zip -qry -9 Baton.ipa Payload)
{ echo "ipa_zip_bytes $(stat -f%z "$W/Baton.ipa")"; echo "app_bytes $(du -sk "$APP" | cut -f1)KB";
  BIN="$APP/$(defaults read "$APP/Info.plist" CFBundleExecutable)"; echo "binary_bytes $(stat -f%z "$BIN")";
  lipo -info "$BIN"; echo "minos: $(otool -l "$BIN" | grep -A3 LC_BUILD_VERSION | tr -s ' ' | tr '\n' ' ')"; } | tee -a "$OUT/result.txt"
(cd "$APP" && find . -type f -exec stat -f '%z %N' {} + | sort -rn | head -40) > "$OUT/largest-files.txt"
(cd "$APP" && for d in * ; do echo "$(du -sk "$d" | cut -f1)KB $d"; done | sort -rn) > "$OUT/top-level.txt"
xcrun assetutil --info "$APP/Assets.car" > "$OUT/assets-info.json" 2>&1
stat -f '%z Assets.car' "$APP/Assets.car" >> "$OUT/result.txt"
plutil -p "$APP/Info.plist" | grep -A12 -i "icon" > "$OUT/icon-plist.txt"
true
