#!/bin/bash
# sdkprobe.sh <out>: deployment-target limits and SwiftPM build-system support of every installed Xcode.
set -ux
OUT="$1"; mkdir -p "$OUT"; T="$RUNNER_TEMP/p"; mkdir -p "$T"
echo 'public func f() -> Int { 1 }' > "$T/t.swift"; echo 'int main(void){return 0;}' > "$T/t.c"
for X in /Applications/Xcode_2*.app; do
  [ -L "$X" ] && continue
  export DEVELOPER_DIR="$X/Contents/Developer"
  {
    echo "=== $X"; xcodebuild -version; xcrun swift --version 2>&1 | head -1
    xcrun swift build --help 2>&1 | grep -A2 -i "build-system"
    strings "$(xcrun -f swift-build)" 2>/dev/null | grep -oE '^SWIFTPM_[A-Z_]+|SWIFT_BUILD[A-Z_]*' | sort -u | tr '\n' ' '; echo
    for S in iphoneos iphonesimulator; do
      P="$(xcrun --sdk $S --show-sdk-path)"
      python3 -I -c 'import json,sys
d=json.load(open(sys.argv[1]+"/SDKSettings.json")); print(sys.argv[2], d.get("Version"), "default", d.get("DefaultDeploymentTarget"))
for k,v in d.get("SupportedTargets",{}).items(): print("  ",k,"min",v.get("MinimumDeploymentTarget"),"default",v.get("DefaultDeploymentTarget"),"valid",v.get("ValidDeploymentTargets",[])[:4],"...")' "$P" $S
    done
    for V in 13.0 14.0 15.0 16.0; do
      echo "-- ios$V"
      xcrun --sdk iphoneos swiftc -target arm64-apple-ios$V -c "$T/t.swift" -o "$T/s.o" 2>&1 | head -3; echo "swiftc rc=${PIPESTATUS[0]}"
      xcrun --sdk iphoneos clang -target arm64-apple-ios$V "$T/t.c" -o "$T/c" 2>&1 | head -3; echo "clang+ld rc=${PIPESTATUS[0]}"
    done
  } 2>&1 | tee -a "$OUT/sdk.txt"
done
