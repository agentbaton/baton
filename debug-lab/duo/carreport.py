#!/usr/bin/env python3
# carreport.py <car artifact dir>: renditions per Assets.car (N = Xcode 27.1, B26 = Xcode 26.6), sizes, Info.plist icon
# key diffs, and asset/CoreUI console lines per variant.
import json, glob, os, sys, collections

root = sys.argv[1]; D = f'{root}/d'
def load(v):
    try:
        data = json.load(open(f'{D}/assets-{v}.json'))
    except Exception as e:
        return None, str(e)
    return data, None
for v in ('N', 'B26'):
    data, err = load(v)
    print(f'## {v} Assets.car renditions' + (f' (unreadable: {err})' if err else ''))
    if not data: continue
    rows = collections.Counter()
    for r in data[1:]:
        key = (r.get('Name'), r.get('AssetType'), r.get('Appearance', ''), r.get('Idiom', ''), r.get('PixelWidth'), r.get('PixelHeight'),
               r.get('Encoding', ''), r.get('Template Mode', ''))
        rows[key] += 1
        size = r.get('SizeOnDisk')
        if size and size > 50000:
            print(f'   big: {r.get("Name")} {r.get("AssetType")} {r.get("Appearance","")} {r.get("PixelWidth")}x{r.get("PixelHeight")} '
                  f'{r.get("Encoding","")} {size:,} B')
    names = sorted({(k[0], k[1]) for k in rows})
    print(f'   {sum(rows.values())} renditions, {len(names)} names: ' + ', '.join(f'{n}({t})' for n, t in names))
    apps = sorted({k[2] for k in rows})
    print(f'   appearances: {apps}')
nn, _ = load('N'); bb, _ = load('B26')
if nn and bb:
    key = lambda r: (r.get('Name'), r.get('AssetType'), r.get('Appearance', ''), r.get('Idiom', ''), r.get('PixelWidth'), r.get('PixelHeight'))
    a = {key(r) for r in nn[1:]}; b = {key(r) for r in bb[1:]}
    print('## only in N (27.1):'); [print('  ', k) for k in sorted(a - b, key=str)]
    print('## only in B26 (26.6):'); [print('  ', k) for k in sorted(b - a, key=str)]
print('## sizes'); print(open(f'{D}/sizes.txt').read())
for f in sorted(glob.glob(f'{D}/plist-diff-*.txt')):
    print(f'## {os.path.basename(f)}'); print(open(f).read()[:1500])
for v in ('N', 'N26car', 'B26'):
    f = f'{D}/log-{v}.txt'
    if not os.path.exists(f): continue
    lines = [l for l in open(f, errors='replace') if ' E ' in l or 'rror' in l or 'ailed' in l or 'missing' in l.lower() or 'not found' in l.lower()]
    print(f'## console {v}: {len(lines)} error-like of {sum(1 for _ in open(f, errors="replace"))} lines')
    for l in lines[:12]: print('   ', l.strip()[:220])
