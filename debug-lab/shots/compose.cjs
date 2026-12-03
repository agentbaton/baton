// node compose.cjs <lang> [form] [ids…] — App Store frames: headline + device frame around out/<scene>-<form>.png.
const fs = require('fs');
const path = require('path');
const chromium = require('./tools/node_modules/playwright')[process.env.BROWSER || 'chromium'];
const copy = require('./copy.json');
const ASSETS = path.resolve(__dirname, '../../web/public/assets');
const SIZE = { phone: [1320, 2868], ipad: [2064, 2752] };
const icons = ['claude-code', 'codex', 'runtime-opencode', 'runtime-kiro', 'runtime-pi', 'runtime-hermes', 'runtime-dsh'];
const img = (file) => 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + fs.readFileSync(file).toString('base64');

const statusBar = `<div class="sb"><span>9:41</span><span class="sbr">
  <svg width="62" height="36" viewBox="0 0 19 12"><rect x="0" y="7.5" width="3" height="4.5" rx=".7"/><rect x="5" y="5" width="3" height="7" rx=".7"/><rect x="10" y="2.5" width="3" height="9.5" rx=".7"/><rect x="15" y="0" width="3" height="12" rx=".7"/></svg>
  <svg width="56" height="40" viewBox="0 0 17 12"><path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8.5.6 10.2 10.2 0 0 0 1.3 3.5l1.2 1.2a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.6.5 3.6 1.4l1.2-1.2a6.8 6.8 0 0 0-9.6 0l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Zm0 3.4c.5 0 .9.2 1.2.5L8.5 11 7.3 9.6c.3-.3.7-.5 1.2-.5Z"/></svg>
  <svg width="86" height="40" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" opacity=".5"/></svg></span></div>`;

// iPad 13" portrait in Apple's official iPad Pro (M5) 13" Space Black bezel (bezel-ipad13.png, fetched by run.sh; not committed).
// Its screen opening is exactly 2064×2752 at (118, 124): 24 pt status bar + 1332 pt App (out/*-ipad.png @2x) + 20 pt home indicator.
const BEZEL = { file: path.join(__dirname, 'bezel-ipad13.png'), w: 2300, h: 3000, x: 118, y: 124, scale: 0.75, screenTop: 680 };
const ipadStatus = (lang) => `<div class="sb"><span>9:41&nbsp;&nbsp;${lang === 'zh' ? '6月9日 周二' : 'Tue Jun 9'}</span><span class="sbr">
  <svg width="44" height="31" viewBox="0 0 17 12"><path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8.5.6 10.2 10.2 0 0 0 1.3 3.5l1.2 1.2a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.6.5 3.6 1.4l1.2-1.2a6.8 6.8 0 0 0-9.6 0l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Zm0 3.4c.5 0 .9.2 1.2.5L8.5 11 7.3 9.6c.3-.3.7-.5 1.2-.5Z"/></svg>
  <span>100%</span>
  <svg width="68" height="33" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" opacity=".5"/></svg></span></div>`;
// Runtimes the App recolours (mono: true in web/js/runtimes.js); drawn light here.
const MONO = ['codex', 'runtime-opencode', 'runtime-hermes', 'runtime-grok'];
// iPad: every runtime in the App's order (web/js/runtimes.js).
const IPAD_ICONS = ['claude-code', 'codex', 'runtime-dsh', 'runtime-agy', 'runtime-opencode', 'runtime-hermes', 'runtime-kiro', 'runtime-pi', 'runtime-grok'];
// iPad wording: no phone, and no Chinese line ending in punctuation.
const IPAD_COPY = {
  en: { terminal: { title: 'Your terminal,<br><em>on your iPad</em>' }, live: { title: 'Watch your agents<br><em>work, live</em>' } },
  zh: {
    home: { title: '你的 Agent<br><em>随身带着</em>' },
    approve: { sub: '不用走回电脑前，点一下就行' },
    notify: { title: '需要你时<br><em>立刻知道</em>' },
    live: { title: '实时看着<br><em>Agent 干活</em>' },
    terminal: { title: '电脑上的终端<br><em>iPad 上直接用</em>' },
    git: { title: '查看改动<br><em>提交和推送</em>' },
  },
};

function ipadPage(scene, lang) {
  const [W, H] = SIZE.ipad;
  const t = { ...copy[lang][scene.id], ...IPAD_COPY[lang][scene.id] };
  // Terminal, Git and Files dock beside the chat on iPad (touch window ≥ 620 × 500).
  const form = ['terminal', 'git', 'files'].includes(scene.id) ? 'ipad-dock' : 'ipad';
  const shot = img(path.join(__dirname, 'out', lang, `${scene.shot}-${form}.png`));
  const B = BEZEL, pt = 2; // screen drawn at 2 px/pt, then the whole device is scaled
  const screenTop = B.screenTop + (scene.id === 'agents' ? 150 : 0);
  const left = (W - B.w * B.scale) / 2, top = screenTop - B.y * B.scale;
  const notify = scene.id === 'notify';
  const icon = img(path.join(__dirname, 'appicon.png'));
  const notes = notify ? `<div class="notes">${copy[lang].notifications.map((n) => `<div class="note"><img src="${icon}"><div class="nt"><b><i>${n.project}</i><span>${n.time}</span></b><b><i>${n.session}</i></b><div>${n.body}</div></div></div>`).join('')}</div>` : '';
  const logos = scene.id === 'agents' ? `<div class="logos">${IPAD_ICONS.map((i) => `<img class="${MONO.includes(i) ? 'mono' : ''}" src="${img(path.join(ASSETS, i + '.svg'))}">`).join('')}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;color:#f0f6fc;
    background:radial-gradient(120% 60% at 50% 0%,#1f3b73 0%,#0d1526 45%,#070b14 100%)}
  .glow{position:absolute;width:2000px;height:1800px;left:50%;top:900px;transform:translateX(-50%);border-radius:50%;
    background:radial-gradient(circle,rgba(56,139,253,.26),rgba(56,139,253,0) 60%)}
  h1{position:relative;text-align:center;font-size:136px;line-height:1.06;font-weight:800;letter-spacing:-.02em;margin:118px 120px 0}
  h1 em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
  p.sub{position:relative;text-align:center;font-size:58px;line-height:1.3;color:#9fb0c8;margin:36px 160px 0;font-weight:500}
  .logos{position:relative;display:flex;justify-content:center;gap:38px;margin-top:58px}
  .logos img{width:136px;height:136px;padding:23px;border-radius:36px;background:rgba(255,255,255,.14);box-shadow:inset 0 0 0 2px rgba(255,255,255,.18)}
  .logos img.mono{filter:brightness(0) invert(.92)}
  .dev{position:absolute;left:${left}px;top:${top}px;width:${B.w}px;height:${B.h}px;transform:scale(${B.scale});transform-origin:0 0;
    filter:drop-shadow(0 70px 120px rgba(0,0,0,.55))}
  .dev img.bezel{position:absolute;left:0;top:0;width:${B.w}px;height:${B.h}px;z-index:2}
  .screen{position:absolute;left:${B.x}px;top:${B.y}px;width:${1032 * pt}px;height:${1376 * pt}px;overflow:hidden;background:#0d1117}
  .screen img.app{display:block;width:100%}
  .sb{display:flex;justify-content:space-between;align-items:center;height:${24 * pt}px;padding:${4 * pt}px ${22 * pt}px 0 ${28 * pt}px;font-size:${15 * pt}px;
    font-weight:600;letter-spacing:.01em;background:var(--bar,#161b22);color:#f0f6fc;fill:#f0f6fc}
  .sbr{display:flex;gap:${6 * pt}px;align-items:center}
  .home-ind{height:${20 * pt}px;background:var(--foot,#0d1117);position:relative}
  .home-ind:after{content:'';position:absolute;left:50%;bottom:${7 * pt}px;transform:translateX(-50%);width:${200 * pt}px;height:${5 * pt}px;border-radius:9px;background:#f0f6fc}
  .notes{position:absolute;left:50%;transform:translateX(-50%);top:${48 * pt + 40}px;width:1650px;display:flex;flex-direction:column;gap:34px;z-index:3}
  .note{display:flex;gap:42px;align-items:center;padding:45px 53px;border-radius:64px;background:rgba(40,44,52,.86);backdrop-filter:blur(40px);
    box-shadow:0 40px 100px rgba(0,0,0,.55),inset 0 0 0 2px rgba(255,255,255,.07)}
  .note img{width:128px;height:128px;border-radius:29px;flex:none}
  .nt{flex:1;min-width:0;font-size:53px;line-height:1.3;color:#d7dde6}
  .nt b{display:flex;justify-content:space-between;gap:26px;font-weight:700;white-space:nowrap;color:#f0f6fc}
  .nt b i{font-style:normal;overflow:hidden;text-overflow:ellipsis}
  .nt b span{font-weight:400;color:#9aa4b2;font-size:45px;flex:none}
  .dim img.app,.dim .home-ind{filter:brightness(.45) blur(3px)}
  .dim .sb{filter:brightness(.6)}
  </style></head><body><div class="glow"></div>
  <h1>${t.title}</h1>${scene.id === 'agents' ? '' : `<p class="sub">${t.sub}</p>`}${logos}
  <div class="dev"><div class="screen ${notify ? 'dim' : ''}">${ipadStatus(lang)}<img class="app" src="${shot}"><div class="home-ind"></div>${notes}</div><img class="bezel" src="${img(B.file)}"></div>
  <script>
  // The status bar and home indicator take the App's own top-bar and bottom colours.
  {
  const im = document.querySelector('img.app');
  const px = (y) => { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d');
    g.drawImage(im, 4, y, 1, 1, 0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return 'rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')'; };
  const done = () => { document.body.style.setProperty('--bar', px(4)); document.body.style.setProperty('--foot', px(im.naturalHeight - 2)); document.body.dataset.ready = 1; };
  if (im.complete) done(); else im.onload = done;
  }
  </script>
  </body></html>`;
}

function page(scene, lang, form) {
  if (form === 'ipad') return ipadPage(scene, lang);
  const [W, H] = SIZE[form];
  const t = copy[lang][scene.id];
  const phone = form === 'phone';
  const shot = img(path.join(__dirname, 'out', lang, `${scene.shot}-${form}.png`));
  const devW = phone ? 1060 : 1640;
  const extra = scene.id === 'notify' ? notifications(copy[lang].notifications) : '';
  const logos = scene.id === 'agents' ? `<div class="logos">${icons.map((i) => `<img src="${img(path.join(ASSETS, i + '.svg'))}">`).join('')}</div>` : '';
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
  .logos{position:relative;display:flex;justify-content:center;gap:34px;margin-top:56px}
  .logos img{width:104px;height:104px;padding:20px;border-radius:30px;background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 2px rgba(255,255,255,.08)}
  .notes{position:absolute;left:50%;transform:translateX(-50%);top:${phone ? 990 : 900}px;width:${devW - 80}px;display:flex;flex-direction:column;gap:30px;z-index:3}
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
  <h1>${t.title}</h1><p class="sub">${t.sub}</p>${logos}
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
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  fs.mkdirSync(`final/${lang}-${form}`, { recursive: true });
  for (const [i, scene] of copy.scenes.entries()) {
    if (only.length && !only.includes(scene.id)) continue;
    await p.setContent(page(scene, lang, form), { waitUntil: 'load' });
    await p.waitForTimeout(300);
    if (form === 'ipad') await p.waitForSelector('body[data-ready]', { state: 'attached' });
    await p.screenshot({ path: `final/${lang}-${form}/${i + 1}-${scene.id}.png` });
    console.log('wrote', `${i + 1}-${scene.id}`);
  }
  await browser.close();
})();
