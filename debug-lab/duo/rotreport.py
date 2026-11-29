#!/usr/bin/env python3
# rotreport.py <rotiso artifact dir>: per variant and Session cold start, #content scroll state at each dump
# (gap = scrollHeight - clientHeight - scrollTop; 0 = at bottom) and the scroll/resize/touch events between dumps.
import json, re, sys, glob, os
from collections import OrderedDict

root = sys.argv[1]
for log in sorted(glob.glob(f'{root}/d/log-*.txt')):
    v = os.path.basename(log)[4:-4]
    chunks, native = OrderedDict(), {}
    for line in open(log, errors='replace'):
        if '(rotprobe.dylib)' not in line: continue
        m = re.search(r'ROTLAB (\S+) js\[(\d+)\] (.*)$', line)
        if m:
            chunks.setdefault((m.group(1), line[:23]), {})[int(m.group(2))] = m.group(3)
            continue
        m = re.search(r'ROTLAB (\S+) native (.*)$', line)
        if m:
            native[m.group(1)] = m.group(2)
    print(f'## {v}')
    for (tag, ts), parts in chunks.items():
        try:
            r = json.loads(''.join(parts[i] for i in sorted(parts)))
        except Exception as e:
            print(f'  {tag}: unparsed ({e})'); continue
        if r.get('st') is None:
            continue
        ev = [e for e in r['ev'] if e[1] != 'scroll' or e[2] == 'content']
        evs = ' '.join(f'{e[1][:6]}:{e[2][:7]}:st{e[3]}/sh{e[4]}/ch{e[5]}/ih{e[7]}' for e in ev[-6:])
        print(f"  {tag:14s} ih={r['ih']} vv={r['vv'][1]} st={r['st']} sh={r['sh']} ch={r['ch']} gap={r['gap']} btn={r['btn']!r} "
              f"touch={sum(1 for e in r['ev'] if e[1].startswith(('touch', 'pointer', 'wheel')))} ev[{len(ev)}] {evs}")
        if tag.startswith(('pre', 'post')) and tag in native:
            print(f'      native {native[tag]}')
