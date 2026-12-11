// node shoot.cjs <scene> [phone|ipad] — captures one scene of scenes.cjs on the real App with the mock data.
const pw = require('./tools/node_modules/playwright'); const chromium = pw[process.env.BROWSER || 'chromium']; const { devices } = pw;
const scenes = require('./scenes.cjs');
const SIZES = { phone: [440, 860, 3, 'iPhone 15 Pro Max'], ipad: [1032, 1332, 2, 'iPad Pro 11'], 'duo-inner': [951, 669, 3], 'duo-outer': [466, 678, 3], 'ipad-dock': [1032, 1332, 2] };
// iPhone Duo as the native App sees it (main.mm's hints, values measured on the iOS 27.2 simulator): insets
// top/bottom/left/right, the vertical system-bar edge, where its status area ends, and the rail centre.
const DUO = { 'duo-inner': { sa: [0, 34, 0, 84], vbar: 'right', vbarTop: 124, vbarMid: 49 },
  'duo-outer': { sa: [0, 34, 0, 84], vbar: 'right', vbarTop: 174, vbarMid: 49 },
  // iPad 13" as the native App (touch, so tools dock); status bar and home indicator are drawn around the capture.
  'ipad-dock': { sa: [0, 0, 0, 0], ratio: 0.52, ua: 'Mozilla/5.0 (iPad; CPU OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' } };
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
(async () => {
  const [name, form = 'phone'] = process.argv.slice(2);
  require('fs').mkdirSync(`out/${process.env.SHOT_LANG || 'en'}`, { recursive: true });
  const [w, h, dpr, ua] = SIZES[form];
  const scene = scenes[name];
  const browser = await chromium.launch();
  const duo = DUO[form];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: form === 'phone' || !!duo, hasTouch: true,
    userAgent: duo ? duo.ua || IOS_UA : devices[ua].userAgent, colorScheme: 'dark', timezoneId: 'UTC', locale: 'en-US' });
  if (duo) await ctx.addInitScript((d) => {
    localStorage.setItem('baton-side-panel-ratio', String(d.ratio || 0.5));
    window.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null), transformCallback: () => 0, metadata: {} };
    const apply = () => { const r = document.documentElement, s = r.style;
      ['sat', 'sab', 'sal', 'sar'].forEach((k, i) => s.setProperty('--' + k, d.sa[i] + 'px'));
      if (d.vbar) { s.setProperty('--vbar-top', d.vbarTop + 'px'); s.setProperty('--vbar-mid', d.vbarMid + 'px'); r.dataset.vbar = d.vbar; } };
    if (document.documentElement) apply(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); apply(); } }).observe(document, { childList: true });
  }, { ...duo, ratio: scene.ratio || duo.ratio });
  // The fixtures' "now" (status bar 9:41); the clock keeps running so animations and timers behave.
  await ctx.addInitScript(() => { const shift = Date.parse('2026-11-29T09:41:30Z') - Date.now(); const R = Date;
    class D extends R { constructor(...a) { super(...(a.length ? a : [R.now() + shift])); } static now() { return R.now() + shift; } }
    window.Date = D; });
  await ctx.addInitScript(() => { localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin);
    localStorage.setItem('baton-theme', 'dark'); }, null);
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style');
    st.textContent = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'
      + '.runtime-mark-mono .runtime-icon{visibility:visible!important;filter:brightness(0) invert(.92)}.runtime-mark-mono::before{display:none!important}'; document.head.append(st); }));
  await ctx.addInitScript((lang) => localStorage.setItem('shotsLang', lang), process.env.SHOT_LANG || 'en');
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.route(/\/api\//, (r) => r.fulfill({ json: {} }));
  if (scene.data) await page.route(/\/_shots\/data-\w+\.json/, async (route) => { const data = await (await route.fetch()).json(); scene.data(data); route.fulfill({ json: data }); });
  await page.goto(`http://localhost:${process.env.PORT || 5180}/index.html` + (scene.route || ''));
  await page.waitForTimeout(1500);
  if (scene.run) await scene.run(page, form);
  await page.waitForTimeout(600);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); }))));
  await page.waitForTimeout(300);
  // WebKit's overlay scrollbars ignore the CSS above while they fade: freeze every scroller (scrollTop is kept).
  await page.evaluate(() => { for (const el of document.querySelectorAll('*')) { const o = getComputedStyle(el).overflowY;
    if (o === 'auto' || o === 'scroll') { const t = el.scrollTop; el.style.setProperty('overflow-y', 'hidden', 'important'); el.scrollTop = t; } }
    document.querySelectorAll('.si-track').forEach((n) => n.remove()); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `out/${process.env.SHOT_LANG || 'en'}/${name}-${form}.png` });
  if (process.env.PROBE) console.log(await page.evaluate(process.env.PROBE));
  if (logs.length) console.log(logs.join('\n'));
  await browser.close();
})();
