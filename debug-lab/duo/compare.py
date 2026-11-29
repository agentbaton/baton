#!/usr/bin/env python3
# compare.py <regress artifact dir>...: A (SDK 26) vs C (SDK 27) pixel diff of every shot pair, cold-start frame
# timeline (first frame, skeleton -> web change), launch-snapshot styles. Writes diff PNGs to <dir>/cmp/.
import os, re, subprocess, sys, glob
from PIL import Image, ImageChops

def diff(a, b, out):
    A, B = Image.open(a).convert('RGB'), Image.open(b).convert('RGB')
    if A.size != B.size:
        return f'SIZE {A.size} vs {B.size}'
    d = ImageChops.difference(A, B).convert('L')
    px = d.point(lambda v: 255 if v > 16 else 0)
    n = px.histogram()[255]
    box = px.getbbox()
    if n:
        side = Image.new('RGB', (A.width * 3, A.height))
        side.paste(A, (0, 0)); side.paste(B, (A.width, 0)); side.paste(Image.merge('RGB', (px, d, d)), (A.width * 2, 0))
        side.thumbnail((1800, 1800)); side.save(out)
    return f'{n} px ({100 * n / (A.width * A.height):.3f}%) bbox={box}'

def frames(video, outdir, fps=30):
    # Fixed-rate samples (simctl records only on change); t = seconds since recording started.
    os.makedirs(outdir, exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', video, '-vf', f'fps={fps}', f'{outdir}/f%04d.png'], check=False)
    rows, prev = [], None
    for i, f in enumerate(sorted(glob.glob(f'{outdir}/f*.png'))):
        im = Image.open(f).convert('RGB').resize((90, 195))
        ch = None if prev is None else sum(1 for v in ImageChops.difference(im, prev).convert('L').getdata() if v > 16)
        rows.append((i / fps, f, ch, im.getpixel((45, 5)), im.getpixel((45, 100))))
        prev = im
    return rows

for root in sys.argv[1:]:
    shots, cmp = f'{root}/shots', f'{root}/cmp'
    os.makedirs(cmp, exist_ok=True)
    print(f'## {root}')
    for a in sorted(glob.glob(f'{shots}/A-*.png')):
        name = os.path.basename(a)[2:]
        c = f'{shots}/C-{name}'
        if os.path.exists(c):
            print(f'{name:40s} {diff(a, c, f"{cmp}/{name}")}')
        else:
            print(f'{name:40s} C missing')
    for v in [] if os.environ.get('NOVIDEO') else sorted(glob.glob(f'{root}/video/*.mp4')):
        tag = os.path.basename(v)[:-4]
        rows = frames(v, f'{cmp}/frames/{tag}')
        big = [(round(t, 2), ch, mid, os.path.basename(f)) for t, f, ch, top, mid in rows if ch is None or ch > 300]
        print(f'video {tag}: {len(rows)} frames; big changes (t, changed/17550, top px, mid px): {big[:12]}')
    for s in sorted(glob.glob(f'{root}/splash/*/styles.txt')):
        print(f'--- {s}\n' + open(s).read())
