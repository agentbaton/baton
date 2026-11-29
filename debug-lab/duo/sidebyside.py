#!/usr/bin/env python3
# sidebyside.py <shots dir> <out.png> <crop top fraction> <name>...: shots in one row (e.g. A-s1-post C-s1-post), labelled.
import sys
from PIL import Image, ImageDraw

d, out, top, names = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4:]
ims = []
for n in names:
    im = Image.open(f'{d}/{n}.png').convert('RGB')
    im = im.crop((0, int(im.height * top), im.width, im.height))
    ImageDraw.Draw(im).rectangle((0, 0, 330, 70), fill='yellow')
    ImageDraw.Draw(im).text((10, 10), n, fill='black', font_size=40)
    ims.append(im)
s = Image.new('RGB', (sum(i.width + 16 for i in ims), max(i.height for i in ims)), 'red')
x = 0
for i in ims:
    s.paste(i, (x, 0)); x += i.width + 16
s.thumbnail((2400, 2400)); s.save(out)
