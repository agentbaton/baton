// node shoot.cjs <scene> [phone|ipad] — captures one scene of scenes.cjs on the real App with the mock data.
const pw = require('./tools/node_modules/playwright'); const chromium = pw[process.env.BROWSER || 'chromium']; const { devices } = pw;
const scenes = require('./scenes.cjs');
const SIZES = { phone: [440, 860, 3, 'iPhone 15 Pro Max'], ipad: [1032, 1332, 2, 'iPad Pro 11'] };
(async () => {
  const [name, form = 'phone'] = process.argv.slice(2);
  require('fs').mkdirSync(`out/${process.env.SHOT_LANG || 'en'}`, { recursive: true });
  const [w, h, dpr, ua] = SIZES[form];
  const scene = scenes[name];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: form === 'phone', hasTouch: true,
    userAgent: devices[ua].userAgent, colorScheme: 'dark', timezoneId: 'UTC', locale: 'en-US' });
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
  if (logs.length) console.log(logs.join('\n'));
  await browser.close();
})();
