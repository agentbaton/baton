// node compose.cjs <en|zh> <phone|ipad> <framesDir> <out.mp4> — captions + touch rings + end card over the App frames.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const pw = require('../tools/node_modules/playwright');

const [lang = 'en', form = 'phone', framesDir, outFile] = process.argv.slice(2);
const FPS = 30, APP_END = 540 + 288, TOTAL = APP_END + 72; // 27.6 s of App, then the 2.4 s end card (30 s, the App Preview maximum)
const FORM = { phone: { W: 443, H: 960, dpr: 2, band: 170, px: [886, 1920] }, ipad: { W: 800, H: 1067, dpr: 1.5, band: 160, px: [1200, 1600] },
  duo: { W: 1920, H: 886, dpr: 1, band: 0, px: [1920, 886] } }[form];
// iPhone Duo: Apple's inner-landscape bezel (env BEZEL, never committed; screen opening 2853×2007 at 120,120) on the right,
// captions in the column beside it. The App frames are 951×669 pt.
const DUO = form === 'duo' && (() => {
  const s = 820 / 2247, bw = 3093 * s, left = 1920 - 40 - bw, top = 33;
  const sx = left + 120 * s, sy = top + 120 * s, sw = 2853 * s, sh = 2007 * s, k = sw / 951;
  return { s, bw, bh: 820, left, top, sx, sy, sw, sh, k,
    bezel: 'data:image/png;base64,' + fs.readFileSync(process.env.BEZEL).toString('base64'),
    // iOS 27.2's ring/Wi-Fi/dots (a simulator crop, 160×150 @3x, ring centre 80,60) are added after the render.
    glyph: { x: sx + 903 * k - 80 * k / 3, y: sy + 72.7 * k - 60 * k / 3, scale: k / 3 } };
})();
const SEG = [0, 3, 9, 12.5, 15, 18, 21.6, 27.6];
const CAP = {
  en: [['Your agents,', 'in your pocket'], ['Watch your agents', 'work, live'], ['Approve from', 'anywhere'], ['Know the moment', 'it needs you'], ['Terminal, files', 'and Git'], ['Agents hand work', 'to other agents'], ['See the call tree,', 'watch each one live']],
  zh: [['你的 Agent', '随身带着'], ['实时看着', 'Agent 干活'], ['随时随地', '审批'], ['需要你时', '立刻知道'], ['终端', '文件和 Git'], ['Agent 把任务', '交给 Agent'], ['调用树一目了然', '实时查看每个 Agent']],
}[lang];
const END = { en: ['Baton - Remote Agents', 'No sign-up · End-to-end encrypted'], zh: ['Baton - Remote Agents', '无需注册 · 端到端加密'] }[lang];
const ASSETS = path.resolve(__dirname, '../../../web/public/assets');
const data = (file) => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ASSETS, file)).toString('base64');
const ICON = 'data:image/png;base64,' + fs.readFileSync(path.resolve(__dirname, '../../../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')).toString('base64');
// The App's runtime order (web/js/runtimes.js); 1 = mono (drawn light).
const ICONS = [['claude-code.svg'], ['codex.svg', 1], ['runtime-dsh.svg'], ['runtime-agy.svg'], ['runtime-opencode.svg', 1], ['runtime-hermes.svg', 1], ['runtime-kiro.svg'], ['runtime-pi.svg'], ['runtime-grok.svg', 1]];
const { taps, marks } = JSON.parse(fs.readFileSync(path.join(framesDir, 'taps.json')));
const { W, H, dpr, band } = FORM;
const big = form === 'ipad' ? 40 : form === 'duo' ? 64 : 34;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:${W}px;height:${H}px;overflow:hidden;position:relative;color:#f0f6fc;
  font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;
  background:radial-gradient(120% 45% at 50% 0%,#1f3b73 0%,#0d1526 55%,#070b14 100%)}
.cap{position:absolute;left:0;right:0;top:0;height:${band}px;display:flex;flex-direction:column;justify-content:center;align-items:center;
  font-weight:800;font-size:${big}px;line-height:1.12;letter-spacing:-.02em;text-align:center;opacity:0}
.cap em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
.app{position:absolute;left:0;top:${band}px;width:${W}px;height:${H - band}px;border-radius:22px 22px 0 0;overflow:hidden;
  box-shadow:0 -1px 0 rgba(255,255,255,.08),0 -20px 60px rgba(0,0,0,.45);background:#0d1117}
.app img{display:block;width:100%}
.ring{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(255,255,255,.35);
  box-shadow:0 0 0 2px rgba(255,255,255,.55);opacity:0;pointer-events:none}
.end{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;opacity:0;
  background:radial-gradient(120% 60% at 50% 0%,#1f3b73 0%,#0d1526 50%,#070b14 100%)}
.end .glow{position:absolute;width:${W * 1.6}px;height:${W * 1.6}px;left:50%;top:50%;transform:translate(-50%,-62%);border-radius:50%;
  background:radial-gradient(circle,rgba(56,139,253,.22),rgba(56,139,253,0) 60%)}
.end .icon{position:relative;width:${W * 0.3}px;height:${W * 0.3}px;border-radius:22%;box-shadow:0 20px 60px rgba(0,0,0,.55)}
.end h1{position:relative;margin-top:28px;font-size:${big}px;font-weight:800;letter-spacing:-.02em}
.end .logos{position:relative;display:flex;gap:${W * 0.018}px;margin-top:30px}
.end .logos .t{display:block;width:${W * 0.078}px;height:${W * 0.078}px;padding:${W * 0.017}px;border-radius:28%;background:rgba(255,255,255,.14);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
.end .logos img{display:block;width:100%;height:100%;object-fit:contain}
.end .logos img.mono{filter:brightness(0) invert(.92)}
.end p[lang=en]{font-family:system-ui,-apple-system,"SF Pro Text",sans-serif;white-space:nowrap}
.end p{position:relative;margin-top:30px;font-size:${big * 0.66}px;font-weight:600;color:#79c0ff}
${DUO ? `
.cap{right:auto;width:${DUO.left}px;height:${H}px;padding:0 40px 0 60px}
.dev,.bezel{position:absolute;left:${DUO.left}px;top:${DUO.top}px;width:${DUO.bw}px;height:${DUO.bh}px}
.dev{left:${DUO.left + 24}px;top:${DUO.top + 24}px;width:${DUO.bw - 48}px;height:${DUO.bh - 48}px;border-radius:88px;box-shadow:0 24px 50px rgba(0,0,0,.5)}
.bezel{z-index:2}.ring{z-index:3}.end{z-index:4}
.app{z-index:1;left:${DUO.sx}px;top:${DUO.sy}px;width:${DUO.sw}px;height:${DUO.sh}px;border-radius:0;box-shadow:none}
.app svg{position:absolute;left:0;top:0;font-family:-apple-system,"SF Pro Text",sans-serif}
.end .icon{width:200px;height:200px}.end h1{margin-top:26px}
.end .logos .t{width:88px;height:88px;padding:19px}.end .logos{gap:18px;margin-top:30px}
.end p{font-size:36px;margin-top:30px}` : ''}
</style></head><body>
${CAP.map(([a, b], i) => `<div class="cap" id="c${i}"><div>${a}</div><div><em>${b}</em></div></div>`).join('')}
${DUO ? `<div class="dev"></div><img class="bezel" src="${DUO.bezel}">` : ''}
<div class="app"><img id="app">${DUO ? `<svg width="${DUO.sw}" height="${DUO.sh}"><text x="${903 * DUO.k}" y="${45.3 * DUO.k}" text-anchor="middle"
  font-size="${15.6 * DUO.k}" font-weight="600" fill="#fff">9:41</text></svg>` : ''}</div>
${taps.map((_, i) => `<div class="ring" id="r${i}"></div>`).join('')}
<div class="end" id="end"><div class="glow"></div>
  <img class="icon e1" src="${ICON}"><h1 class="e2">${END[0]}</h1>
  <div class="logos e3">${ICONS.map(([f, mono]) => `<span class="t"><img class="${mono ? 'mono' : ''}" src="${data(f)}"></span>`).join('')}</div><p class="e4"${lang === 'en' ? ' lang="en"' : ''}>${END[1]}</p></div>
<script>
const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => 1 - Math.pow(1 - clamp(x), 3);
window.render = async (t, src) => {
  const SEG = ${JSON.stringify(SEG)}, TAPS = ${JSON.stringify(taps)}, BAND = ${band}, D = ${JSON.stringify(DUO ? { x: DUO.sx, y: DUO.sy, k: DUO.k } : null)};
  SEG.slice(0, -1).forEach((s, i) => {
    const e = SEG[i + 1];
    const inn = i === 0 ? 1 : ease((t - (s - 0.12)) / 0.3), out = clamp((e + 0.1 - t) / 0.2);
    const el = document.getElementById('c' + i);
    el.style.opacity = Math.min(inn, out);
    el.style.transform = 'translateY(' + (1 - inn) * 14 + 'px)';
  });
  const img = document.getElementById('app');
  if (img.getAttribute('src') !== src) { img.src = src; await img.decode(); }
  TAPS.forEach((tp, i) => {
    const k = (t * 30 - tp.frame + 4) / 16, r = document.getElementById('r' + i);
    r.style.left = (D ? D.x + tp.x * D.k : tp.x) + 'px'; r.style.top = (D ? D.y + tp.y * D.k : tp.y + BAND) + 'px';
    r.style.opacity = k < 0 || k > 1 ? 0 : (k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75) * 0.9;
    r.style.transform = 'scale(' + (0.7 + 0.5 * clamp(k)) + ')';
  });
  const end = document.getElementById('end'), te = t - 27.6;
  end.style.opacity = ease(te / 0.35);
  ['e1', 'e2', 'e3', 'e4'].forEach((c, i) => {
    const k = ease((te - 0.15 - i * 0.12) / 0.45);
    const el = end.querySelector('.' + c);
    el.style.opacity = k; el.style.transform = 'translateY(' + (1 - k) * 18 + 'px)' + (i === 0 ? ' scale(' + (0.9 + 0.1 * k) + ')' : '');
  });
};
</script></body></html>`;

(async () => {
  const tmp = path.join(framesDir, 'compose.html');
  fs.writeFileSync(tmp, html);
  const browser = await pw.chromium.launch({ args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dpr });
  await page.goto('file://' + path.resolve(tmp));
  await page.evaluate(() => document.fonts.ready);
  // EN tagline: at most 87% of the icon row's width.
  if (lang === 'en') await page.evaluate(() => {
    const p = document.querySelector('.end p'), row = document.querySelector('.end .logos');
    const max = row.offsetWidth * 0.87;
    if (p.scrollWidth > max) p.style.fontSize = parseFloat(getComputedStyle(p).fontSize) * max / p.scrollWidth + 'px';
  });
  const [PW, PH] = FORM.px;
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-vf', `crop=${PW}:${PH}:0:0,format=yuv420p`, '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', DUO ? '12' : '18',
    '-r', String(FPS), '-frames:v', String(TOTAL), '-an', '-movflags', '+faststart', outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
  const stillsAt = { 45: 'home', 220: 'live', 300: 'approve', 400: 'notify', 470: 'terminal', 500: 'files', 530: 'git', 600: 'cards', 680: 'agents', 760: 'panel', 820: 'back', 870: 'end' };
  for (let f = 0; f < TOTAL; f++) {
    const src = 'f' + String(Math.min(f, APP_END - 1)).padStart(4, '0') + '.png';
    await page.evaluate(([t, s]) => window.render(t, s), [f / FPS, src]);
    const buf = await page.screenshot({ clip: { x: 0, y: 0, width: W, height: H } });
    if (stillsAt[f]) fs.writeFileSync(outFile.replace(/\.mp4$/, `-${stillsAt[f]}.png`), buf);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const names = ['home', 'live', 'approve', 'notify', 'tools', 'agents', 'watch', 'endCard'];
  fs.writeFileSync(outFile.replace(/\.mp4$/, '-timeline.json'), JSON.stringify({ fps: FPS, duration: TOTAL / FPS,
    segments: names.map((name, i) => ({ name, start: SEG[i] ?? 27.6, end: SEG[i + 1] ?? TOTAL / FPS, caption: CAP[i] ? CAP[i].join(' ') : null })),
    events: marks, ...(DUO ? { statusGlyph: DUO.glyph } : {}) }, null, 1));
  await new Promise((r) => ff.on('close', r));
  await browser.close();
  console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,profile,width,height,r_frame_rate,pix_fmt,nb_frames', '-of', 'compact', outFile]).toString());
})();
