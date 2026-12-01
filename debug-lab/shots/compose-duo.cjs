// node compose-duo.cjs <lang> — iPhone Duo App Store frames in Apple's official iPhone Duo bezels (Night Sky, fetched by
// run.sh; not committed) around out/<lang>/<scene>-duo-{inner,outer}.png → final/<lang>-duo/.
const fs = require('fs');
const path = require('path');
const chromium = require('./tools/node_modules/playwright')[process.env.BROWSER || 'chromium'];
const copy = require('./copy.json');
const ASSETS = path.resolve(__dirname, '../../web/public/assets');
const img = (file) => 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + fs.readFileSync(file).toString('base64');
// App order (web/js/runtimes.js); mono ones are recoloured by the App, so light here.
const ICONS = ['claude-code', 'codex', 'runtime-dsh', 'runtime-agy', 'runtime-opencode', 'runtime-hermes', 'runtime-kiro', 'runtime-pi'];
const MONO = ['codex', 'runtime-opencode', 'runtime-hermes'];

// Screen openings of the bezel PNGs are exactly the App Store sizes (3 px/pt). Status column (pt from the
// right edge / top) as the iOS 27.2 simulator draws it: items centred 49 pt from the edge (main.mm --vbar-mid).
const DISPLAYS = {
  inner: { canvas: [2853, 2007], bezel: 'bezel-duo-inner-l.png', bw: 3093, bh: 2247, hx: 120, hy: 120, pw: 951, ph: 669,
    scale: 0.78, screenTop: 400, time: 40, ring: 74 },
  outer: { canvas: [1398, 2034], bezel: 'bezel-duo-outer-p.png', bw: 1574, bh: 2194, hx: 88, hy: 80, pw: 466, ph: 678,
    scale: 0.7, screenTop: 520, time: 93, ring: 127 },
};
// Headlines: one line on the landscape canvas, no phone wording, no Chinese line ending in punctuation.
const FRAMES = [
  { id: 'home', d: 'inner', shot: 'home', en: ['Your agents, <em>in your pocket</em>', copy.en.home.sub], zh: ['你的 Agent <em>随身带着</em>', copy.zh.home.sub] },
  { id: 'approve', d: 'inner', shot: 'approve', en: ['Approve from <em>anywhere</em>', copy.en.approve.sub], zh: ['随时随地<em>审批</em>', '不用走回电脑前，点一下就行'] },
  { id: 'terminal', d: 'inner', shot: 'terminal', en: ['Your terminal, <em>beside the chat</em>', copy.en.terminal.sub], zh: ['终端就在<em>对话旁边</em>', copy.zh.terminal.sub] },
  { id: 'git', d: 'inner', shot: 'git', en: ['Review, commit <em>and push</em>', copy.en.git.sub], zh: ['查看改动 <em>提交和推送</em>', copy.zh.git.sub] },
  { id: 'files', d: 'inner', shot: 'files', en: ['Preview <em>anything</em>', copy.en.files.sub], zh: ['什么文件<em>都能预览</em>', copy.zh.files.sub] },
  { id: 'agents', d: 'inner', shot: 'home', logos: true, en: ['Works with the agents <em>you already use</em>'], zh: ['支持你正在用的<em>各种 Agent</em>'] },
  { id: 'outer-home', d: 'outer', shot: 'home', en: ['Folded or open,<br><em>always at hand</em>', 'Every session on the outer display too'], zh: ['合上或展开<br><em>都在手边</em>', '外屏也能看所有 Session'] },
  { id: 'outer-live', d: 'outer', shot: 'live', en: ['Watch your agents<br><em>work, live</em>', copy.en.live.sub], zh: ['实时看着<br><em>Agent 干活</em>', copy.zh.live.sub] },
];

const status = (D, pt) => {
  const r = 15; // ring radius, pt
  return `<div class="st" style="left:${(D.pw - 49) * pt}px">
  <b style="top:${D.time * pt}px">9:41</b>
  <svg style="top:${D.ring * pt}px" width="${2 * (r + 3) * pt}" height="${2 * (r + 6) * pt}" viewBox="${-r - 3} ${-r - 3} ${2 * r + 6} ${2 * r + 12}">
    <path d="M ${-r * Math.sin(0.5)} ${r * Math.cos(0.5)} A ${r} ${r} 0 1 1 ${r * Math.sin(0.5)} ${r * Math.cos(0.5)}" fill="none" stroke="#30d158" stroke-width="3.4" stroke-linecap="round"/>
    <g transform="scale(1.15) translate(-8.5 -6.5)" fill="#f0f6fc"><path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8.5.6 10.2 10.2 0 0 0 1.3 3.5l1.2 1.2a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.6.5 3.6 1.4l1.2-1.2a6.8 6.8 0 0 0-9.6 0l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Zm0 3.4c.5 0 .9.2 1.2.5L8.5 11 7.3 9.6c.3-.3.7-.5 1.2-.5Z"/></g>
    ${[-4.5, -1.5, 1.5, 4.5].map((x) => `<circle cx="${x}" cy="${r + 4}" r="0.9" fill="#8b949e"/>`).join('')}
  </svg></div>`;
};

function page(f, lang) {
  const D = DISPLAYS[f.d];
  const [W, H] = D.canvas;
  const [title, sub] = f[lang];
  const pt = 3;
  const s = D.scale, screenTop = D.screenTop + (f.logos ? 120 : 0);
  const left = (W - D.bw * s) / 2, top = screenTop - D.hy * s;
  const big = f.d === 'inner';
  const logos = f.logos ? `<div class="logos">${ICONS.map((i) => `<img class="${MONO.includes(i) ? 'mono' : ''}" src="${img(path.join(ASSETS, i + '.svg'))}">`).join('')}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;color:#f0f6fc;
    background:radial-gradient(120% 70% at 50% 0%,#1f3b73 0%,#0d1526 45%,#070b14 100%)}
  .glow{position:absolute;width:${big ? 2600 : 1500}px;height:${big ? 1600 : 1500}px;left:50%;top:${big ? 700 : 900}px;transform:translateX(-50%);border-radius:50%;
    background:radial-gradient(circle,rgba(56,139,253,.24),rgba(56,139,253,0) 60%)}
  h1{position:relative;text-align:center;font-size:${big ? 124 : 96}px;line-height:1.08;font-weight:800;letter-spacing:-.02em;margin:${big ? 92 : 120}px 80px 0;white-space:nowrap}
  h1 em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
  p.sub{position:relative;text-align:center;font-size:${big ? 56 : 46}px;line-height:1.3;color:#9fb0c8;margin:${big ? 26 : 34}px 80px 0;font-weight:500}
  .logos{position:relative;display:flex;justify-content:center;gap:40px;margin-top:48px}
  .logos img{width:132px;height:132px;padding:22px;border-radius:36px;background:rgba(255,255,255,.14);box-shadow:inset 0 0 0 2px rgba(255,255,255,.18)}
  .logos img.mono{filter:brightness(0) invert(.92)}
  .dev{position:absolute;left:${left}px;top:${top}px;width:${D.bw}px;height:${D.bh}px;transform:scale(${s});transform-origin:0 0;
    filter:drop-shadow(0 70px 120px rgba(0,0,0,.55))}
  .dev img.bezel{position:absolute;left:0;top:0;width:${D.bw}px;height:${D.bh}px;z-index:2}
  .screen{position:absolute;left:${D.hx}px;top:${D.hy}px;width:${D.pw * pt}px;height:${D.ph * pt}px;overflow:hidden;background:#0d1117}
  .screen img.app{display:block;width:100%}
  .st{position:absolute;top:0;width:0}
  .st b{position:absolute;transform:translate(-50%,-50%);font-size:${16 * pt}px;font-weight:600;letter-spacing:-.01em;white-space:nowrap}
  .st svg{position:absolute;transform:translate(-50%,-${18 * pt}px)}
  .home-ind{position:absolute;left:50%;bottom:${8 * pt}px;transform:translateX(-50%);width:${(big ? 180 : 134) * pt}px;height:${5 * pt}px;border-radius:9px;background:#f0f6fc}
  </style></head><body><div class="glow"></div>
  <h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}${logos}
  <div class="dev"><div class="screen"><img class="app" src="${img(path.join(__dirname, 'out', lang, `${f.shot}-duo-${f.d}.png`))}">${status(D, pt)}<div class="home-ind"></div></div>
  <img class="bezel" src="${img(path.join(__dirname, D.bezel))}"></div>
  </body></html>`;
}

(async () => {
  const [lang = 'en', ...only] = process.argv.slice(2);
  const browser = await chromium.launch();
  fs.mkdirSync(`final/${lang}-duo`, { recursive: true });
  for (const [i, f] of FRAMES.entries()) {
    if (only.length && !only.includes(f.id)) continue;
    const [W, H] = DISPLAYS[f.d].canvas;
    const p = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await p.setContent(page(f, lang), { waitUntil: 'load' });
    await p.waitForTimeout(300);
    const name = `${i + 1}-${f.d === 'inner' ? 'inner-landscape' : 'outer-portrait'}-${f.id.replace('outer-', '')}.png`;
    await p.screenshot({ path: `final/${lang}-duo/${name}` });
    await p.close();
    console.log('wrote', name);
  }
  await browser.close();
})();
