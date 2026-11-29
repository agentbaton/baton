// node shoot.cjs <scene> [phone|ipad] — captures one scene of scenes.cjs on the real App with the mock data.
const pw = require('./tools/node_modules/playwright'); const chromium = pw[process.env.BROWSER || 'chromium']; const { devices } = pw;
const scenes = require('./scenes.cjs');
const SIZES = { phone: [440, 860, 3, 'iPhone 15 Pro Max'], ipad: [1032, 1376, 2, 'iPad Pro 11'], desktop: [1280, 720, 2, 'Desktop Safari'] };
(async () => {
  const [name, form = 'phone'] = process.argv.slice(2);
  require('fs').mkdirSync(`out/${process.env.SHOT_LANG || 'en'}`, { recursive: true });
  const [w, h, dpr, ua] = SIZES[form];
  const scene = scenes[name];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: form === 'phone', hasTouch: form !== 'desktop',
    userAgent: devices[ua].userAgent, colorScheme: 'dark', timezoneId: 'UTC', locale: 'en-US' });
  await ctx.clock.setFixedTime(new Date('2026-11-29T09:41:30Z'));
  await ctx.addInitScript(() => { localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin);
    localStorage.setItem('baton-theme', 'dark'); }, null);
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style');
    st.textContent = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'; document.head.append(st); }));
  await ctx.addInitScript((lang) => localStorage.setItem('shotsLang', lang), process.env.SHOT_LANG || 'en');
  if (form === 'desktop') await ctx.addInitScript(() => localStorage.setItem('baton-side-panel-ratio', '0.45'));
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.route(/\/api\//, (r) => r.fulfill({ json: {} }));
  await page.goto(`http://localhost:${process.env.PORT || 5180}/index.html` + (scene.route || ''));
  await page.waitForTimeout(1500);
  // Mono runtime marks (Codex) inline only from the SVG cache the first load fills; WebKit may not paint the mask fallback.
  if (form === 'desktop' && name === 'home') { await page.reload(); await page.waitForTimeout(1500); }
  if (scene.run) await scene.run(page, form);
  await page.waitForTimeout(600);
  // Capture the "✢ Verb..." status between its typing animations, not mid-word.
  if (form === 'desktop') await page.waitForFunction(() => !document.querySelector('.cc-cursor'), null, { timeout: 4000 }).catch(() => {});
  await page.screenshot({ path: `out/${process.env.SHOT_LANG || 'en'}/${name}-${form}.png` });
  if (logs.length) console.log(logs.join('\n'));
  await browser.close();
})();
