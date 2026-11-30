#!/bin/bash
# car26.sh <out>: Assets.car exactly as Xcode 26.6 compiles it for the device build of baton_iOS.
set -euo pipefail
OUT="$1"; mkdir -p "$OUT/car"
sudo xcode-select -s /Applications/Xcode_26.6.app/Contents/Developer
xcodebuild -version | tee "$OUT/xcode.txt"
A=src-tauri/gen/apple
xcrun actool --compile "$OUT/car" --platform iphoneos --minimum-deployment-target 15.0 \
  --target-device iphone --target-device ipad --app-icon AppIcon \
  --include-all-app-icons NO --standalone-icon-behavior default --enable-on-demand-resources NO \
  --development-region en --output-format human-readable-text --notices --warnings --errors \
  --output-partial-info-plist "$OUT/partial.plist" "$A/Assets.xcassets" "$A/AppIcon.icon" | tee "$OUT/actool.txt"
ls -la "$OUT/car"; shasum -a 256 "$OUT/car/Assets.car" | tee "$OUT/sha.txt"
xcrun assetutil --info "$OUT/car/Assets.car" > "$OUT/assets-info.json"
