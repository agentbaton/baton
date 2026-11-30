#!/usr/bin/env python3
# appsize.py <name=app.tgz>...: total bundle bytes, files over 500 KB, and the main binary per build artifact.
import sys, tarfile
for arg in sys.argv[1:]:
    name, path = arg.split('=', 1)
    with tarfile.open(path) as t:
        members = [m for m in t.getmembers() if m.isfile()]
    total = sum(m.size for m in members)
    print(f'== {name}: {len(members)} files, {total:,} bytes')
    for m in sorted(members, key=lambda m: -m.size):
        if m.size > 500_000:
            print(f'   {m.size:>12,}  {m.name}')
