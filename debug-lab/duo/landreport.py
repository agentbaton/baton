#!/usr/bin/env python3
# landreport.py <verify artifact dir>: per variant and launch, the distinct (orientation, window safe area, page --sa*)
# combinations seen 3 s after each rotation, plus the lab fallback lines.
import json, re, sys, glob, os
from collections import OrderedDict

root = sys.argv[1]
for log in sorted(glob.glob(f'{root}/d/log-*.txt')):
    v = os.path.basename(log)[4:-4]
    print(f'## {v}')
    nat, js, fb = {}, OrderedDict(), []
    for line in open(log, errors='replace'):
        if '(rotprobe.dylib)' not in line: continue
        pid = re.search(r'Baton\[(\d+):', line).group(1)
        m = re.search(r'ROTLAB (rot\d+\+3\.0|fb-\S+) native .*?orient=(\d+) win=(\S+ \S+ \S+ \S+) safe=(\{[^}]*\})', line)
        if m: nat[(pid, m.group(1))] = (m.group(2), m.group(3), m.group(4)); continue
        m = re.search(r'ROTLAB (rot\d+\+3\.0|fb-\S+) js\[0\] (.*)$', line)
        if m:
            s = re.search(r'"sa":(\[[^]]*\])', m.group(2)); js[(pid, m.group(1))] = s.group(1) if s else '?'; continue
        m = re.search(r'ROTLAB (fallback .*)$', line)
        if m: fb.append((pid, m.group(1)))
    seen = OrderedDict()
    for k, sa in js.items():
        if k in nat:
            o, w, safe = nat[k]
            seen.setdefault((k[0], o, w, safe, sa), []).append(k[1])
    for (pid, o, w, safe, sa), tags in seen.items():
        print(f'  pid {pid} orient={o} win={w} safe={safe} page={sa} ({len(tags)}x, {tags[0]}..)')
    for pid, f in fb:
        print(f'  pid {pid} {f}')
