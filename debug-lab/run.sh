#!/bin/bash
set -u
OUT=$1; SRC=$RUNNER_TEMP/dropsrc
mkdir -p "$OUT" "$SRC/one/pack/sub" "$SRC/one/pack/empty" "$SRC/two/pack"
printf 'A1\n' > "$SRC/one/a.txt"; printf 'P1\n' > "$SRC/one/pack/p1.txt"; printf 'D1\n' > "$SRC/one/pack/sub/deep.txt"
printf 'P2\n' > "$SRC/two/pack/p1.txt"; printf 'Q2\n' > "$SRC/two/pack/p2.txt"
sw_vers; swift --version 2>&1 | head -1
find "$SRC" | sort
swift debug-lab/drop.swift "$OUT" "$SRC" 2>&1 | tee "$OUT/log.txt"
screencapture -x "$OUT/screen-end.png" || true
