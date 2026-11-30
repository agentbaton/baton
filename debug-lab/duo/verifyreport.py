#!/usr/bin/env python3
# verifyreport.py <verify artifact dir>: per variant and launch (pid): native skeleton overlay on/off times, first
# __skelReady, last --sa* / top-bar top / data-* hints, rotation gaps, scene-request results, topEdge flag.
import json, re, sys, glob, os
from collections import OrderedDict

def secs(ts):
    h, m, s = ts.split(':'); return int(h) * 3600 + int(m) * 60 + float(s)

root = sys.argv[1]
for log in sorted(glob.glob(f'{root}/d/log-*.txt')):
    v = os.path.basename(log)[4:-4]
    print(f'## {v}')
    pids, chunks, natives, other = OrderedDict(), OrderedDict(), {}, []
    for line in open(log, errors='replace'):
        if '(rotprobe.dylib)' not in line:
            continue
        m = re.match(r'\S+ (\S+) .*?Baton\[(\d+):', line)
        if not m:
            continue
        t, pid = secs(m.group(1)), m.group(2)
        pids.setdefault(pid, t)
        j = re.search(r'ROTLAB (\S+) js\[(\d+)\] (.*)$', line)
        if j:
            chunks.setdefault((pid, j.group(1)), [t, {}])[1][int(j.group(2))] = j.group(3); continue
        n = re.search(r'ROTLAB (\S+) native (.*)$', line)
        if n:
            natives[(pid, n.group(1))] = (t, n.group(2)); continue
        o = re.search(r'ROTLAB (.*)$', line)
        if o and not o.group(1).startswith(('loaded', 'orientation')):
            other.append((pid, o.group(1)))
    for pid, t0 in pids.items():
        rows = []
        for (p, tag), (t, parts) in chunks.items():
            if p != pid: continue
            try: r = json.loads(''.join(parts[i] for i in sorted(parts)))
            except Exception: continue
            nat = natives.get((p, tag), (t, ''))[1]
            skel = re.search(r'skel=(\d)', nat); edge = re.search(r'topEdge=(\d)', nat)
            rows.append((t - t0, tag, r, skel.group(1) if skel else '?', edge.group(1) if edge else '?'))
        if not rows: continue
        skel_on = [round(x[0], 1) for x in rows if x[3] == '1']
        ready = next((round(x[0], 1) for x in rows if x[2].get('ready')), None)
        last = rows[-1][2]
        path = next((x[2].get('path') for x in reversed(rows) if x[2].get('path')), '')
        print(f'  pid {pid} {path!r}: dumps={len(rows)} skelOverlay at={skel_on[:3]}..{skel_on[-1:] } skelReady first={ready} '
              f'last sa={last.get("sa")} tbTop={last.get("tbTop")} tbPad={last.get("tbPad")} ds={last.get("ds")} topEdge={rows[-1][4]} '
              f'iw/ih={last.get("iw")}x{last.get("ih")}')
        for (t, tag, r, s, e) in rows:
            if tag in ('pre-rot', 'post-rot', 'fg', 'after-kb', 'after-request'):
                print(f'     {tag:13s} gap={r.get("gap")} st={r.get("st")} sh={r.get("sh")} ch={r.get("ch")} sa={r.get("sa")} tbTop={r.get("tbTop")} ds={r.get("ds")} btn={r.get("btn")!r}')
    for pid, o in other:
        print(f'  pid {pid}: {o[:200]}')
