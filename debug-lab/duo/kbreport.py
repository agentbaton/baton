#!/usr/bin/env python3
# kbreport.py <kb artifact dir> <out dir>: trim each clip to tap-1 s .. closed+1 s (<= 10 s), extract stills at
# keyboard-up / typed / closed, and summarise the 10 Hz layout trace: composer (or terminal) bottom vs. the visual
# viewport bottom, composer jumps while the keyboard moves, docked panel movement, layout restored after close.
import glob, json, os, re, subprocess, sys, datetime

root, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
starts = {}
for line in open(f'{root}/d/timeline.txt'):
    m = re.match(r'(\d+\.\d+) \S+ rec-start (\S+)', line)
    if m: starts[m.group(2)] = float(m.group(1))
traces = []
for log in glob.glob(f'{root}/d/log-*.txt'):
    for line in open(log, errors='replace'):
        if '(rotprobe.dylib)' not in line: continue
        m = re.match(r'(\S+ \S+) .*ROTLAB (trace|kbnote) (.*)$', line)
        if not m: continue
        ts = datetime.datetime.strptime(m.group(1)[:23], '%Y-%m-%d %H:%M:%S.%f').replace(tzinfo=datetime.timezone.utc).timestamp()
        if m.group(2) == 'trace':
            try: traces.append((ts, 'trace', json.loads(m.group(3))))
            except Exception: pass
        else:
            traces.append((ts, 'kb', m.group(3)))
traces.sort(key=lambda x: x[0])

def bottom(r): return None if not r else r[1] + r[3]

for name in sorted(starts):
    ui = f'{root}/shots/{name}-ui.txt'
    if not os.path.exists(ui): print(f'## {name}: no UI log'); continue
    marks = {}
    for line in open(ui):
        m = re.search(r'MARK (\S+) (\d+\.\d+)', line)
        if m: marks[m.group(1)] = float(m.group(2))
    if 'tap' not in marks: print(f'## {name}: no tap ({open(ui).read()[-300:]})'); continue
    t0 = starts[name]; a = max(0, marks['tap'] - 1 - t0); b = min(a + 10, marks.get('closed', marks['tap'] + 8) + 1 - t0)
    video = f'{root}/video/{name}.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{a:.2f}', '-i', video, '-t', f'{b - a:.2f}', '-an', '-c:v', 'libx264',
                    '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/4)*2:trunc(ih/4)*2', f'{out}/{name}.mp4'], check=False)
    for k in ('up', 'typed', 'closed'):
        if k in marks:
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{marks[k] - t0:.2f}', '-i', video, '-frames:v', '1', f'{out}/{name}-{k}.png'], check=False)
    win = [x for x in traces if marks['tap'] - 1.5 <= x[0] <= marks.get('closed', marks['tap'] + 10) + 1]
    tr = [(ts, r) for ts, kind, r in win if kind == 'trace']
    kbn = [(round(ts - marks['tap'], 2), r) for ts, kind, r in win if kind == 'kb']
    target = 'term' if 'terminal' in name else 'bar'
    print(f'## {name}  clip {a:.1f}-{b:.1f}s  marks ' + ' '.join(f'{k}=+{v - marks["tap"]:.1f}' for k, v in marks.items()))
    if not tr: print('   no trace'); continue
    def at(t):
        best = min(tr, key=lambda x: abs(x[0] - t)); return best[1]
    before, up, typed, after = at(marks['tap'] - 0.5), at(marks.get('up', marks['tap'] + 2)), at(marks.get('typed', marks['tap'] + 3)), at(marks.get('closed', marks['tap'] + 6))
    shows = [k for t, k in kbn if 'WillShow' in k]
    kbtop = None
    if shows:
        m = re.search(r'win=\{\{[-\d.]+, ([-\d.]+)\}', shows[-1]); kbtop = float(m.group(1)) if m else None
    tb_up = bottom(up.get(target))
    print(f'   keyboard top (window)={kbtop}  {target} bottom at up={tb_up}  flush={None if kbtop is None or tb_up is None else round(kbtop - tb_up, 1)} (0 = on the keyboard, >0 gap, <0 covered)')
    for label, r in (('before', before), ('up', up), ('typed', typed), ('closed', after)):
        vvb = r['vv'][1] + r['vv'][2]
        tb = bottom(r.get(target)); kbar = r.get('kbar')
        print(f'   {label:7s} {target}={r.get(target)} vv={r["vv"]} vvBottom={vvb} {target}Bottom={tb} flushGap={None if tb is None else vvb - tb} '
              f'kbar={kbar} panel={r.get("panel")} gap={r.get("gap")} body={r.get("body")} ae={r.get("ae")} fold={r.get("fold")} vbar={r.get("vbar")}')
    # Motion: the target's y during open and close; reversals = flicker/jump.
    for phase, s, e in (('open', marks['tap'], marks.get('up', marks['tap'] + 2)), ('close', marks.get('close', 0), marks.get('closed', 0) + 0.5)):
        ys = [r.get(target)[1] for ts, r in tr if s <= ts <= e and r.get(target)]
        rev = sum(1 for i in range(2, len(ys)) if (ys[i] - ys[i - 1]) * (ys[i - 1] - ys[i - 2]) < 0)
        print(f'   {phase:5s} {target}.y samples={ys} reversals={rev}')
    panels = sorted({json.dumps(r.get('panel')) for ts, r in tr if marks['tap'] - 0.5 <= ts <= marks.get('closed', 0) + 0.5})
    print(f'   panel rects during clip: {panels}')
    print(f'   restored: {target} before={before.get(target)} after={after.get(target)} vv before={before["vv"]} after={after["vv"]}')
    for k in kbn[:8]: print(f'   kbnote +{k[0]}s {k[1][:150]}')
