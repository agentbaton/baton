#!/bin/bash
# car.sh <apps dir> <out> <device>: N (Xcode 27.1), N26car (N with Xcode 26.6's Assets.car), B26 (the Xcode 26.6 build):
# assetutil renditions, CFBundleIcons diff, zip sizes, home screen icon per appearance/style, launch screen, Settings row,
# Spotlight, and CoreUI/asset console messages.
# Apps: <apps>/appN/Baton.app, <apps>/b26/Baton.app (car26 = its Assets.car).
set -uo pipefail
IN="$1"; OUT="$2"; DEV="$3"
LAB="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT/shots" "$OUT/d"; D="$OUT/d"
XC=$(ls -d /Applications/Xcode_27*.app | sort -V | tail -1); sudo xcode-select -s "$XC/Contents/Developer"
BID=com.batonai.app
note() { echo "$(date +%T) $*" | tee -a "$D/timeline.txt"; }
W="$RUNNER_TEMP/lab"; rm -rf "$W"; mkdir -p "$W"
# Variants.
cp -R "$IN/appN/Baton.app" "$W/N.app"; cp -R "$IN/b26/Baton.app" "$W/B26.app"
cp -R "$IN/appN/Baton.app" "$W/N26car.app"; cp "$IN/b26/Baton.app/Assets.car" "$W/N26car.app/Assets.car"
codesign -f -s - --deep "$W/N26car.app" > "$D/codesign.txt" 2>&1; note "N26car signed rc=$?"
for v in N N26car B26; do
  A="$W/$v.app"
  xcrun assetutil --info "$A/Assets.car" > "$D/assets-$v.json" 2>&1
  for k in CFBundleIcons "CFBundleIcons~ipad" CFBundleIconName CFBundleIconFiles; do
    plutil -extract "$k" json -o - "$A/Info.plist" > "$D/plist-$v-$k.json" 2>/dev/null || echo "(absent)" > "$D/plist-$v-$k.json"
  done
  ls -la "$A" | grep -i -E "appicon|\.car" > "$D/files-$v.txt"
  rm -rf "$W/ipa-$v"; mkdir -p "$W/ipa-$v/Payload"; cp -R "$A" "$W/ipa-$v/Payload/Baton.app"
  (cd "$W/ipa-$v" && zip -qry -9 Baton.ipa Payload)
  echo "$v zip=$(stat -f%z "$W/ipa-$v/Baton.ipa") car=$(stat -f%z "$A/Assets.car")" | tee -a "$D/sizes.txt"
done
for k in CFBundleIcons "CFBundleIcons~ipad" CFBundleIconName; do
  diff "$D/plist-B26-$k.json" "$D/plist-N-$k.json" > "$D/plist-diff-$k.txt" 2>&1 && echo "same" >> "$D/plist-diff-$k.txt"
done
# UI test runner.
cp -R "$LAB/uitest" "$W/ui"
(brew list xcodegen > /dev/null 2>&1 || brew install xcodegen) > /dev/null 2>&1
(cd "$W/ui" && xcodegen generate > "$D/xcodegen.txt" 2>&1)
xcodebuild build-for-testing -project "$W/ui/Lab.xcodeproj" -scheme Lab -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$W/dd" > "$D/uitest-build.txt" 2>&1; note "uitest build rc=$?"
XCTR=$(ls "$W"/dd/Build/Products/*.xctestrun | head -1)
TYPE=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);print([t['identifier'] for t in d['devicetypes'] if t['name']==sys.argv[1]][0])" "$DEV")
RT=$(xcrun simctl list -j | python3 -c "import json,sys;d=json.load(sys.stdin);r=[x for x in d['runtimes'] if x['platform']=='iOS' and x['isAvailable'] and any(t['identifier']==sys.argv[1] for t in x.get('supportedDeviceTypes',[]))];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])" "$TYPE")
U=$(xcrun simctl create lab "$TYPE" "$RT"); note "device $DEV $RT $U"
xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b > /dev/null; sleep 20
xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 > /dev/null 2>&1
shot() { xcrun simctl io "$U" screenshot "$OUT/shots/$1.png" > /dev/null 2>&1; }
ui() { # ui <tag> <Icons/test> [STYLE]
  TEST_RUNNER_OUTDIR="$OUT/shots" TEST_RUNNER_TAG="$1" TEST_RUNNER_STYLE="${3:-}" TEST_RUNNER_NOACTIVATE=1 \
    perl -e 'alarm shift; exec @ARGV' 240 xcodebuild test-without-building -xctestrun "$XCTR" -destination "id=$U" \
    -only-testing:LabUITests/$2 > "$D/xctest-$1.txt" 2>&1; note "ui $1 $2 ${3:-} rc=$?"
}
for v in N N26car B26; do
  xcrun simctl uninstall "$U" $BID > /dev/null 2>&1; sleep 2
  xcrun simctl ui "$U" appearance dark
  xcrun simctl install "$U" "$W/$v.app" || { note "install failed $v"; continue; }; note "installed $v"; sleep 3
  T0=$(date "+%Y-%m-%d %H:%M:%S")
  # Cold start (first launch: the launch storyboard with Launch1-8 / BatonLogo), sampled quickly.
  xcrun simctl launch "$U" $BID > /dev/null 2>&1
  for i in 01 02 03 04 05 06 07 08 09 10; do shot "$v-launch-dark-$i"; sleep 0.15; done
  sleep 8; shot "$v-app-dark"; xcrun simctl terminate "$U" $BID; sleep 2
  xcrun simctl ui "$U" appearance light; sleep 2
  xcrun simctl launch "$U" $BID > /dev/null 2>&1
  for i in 01 02 03 04 05 06; do shot "$v-launch-light-$i"; sleep 0.15; done
  sleep 6; xcrun simctl terminate "$U" $BID; sleep 2
  ui "$v-home-light" Icons/testHome
  xcrun simctl ui "$U" appearance dark; sleep 3
  ui "$v-home-dark" Icons/testHome
  ui "$v-home-tinted" Icons/testHome Tinted
  ui "$v-home-clear" Icons/testHome Clear
  ui "$v-home-default" Icons/testHome Default
  ui "$v-settings" Icons/testSettings
  ui "$v-spotlight" Icons/testSpotlight
  xcrun simctl spawn "$U" log show --start "$T0" --style compact --predicate \
    '(process == "Baton" OR process == "SpringBoard" OR process == "iconservicesagent" OR process == "Preferences") AND (eventMessage CONTAINS[c] "asset" OR eventMessage CONTAINS[c] "rendition" OR eventMessage CONTAINS[c] "coreui" OR eventMessage CONTAINS[c] "named color" OR eventMessage CONTAINS[c] "batonai" OR subsystem == "com.apple.coreui")' \
    > "$D/log-$v.txt" 2>&1
  note "log $v: $(wc -l < "$D/log-$v.txt") lines"
done
find ~/Library/Logs/DiagnosticReports -name "Baton*" -exec cp {} "$D/" \; 2> /dev/null
true
