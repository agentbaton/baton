// node compose.cjs <lang> [form] [ids…] — App Store frames: headline + device frame around out/<scene>-<form>.png.
const fs = require('fs');
const path = require('path');
const chromium = require('./tools/node_modules/playwright')[process.env.BROWSER || 'chromium'];
const copy = require('./copy.json');
const ASSETS = path.resolve(__dirname, '../../web/public/assets');
const SIZE = { phone: [1320, 2868], ipad: [2064, 2752] };
// Runtimes in the App's order with its mono flag (web/js/runtimes.js): mono icons are recoloured light like the App does.
const RT = [...fs.readFileSync(path.resolve(__dirname, '../../web/js/runtimes.js'), 'utf8').matchAll(/icon: (?:'\.\/assets\/([\w-]+)\.svg'|icon\('([\w-]+)'\)), mono: (true|false)/g)]
  .map((m) => ({ file: m[1] || 'runtime-' + m[2], mono: m[3] === 'true' }));
const img = (file) => 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + fs.readFileSync(file).toString('base64');

const statusBar = `<div class="sb"><span>9:41</span><span class="sbr">
  <svg width="62" height="36" viewBox="0 0 19 12"><rect x="0" y="7.5" width="3" height="4.5" rx=".7"/><rect x="5" y="5" width="3" height="7" rx=".7"/><rect x="10" y="2.5" width="3" height="9.5" rx=".7"/><rect x="15" y="0" width="3" height="12" rx=".7"/></svg>
  <svg width="56" height="40" viewBox="0 0 17 12"><path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8.5.6 10.2 10.2 0 0 0 1.3 3.5l1.2 1.2a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.6.5 3.6 1.4l1.2-1.2a6.8 6.8 0 0 0-9.6 0l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Zm0 3.4c.5 0 .9.2 1.2.5L8.5 11 7.3 9.6c.3-.3.7-.5 1.2-.5Z"/></svg>
  <svg width="86" height="40" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" opacity=".5"/></svg></span></div>`;

function page(scene, lang, form) {
  const [W, H] = SIZE[form];
  const t = copy[lang][scene.id];
  const phone = form === 'phone';
  const shot = img(path.join(__dirname, 'out', lang, `${scene.shot}-${form}.png`));
  const devW = phone ? 1060 : 1640;
  const extra = scene.id === 'notify' ? notifications(copy[lang].notifications) : '';
  const logos = scene.id === 'agents' ? `<div class="logos">${RT.map((r) => `<span><img${r.mono ? ' class="mono"' : ''} src="${img(path.join(ASSETS, r.file + '.svg'))}"></span>`).join('')}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;color:#f0f6fc;
    background:radial-gradient(120% 60% at 50% 0%,#1f3b73 0%,#0d1526 45%,#070b14 100%)}
  .glow{position:absolute;width:1400px;height:1400px;left:50%;top:${phone ? 1150 : 1050}px;transform:translateX(-50%);border-radius:50%;
    background:radial-gradient(circle,rgba(56,139,253,.28),rgba(56,139,253,0) 60%)}
  h1{position:relative;text-align:center;font-size:${phone ? 112 : 128}px;line-height:1.08;font-weight:800;letter-spacing:-.02em;margin:${phone ? 190 : 150}px 90px 0}
  h1 em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
  p.sub{position:relative;text-align:center;font-size:${phone ? 50 : 56}px;line-height:1.35;color:#9fb0c8;margin:44px 120px 0;font-weight:500}
  .dev{position:absolute;left:50%;transform:translateX(-50%);top:${phone ? 760 : 700}px;width:${devW}px;border-radius:${phone ? 150 : 90}px;padding:${phone ? 30 : 34}px;
    background:linear-gradient(145deg,#3a4150,#151a23 40%,#2b313d);box-shadow:0 60px 160px rgba(0,0,0,.6),inset 0 0 0 3px rgba(255,255,255,.08)}
  .screen{position:relative;border-radius:${phone ? 122 : 58}px;overflow:hidden;background:#0d1117}
  .screen img.app{display:block;width:100%}
  .sb{display:${phone ? 'flex' : 'none'};justify-content:space-between;align-items:center;height:141px;padding:24px 88px 0 104px;font-size:54px;font-weight:600;background:#161b22;color:#f0f6fc;fill:#f0f6fc}
  .sbr{display:flex;gap:16px;align-items:center}
  .island{position:absolute;top:34px;left:50%;transform:translateX(-50%);width:330px;height:96px;border-radius:60px;background:#000;display:${phone ? 'block' : 'none'}}
  .home-ind{display:${phone ? 'block' : 'none'};height:77px;background:#0d1117;position:relative}
  .home-ind:after{content:'';position:absolute;left:50%;bottom:18px;transform:translateX(-50%);width:320px;height:12px;border-radius:6px;background:#f0f6fc}
  .logos{position:absolute;left:0;right:0;top:${phone ? 520 : 560}px;display:flex;justify-content:center;gap:24px}
  .logos span{display:flex;align-items:center;justify-content:center;width:120px;height:120px;border-radius:33px;background:rgba(255,255,255,.14);box-shadow:inset 0 0 0 2px rgba(255,255,255,.18)}
  .logos img{width:76px;height:76px}
  .notes{position:absolute;left:50%;transform:translateX(-50%);top:${phone ? 990 : 900}px;width:${devW - 80}px;display:flex;flex-direction:column;gap:30px;z-index:3}
  .logos img.mono{filter:brightness(0) invert(.92)}
  .note{display:flex;gap:30px;align-items:center;padding:38px 40px;border-radius:56px;background:rgba(40,44,52,.82);backdrop-filter:blur(30px);
    box-shadow:0 30px 80px rgba(0,0,0,.55),inset 0 0 0 2px rgba(255,255,255,.07)}
  .note img{width:100px;height:100px;border-radius:24px}
  .note b{display:flex;justify-content:space-between;gap:20px;font-size:40px;font-weight:700;white-space:nowrap}
  .note b i{font-style:normal;overflow:hidden;text-overflow:ellipsis}
  .note b span{font-weight:400;color:#9aa4b2;font-size:36px;flex:none}
  .note div{flex:1;min-width:0;font-size:42px;line-height:1.3;color:#d7dde6}
  .dim .screen img.app,.dim .screen .home-ind{filter:brightness(.45) blur(2px)}
  .dim .screen .sb{background:#0a0c0f}
  </style></head><body><div class="glow"></div>
  <h1>${t.title}</h1>${t.sub ? `<p class="sub">${t.sub}</p>` : ''}${logos}
  <div class="dev ${scene.id === 'notify' ? 'dim' : ''}"><div class="screen">${statusBar}<img class="app" src="${shot}"><div class="home-ind"></div><div class="island"></div></div></div>${extra}
  </body></html>`;
}

function notifications(list) {
  const icon = img(path.join(__dirname, 'appicon.png'));
  return `<div class="notes">${list.map((n) => `<div class="note"><img src="${icon}"><div><b><i>${n.project}</i><span>${n.time}</span></b><b><i>${n.session}</i></b>${n.body}</div></div>`).join('')}</div>`;
}

(async () => {
  const [lang = 'en', form = 'phone', ...only] = process.argv.slice(2);
  const [W, H] = SIZE[form];
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  fs.mkdirSync(`final/${lang}-${form}`, { recursive: true });
  for (const [i, scene] of copy.scenes.entries()) {
    if (only.length && !only.includes(scene.id)) continue;
    await p.setContent(page(scene, lang, form), { waitUntil: 'load' });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `final/${lang}-${form}/${i + 1}-${scene.id}.png` });
    console.log('wrote', `${i + 1}-${scene.id}`);
  }
  await browser.close();
})();
