// node shoot.cjs <scene> [phone|ipad] — captures one scene of scenes.cjs on the real App with the mock data.
const pw = require('./tools/node_modules/playwright'); const chromium = pw[process.env.BROWSER || 'chromium']; const { devices } = pw;
const scenes = require('./scenes.cjs');
const SIZES = { phone: [440, 860, 3, 'iPhone 15 Pro Max'], ipad: [1032, 1376, 2, 'iPad Pro 11'], desk: [1440, 900, 2, 'Desktop Safari'] };
// NO_RUNTIME=1: runtime logos hidden (creative assets may not show other products' marks); output gets a -c suffix.
const NR = process.env.NO_RUNTIME === '1';
(async () => {
  const [name, form = 'phone'] = process.argv.slice(2);
  require('fs').mkdirSync(`out/${process.env.SHOT_LANG || 'en'}`, { recursive: true });
  const [w, h, dpr, ua] = SIZES[form];
  const scene = scenes[name];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: form === 'phone', hasTouch: form !== 'desk',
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
  if (NR) await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style');
    st.textContent = '.runtime-mark,.session-runtime-label{display:none!important}'; document.head.append(st); }));
  await ctx.addInitScript((lang) => localStorage.setItem('shotsLang', lang), process.env.SHOT_LANG || 'en');
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.route(/\/api\//, (r) => r.fulfill({ json: {} }));
  if (scene.data) await page.route(/\/_shots\/data-\w+\.json/, async (route) => { const data = await (await route.fetch()).json(); scene.data(data); route.fulfill({ json: data }); });
  await page.goto(`http://localhost:${process.env.PORT || 5180}/index.html` + (scene.route || ''));
  await page.waitForTimeout(1500);
  if (scene.run) await scene.run(page);
  await page.waitForTimeout(600);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 3000); }))));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `out/${process.env.SHOT_LANG || 'en'}/${name}-${form}${NR ? '-c' : ''}.png` });
  if (logs.length) console.log(logs.join('\n'));
  await browser.close();
})();
