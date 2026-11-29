#!/usr/bin/env python3
# rottally.py <rotreport output file>: per variant, gap 3 s after every rotation that ends in portrait (0 = at bottom).
import re, sys
v, res = None, {}
for l in open(sys.argv[1]):
    if l.startswith('## '):
        v = l.split()[1]; res[v] = []; continue
    m = re.match(r'\s+(rot\d+)\+3\.0\s+ih=(\d+) vv=\S+ st=(\S+) sh=(\S+) ch=(\S+) gap=(\S+)', l)
    if m and int(m.group(2)) > 600 and m.group(6) != 'None':
        res[v].append(int(m.group(6)))
for v, g in res.items():
    print(f'{v:3s} portrait returns={len(g)} not-at-bottom={sum(1 for x in g if x > 1)} gaps={g}')
