#!/usr/bin/env python3
# verifyshots.py <verify artifact dir>: A|N side-by-side PNGs in <dir>/cmp/ for every check, plus cold-start strips.
import os, sys, glob
from PIL import Image, ImageDraw

root = sys.argv[1]; S = f'{root}/shots'; C = f'{root}/cmp'; os.makedirs(C, exist_ok=True)

def load(n, h=900):
    p = f'{S}/{n}.png'
    if not os.path.exists(p): return None
    im = Image.open(p).convert('RGB'); im = im.resize((int(im.width * h / im.height), h))
    ImageDraw.Draw(im).rectangle((0, 0, 230, 34), fill='yellow'); ImageDraw.Draw(im).text((6, 4), n, fill='black', font_size=22)
    return im

def row(names, out, h=900):
    ims = [i for i in (load(n, h) for n in names) if i]
    if not ims: return
    s = Image.new('RGB', (sum(i.width + 10 for i in ims), h), 'red'); x = 0
    for i in ims: s.paste(i, (x, 0)); x += i.width + 10
    s.save(f'{C}/{out}.png'); print(f'{C}/{out}.png')

for tag in ['c1-home', 'c2-session', 'c3-home', 'c4-session', 'rot-post', 'bg', 'fg', 'request']:
    row([f'A-{tag}', f'N-{tag}'], f'AN-{tag}')
for t in ['rot-portrait2-r3', 'rot-landL-r3', 'kb-kb-open', 'kb-kb-typed', 'kb-kb-closed']:
    row([f'A-{t}', f'N-{t}'], f'AN-{t}')
for v in 'AN':
    for c, n in (('c1', 16), ('c4', 12)):
        row([f'{v}-{c}-f{i:02d}' for i in range(1, n + 1)], f'strip-{v}-{c}', h=420)
