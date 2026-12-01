// node compose-mac.cjs <lang> [ids…] — Mac App Store frames (2880×1800): headline + macOS window (traffic lights,
// the App's own tab strip) around out/<lang>/<shot>-desktop.png.
const fs = require('fs');
const path = require('path');
const chromium = require('./tools/node_modules/playwright')[process.env.BROWSER || 'chromium'];
const copy = require('./copy-mac.json');
const WEB = path.resolve(__dirname, '../../web');
const ASSETS = path.join(WEB, 'public/assets');
const [W, H] = [2880, 1800];
const WIN_W = 2200; // window width on the canvas; the App is 1280 CSS px wide
const K = WIN_W / 1280;
// The App's runtime order (web/js/runtimes.js).
const icons = ['claude-code', 'codex', 'runtime-dsh', 'runtime-agy', 'runtime-opencode', 'runtime-hermes', 'runtime-kiro', 'runtime-pi'];
const img = (file) => 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + fs.readFileSync(file).toString('base64');
// Mono runtime marks (mono: true in web/js/runtimes.js) are recoloured light, as the App does on dark.
const MONO = ['codex', 'runtime-opencode', 'runtime-hermes'];
const logo = (i) => {
  if (!MONO.includes(i)) return img(path.join(ASSETS, i + '.svg'));
  const svg = fs.readFileSync(path.join(ASSETS, i + '.svg'), 'utf8').replace(/(fill|stroke)="#[0-9a-f]{3,8}"/gi, '$1="#e6edf3"')
    .replace(/^<svg\s/, '<svg fill="#e6edf3" ');
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
};
const dark = fs.readFileSync(path.join(WEB, 'css/themes/dark.css'), 'utf8');
// The strip's real CSS, minus the document-level rules of its own webview.
const strip = fs.readFileSync(path.join(WEB, 'css/tab-strip.css'), 'utf8').replace(/html, body \{[^}]*\}/, '');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const CLOSE = '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const PLUS = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>';

function page(scene, lang) {
  const t = copy[lang][scene.id];
  const tabs = scene.tab === 'home' ? ['Baton', ...copy[lang].tabs.slice(1)] : copy[lang].tabs;
  const shot = img(path.join(__dirname, 'out', lang, `${scene.shot}-desktop.png`));
  const logos = scene.id === 'agents' ? `<div class="logos">${icons.map((i) => `<img src="${logo(i)}">`).join('')}</div>` : '';
  const top = scene.id === "agents" ? 480 : 432;
  const k = scene.id === 'agents' ? (WIN_W - 100) / 1280 : K;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  ${dark}
  ${strip}
  *{box-sizing:border-box;margin:0}
  body{width:${W}px;height:${H}px;overflow:hidden;font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC","Noto Sans",sans-serif;color:#f0f6fc;
    background:radial-gradient(110% 75% at 50% 0%,#1f3b73 0%,#0d1526 50%,#070b14 100%)}
  .glow{position:absolute;width:2600px;height:1500px;left:50%;top:700px;transform:translateX(-50%);border-radius:50%;
    background:radial-gradient(ellipse,rgba(56,139,253,.25),rgba(56,139,253,0) 62%)}
  h1{position:relative;text-align:center;font-size:104px;line-height:1.1;font-weight:800;letter-spacing:-.02em;margin:104px 120px 0;white-space:nowrap}
  h1 em{font-style:normal;background:linear-gradient(90deg,#79c0ff,#a371f7);-webkit-background-clip:text;color:transparent}
  p.sub{position:relative;text-align:center;font-size:48px;line-height:1.3;color:#9fb0c8;margin:30px 120px 0;font-weight:500}
  .logos{position:absolute;top:284px;left:0;right:0;display:flex;justify-content:center;gap:30px}
  .logos img{width:96px;height:96px;padding:14px;border-radius:26px;background:rgba(255,255,255,.14);box-shadow:inset 0 0 0 2px rgba(255,255,255,.16)}
  .win{position:absolute;left:50%;top:${top}px;width:1280px;transform:translateX(-50%) scale(${k});transform-origin:top center;border-radius:12px;overflow:hidden;
    background:var(--tab-strip);box-shadow:0 0 0 .5px rgba(255,255,255,.22),0 30px 90px rgba(0,0,0,.65),0 8px 24px rgba(0,0,0,.4)}
  .win .tab-strip{position:relative;font:12px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC",sans-serif;background:var(--tab-strip)}
  .lights{position:absolute;left:20px;top:50%;transform:translateY(-50%);display:flex;gap:8px}
  .lights i{width:12px;height:12px;border-radius:50%;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25)}
  .win img.app{display:block;width:1280px;height:720px}
  </style></head><body><div class="glow"></div>
  <h1>${t.title}</h1>${t.sub && !logos ? `<p class="sub">${t.sub}</p>` : ''}${logos}
  <div class="win"><div class="tab-strip"><div class="lights"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div>
    <div class="tab-list">${tabs.map((x, i) => `<div class="tab${i === 0 ? ' active' : ''}"><span class="tab-title">${esc(x)}</span><button class="tab-close">${CLOSE}</button></div>`).join('')}
    <button class="tab-new">${PLUS}</button></div></div>
  <img class="app" src="${shot}"></div>
  </body></html>`;
}

(async () => {
  const [lang = 'en', ...only] = process.argv.slice(2);
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  fs.mkdirSync(`final/${lang}-mac`, { recursive: true });
  for (const [i, scene] of copy.scenes.entries()) {
    if (only.length && !only.includes(scene.id)) continue;
    await p.setContent(page(scene, lang), { waitUntil: 'load' });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `final/${lang}-mac/${i + 1}-${scene.id}.png` });
    console.log('wrote', `${lang}-mac/${i + 1}-${scene.id}`);
  }
  await browser.close();
})();
