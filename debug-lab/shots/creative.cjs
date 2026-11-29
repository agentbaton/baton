// node creative.cjs <lang> — App Store creative assets (universal 16:9, header 21:9, search 3:2) → final/creative-<lang>/.
// Focal art stays inside Apple's art safe area; only the background spans the canvas. Sources: out/<lang>/*-c.png
// (NO_RUNTIME=1 captures: no runtime logos).
const fs = require('fs');
const path = require('path');
const chromium = require('./tools/node_modules/playwright')[process.env.BROWSER || 'chromium'];
const src = fs.readFileSync(path.join(__dirname, 'compose.cjs'), 'utf8');
const statusBar = src.slice(src.indexOf('const statusBar = `') + 19, src.indexOf('</span></div>`;') + 13);
const lang = process.argv[2] || 'en';
const png = (f) => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'out', lang, f)).toString('base64');
const COPY = {
  en: { header: 'Your agents,<br><em>in your pocket</em>', universal: 'Your agents, <em>in your pocket</em>',
    search: 'Approve from<br><em>anywhere</em>', searchSub: 'Watch and steer the coding agents on your computer, right from your phone' },
  zh: { header: '你的 Agent<br><em>随身带着</em>', universal: '你的 Agent <em>随身带着</em>',
    search: '随时随地<br><em>审批</em>', searchSub: '在手机上查看和操控电脑上的编程 Agent' },
}[lang];

// Phone frame as in compose.cjs (native 1060 × 2233), scaled to height h.
const PH = 2233; const PW = 1060;
const phone = (shot, x, y, h) => `<div class="phone" style="left:${x}px;top:${y}px;transform:scale(${h / PH})">
  <div class="screen">${statusBar}<img class="app" src="${png(shot)}"><div class="home-ind"></div><div class="island"></div></div></div>`;
const phoneW = (h) => Math.round(h * PW / PH);
// Desktop window (native 2880 × 1800 capture + 96 px title bar), scaled to width w.
const DW = 2880; const DH = 1896;
const desk = (shot, x, y, w) => `<div class="desk" style="left:${x}px;top:${y}px;transform:scale(${w / DW})">
  <div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div><img src="${png(shot)}"></div>`;
const deskH = (w) => Math.round(w * DH / DW);

function layout(kind) {
  if (kind === 'header') { // 3840 × 1646, safe 1646 × 661 at (1097, 493)
    const [sx, sy, sw, sh] = [1097, 493, 1646, 661];
    const ph = sh; const pw = phoneW(ph); const dw = 720; const dh = deskH(dw);
    const px = sx + sw - pw; const dx = px - dw + 90;
    return { W: 3840, H: 1646, safe: [sx, sy, sw, sh], glow: [2160, 823, 1500],
      text: { x: sx, y: sy, w: dx - sx - 50, h: sh, size: 112, html: `<h1>${COPY.header}</h1>` },
      art: desk('desk-desk-c.png', dx, sy + (sh - dh) / 2, dw) + phone('home-phone-c.png', px, sy, ph) };
  }
  if (kind === 'universal') { // 5244 × 2950, safe 1402 × 962 at (1921, 660)
    const [sx, sy, sw, sh] = [1921, 660, 1402, 962];
    const th = 150; const ph = sh - th - 30; const pw = phoneW(ph); const dw = 1060; const dh = deskH(dw);
    const total = dw + pw - 90; const dx = sx + (sw - total) / 2; const px = dx + dw - 90; const ay = sy + th + 30;
    return { W: 5244, H: 2950, safe: [sx, sy, sw, sh], glow: [2622, 1300, 2200],
      text: { x: sx, y: sy, w: sw, h: th, size: 104, center: true, html: `<h1>${COPY.universal}</h1>` },
      art: desk('desk-desk-c.png', dx, ay + (ph - dh) / 2, dw) + phone('home-phone-c.png', px, ay, ph) };
  }
  // search 3840 × 2560, safe 2168 × 1030 at (836, 765)
  const [sx, sy, sw, sh] = [836, 765, 2168, 1030];
  const ph = sh; const pw = phoneW(ph); const gap = 56;
  const p2 = sx + sw - pw; const p1 = p2 - gap - pw;
  return { W: 3840, H: 2560, safe: [sx, sy, sw, sh], glow: [2300, 1280, 2000],
    text: { x: sx, y: sy, w: p1 - sx - 120, h: sh, size: 150, html: `<h1>${COPY.search}</h1><p>${COPY.searchSub}</p>` },
    art: phone('home-phone-c.png', p1, sy, ph) + phone('approve-phone-c.png', p2, sy, ph) };
}

function page(L) {
  const t = L.text;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{position:relative;width:${L.W}px;height:${L.H}px;overflow:hidden;color:#f0f6fc;
    font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;
    background:radial-gradient(120% 90% at 50% 0%,#1f3b73 0%,#0d1526 50%,#070b14 100%)}
  .glow{position:absolute;border-radius:50%;transform:translate(-50%,-50%);left:${L.glow[0]}px;top:${L.glow[1]}px;width:${L.glow[2]}px;height:${L.glow[2]}px;
    background:radial-gradient(circle,rgba(56,139,253,.30),rgba(56,139,253,0) 62%)}
  .glow2{position:absolute;border-radius:50%;transform:translate(-50%,-50%);left:${L.W * 0.18}px;top:${L.H * 0.85}px;width:${L.W * 0.5}px;height:${L.W * 0.5}px;
    background:radial-gradient(circle,rgba(163,113,247,.16),rgba(163,113,247,0) 62%)}
  .grid{position:absolute;inset:0;background-image:radial-gradient(rgba(150,180,255,.10) 2px,transparent 2.6px);background-size:56px 56px;
    -webkit-mask-image:radial-gradient(ellipse 60% 70% at ${L.glow[0]}px ${L.glow[1]}px,#000 0%,transparent 100%);mask-image:radial-gradient(ellipse 60% 70% at ${L.glow[0]}px ${L.glow[1]}px,#000 0%,transparent 100%)}
  .text{position:absolute;left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;display:flex;flex-direction:column;justify-content:center;
    ${t.center ? 'align-items:center;text-align:center;' : ''}}
  h1{font-size:${t.size}px;line-height:1.08;font-weight:800;letter-spacing:-.02em;white-space:nowrap}
  h1 em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
  .text p{margin-top:.6em;font-size:${Math.round(t.size * 0.36)}px;line-height:1.4;color:#9fb0c8;font-weight:500}
  .phone{position:absolute;transform-origin:0 0;width:${PW}px;border-radius:150px;padding:30px;
    background:linear-gradient(145deg,#3a4150,#151a23 40%,#2b313d);box-shadow:0 60px 160px rgba(0,0,0,.6),inset 0 0 0 3px rgba(255,255,255,.08)}
  .screen{position:relative;border-radius:122px;overflow:hidden;background:#0d1117}
  .screen img.app{display:block;width:100%}
  .sb{display:flex;justify-content:space-between;align-items:center;height:141px;padding:24px 88px 0 104px;font-size:54px;font-weight:600;background:#161b22;color:#f0f6fc;fill:#f0f6fc}
  .sbr{display:flex;gap:16px;align-items:center}
  .island{position:absolute;top:34px;left:50%;transform:translateX(-50%);width:330px;height:96px;border-radius:60px;background:#000}
  .home-ind{height:77px;background:#0d1117;position:relative}
  .home-ind:after{content:'';position:absolute;left:50%;bottom:18px;transform:translateX(-50%);width:320px;height:12px;border-radius:6px;background:#f0f6fc}
  .desk{position:absolute;transform-origin:0 0;width:${DW}px;border-radius:40px;overflow:hidden;background:#161b22;
    box-shadow:0 80px 220px rgba(0,0,0,.65),0 0 0 4px rgba(255,255,255,.10)}
  .desk .bar{height:96px;display:flex;gap:30px;align-items:center;padding-left:44px;background:#161b22;border-bottom:2px solid #30363d}
  .desk .bar i{width:34px;height:34px;border-radius:50%}
  .desk img{display:block;width:${DW}px}
  </style></head><body><div class="grid"></div><div class="glow"></div><div class="glow2"></div>${L.art}<div class="text">${t.html}</div>
  <script>for (const h of document.querySelectorAll('.text h1, .text p')) {
    const box = h.parentElement; let s = parseFloat(getComputedStyle(h).fontSize);
    while (s > 20 && (h.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight)) { s -= 2; h.style.fontSize = s + 'px'; }
  }</script></body></html>`;
}

(async () => {
  const browser = await chromium.launch();
  fs.mkdirSync(`final/creative-${lang}`, { recursive: true });
  for (const [kind, name] of [['universal', '1-universal-16x9-5244x2950'], ['header', '2-header-21x9-3840x1646'], ['search', '3-search-3x2-3840x2560']]) {
    const L = layout(kind);
    const p = await browser.newPage({ viewport: { width: L.W, height: L.H }, deviceScaleFactor: 1 });
    await p.setContent(page(L), { waitUntil: 'load' });
    await p.waitForTimeout(500);
    await p.screenshot({ path: `final/creative-${lang}/${name}.png` });
    if (process.env.SAFE) { // preview with the safe area outlined
      await p.evaluate((s) => { const d = document.createElement('div'); Object.assign(d.style, { position: 'absolute', left: s[0] + 'px', top: s[1] + 'px', width: s[2] + 'px', height: s[3] + 'px', outline: '6px dashed #f00', zIndex: 9 }); document.body.append(d); }, L.safe);
      await p.screenshot({ path: `final/creative-${lang}/${name}-safe.png` });
    }
    await p.close();
    console.log('wrote', name);
  }
  await browser.close();
})();
