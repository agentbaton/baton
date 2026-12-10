// node record.cjs <en|zh> <phone|ipad> <outDir> — deterministic App frame capture for the App Preview video.
// page.clock advances exactly one frame per capture; CSS animations are paused and seeked to the same clock.
const fs = require('fs');
const path = require('path');
const pw = require('../tools/node_modules/playwright');
const { termMock } = require('./term.cjs');

const [lang = 'en', form = 'phone', outDir = 'frames'] = process.argv.slice(2);
const PORT = process.env.PORT || 5196;
const FPS = 30;
const GIT_END = 18 * FPS; // the Git beat ends at 18 s; the agent beat follows (../home/agents-scene.cjs at 0.6×), then the end card
const SPEED = 0.6, END = GIT_END + Math.round(480 * SPEED);
const SIZES = { phone: [443, 790, 2, 'iPhone 15 Pro Max'], ipad: [800, 907, 1.5, 'iPad Pro 11'] };
// iPhone Duo inner display, landscape (951×669 pt), as the native App sees it (debug/store-shots-ipad shoot.cjs):
// insets, the vertical system bar on the right, where its status area ends and the rail centre.
SIZES.duo = [951, 669, 1.5];
const DUO = { sa: [0, 34, 0, 84], vbar: 'right', vbarTop: 124, vbarMid: 49, ratio: 0.56 };
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const SID = '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
const PIPE = 'kiro:8f0b2d4e-1a3c-4e5d-c7f9-3a1b5d9f8e88';
const T = {
  en: { typed: 'Yes, commit and push it.', intro: "I'll commit the fix to `fix/checkout` and push the branch.", done: 'Pushed `fix/checkout`.',
    bucket: 'Which bucket should failed files go to?', needs: 'Needs input' },
  zh: { typed: '好的，提交并推送。', intro: '我先把修复提交到 `fix/checkout`，然后推送这个分支。', done: '已推送 `fix/checkout`。',
    bucket: '失败的文件应该放到哪个存储桶？', needs: '需要输入' },
}[lang];
const A = require('../home/agents.cjs')[lang];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const [w, h, dpr, ua] = SIZES[form];
  const browser = await pw.chromium.launch();
  const duo = form === 'duo';
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: form === 'phone' || duo, hasTouch: true,
    userAgent: duo ? IOS_UA : pw.devices[ua].userAgent, colorScheme: 'dark', timezoneId: 'America/Los_Angeles', locale: lang === 'zh' ? 'zh-CN' : 'en-US' });
  if (duo) await ctx.addInitScript((d) => {
    localStorage.setItem('baton-side-panel-ratio', String(d.ratio));
    window.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null), transformCallback: () => 0, metadata: {} };
    const apply = () => { const r = document.documentElement, st = r.style;
      ['sat', 'sab', 'sal', 'sar'].forEach((k, i) => st.setProperty('--' + k, d.sa[i] + 'px'));
      st.setProperty('--vbar-top', d.vbarTop + 'px'); st.setProperty('--vbar-mid', d.vbarMid + 'px'); r.dataset.vbar = d.vbar; };
    if (document.documentElement) apply(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); apply(); } }).observe(document, { childList: true });
    document.addEventListener('DOMContentLoaded', () => { const el = document.createElement('style');
      el.textContent = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'
        + '.runtime-mark-mono .runtime-icon{visibility:visible!important;filter:brightness(0) invert(.92)}.runtime-mark-mono::before{display:none!important}'
        // The wide-layout banner ignores the right rail (style.css .inapp-stack padding): keep it off the status column.
        + 'html[data-vbar="right"] .inapp-stack{padding-right:calc(var(--sar) + 12px)!important}';
      document.head.append(el); });
  }, DUO);
  await ctx.addInitScript((l) => { localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin);
    localStorage.setItem('baton-theme', 'dark'); localStorage.setItem('shotsLang', l); }, lang);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/\/api\//, (r) => r.fulfill({ json: {} }));
  // The open Session starts at the end of turn 1; turn 2 is streamed live below.
  let turn2 = [];
  await page.route(/\/_shots\/data-\w+\.json/, async (route) => {
    const data = await (await route.fetch()).json();
    const d = data.devices['pc-mac'];
    // the children's rows come after the request this video sends at ~19 s (the mock dates fixtures from the page load)
    require('../home/agents-scene.cjs').fixtures(data, A, (s) => new Date(Date.parse('2026-11-29T09:41:00Z') + (s + 20) * 1000).toISOString());
    const hist = d.history[SID];
    const cut = hist.messages.findIndex((m, i) => i > 0 && m.type === 'user' && typeof m.content === 'string');
    turn2 = hist.messages.slice(cut + 1);
    hist.messages = hist.messages.slice(0, cut);
    hist.status = 'completed';
    d.statusOf[SID] = 'completed';
    route.fulfill({ json: data });
  });
  await page.clock.install({ time: new Date('2026-11-29T09:41:00-08:00') });
  // Warm-up (not recorded): Git with the graph expanded, so the view state cache opens it expanded.
  await page.goto(`http://localhost:${PORT}/index.html#/pc-mac/-Users-alex-code-storefront/${SID}`);
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.openGitStatusPage());
  await page.waitForTimeout(2500);
  await page.getByText('Graph', { exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`http://localhost:${PORT}/index.html?home`);
  await page.waitForTimeout(3000);
  const now0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now0 + 200);
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__rpc = { send_message: (p) => ({ ok: true, turnId: p.turnId, sessionId: p.sessionId }) }; });
  await termMock(page);

  let f = 0;
  let vt = 0; // virtual ms since frame 0
  const taps = [];
  const marks = {};
  const mark = (k) => { marks[k] = +(f / FPS).toFixed(3); };
  const syncAnims = (t) => page.evaluate((t) => {
    for (const a of document.getAnimations()) {
      if (a.__vs == null) { a.__vs = t - (a.currentTime || 0); a.pause(); }
      try { a.currentTime = t - a.__vs; } catch {}
    }
  }, t);
  async function frame(realWait = 15) {
    const next = Math.round(((f + 1) * 1000) / FPS);
    await page.clock.runFor(next - vt);
    vt = next;
    if (realWait) await page.waitForTimeout(realWait);
    await syncAnims(vt);
    await page.screenshot({ path: path.join(outDir, `f${String(f).padStart(4, '0')}.png`) });
    f++;
  }
  const until = async (n, realWait) => { while (f < n) await frame(realWait); };
  async function tap(locator) {
    const b = await locator.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    taps.push({ frame: f, x, y });
    await page.touchscreen.tap(x, y);
  }
  let seq = 0;
  let turnId = '';
  const push = (action, payload = {}) => page.evaluate((e) => window.__push(e),
    { ...payload, action, sessionId: SID, turnId, seq, executionId: turnId, executionSeq: seq++, consumedInputIds: seq > 2 ? [turnId] : [] });
  const stamp = (m) => ({ ...m, timestamp: new Date(now0 + vt).toISOString(), orderKey: undefined });
  // Splits text into word-ish chunks (CJK: 2 characters).
  const chunks = (s) => (/[一-鿿]/.test(s) ? s.match(/[`a-z/]+`?|.{1,2}/gi) : s.match(/\S+\s*/g));
  async function streamText(text, startF, every, uuid) {
    await until(startF);
    await push('stream_block_start', { kind: 'text', name: '' });
    for (const c of chunks(text)) { await push('stream_delta', { chunk: c }); await until(f + every); }
    await push('messages', { messages: [stamp({ uuid, type: 'assistant', content: [{ type: 'text', text }], stopReason: 'end_turn' })] });
    await push('stream_block_stop');
  }
  async function streamTool(row, startF) {
    await until(startF);
    const tu = row.content[0];
    await push('stream_block_start', { kind: 'tool_use', name: tu.name });
    const json = JSON.stringify(tu.input);
    for (let i = 0; i < json.length; i += 24) { await push('stream_tool_input', { chunk: json.slice(i, i + 24) }); if (i % 72 === 48) await frame(); }
    await push('messages', { messages: [stamp(row)] });
    await push('stream_block_stop');
  }

  // 0–3 s: Home.
  await until(76);
  mark('tapSession');
  await tap(page.locator('.active-card').filter({ hasText: 'storefront' }).first());
  await until(92, 60);
  // 3–9 s: type, send, stream the reply and the commit card.
  await until(104);
  mark('typeStart');
  await tap(page.locator('#msg-input'));
  await until(110);
  const step = lang === 'zh' ? 3 : 1;
  for (const ch of T.typed) { await page.keyboard.insertText(ch); await until(f + step); }
  await until(150);
  mark('send');
  await tap(page.locator('#send-btn'));
  await frame(40);
  turnId = await page.evaluate(() => window.__requests.filter((r) => r.method === 'send_message').pop()?.params.turnId);
  if (!turnId) throw new Error('no send');
  await until(156);
  mark('turnStart');
  await push('stream_turn_start');
  await push('messages', { messages: [{ uuid: turnId.slice(5), nativeId: `live:user:${turnId}`, type: 'user', content: T.typed, timestamp: new Date(now0 + vt).toISOString() }]
    .map((m) => (m.orderKey === undefined ? m : m)) });
  await streamText(T.intro, 166, 2, 'a2f1c3e0-0000-4000-8000-000000000001');
  const [commitUse, commitResult, pushUse] = turn2;
  mark('commitCard');
  await streamTool(commitUse, f + 4);
  await until(240);
  mark('commitDone');
  await push('messages', { messages: [stamp(commitResult)] });
  // 9–12.5 s: push needs approval.
  await streamTool(pushUse, 272);
  await until(f + 3);
  mark('permissionRequest');
  await push('permission_request', { kind: 'tool', requestId: 'r-push', toolName: 'Bash', approvalType: null,
    input: pushUse.content[0].input, sessionScope: { label: lang === 'zh' ? '本会话允许 git push' : 'Allow git push in this session' } });
  await until(314);
  mark('tapYes');
  await tap(page.locator('.permission-option, .permission-options button').first());
  await until(320);
  await push('permission_resolved', { requestId: 'r-push' });
  await until(330);
  const pushResult = { uuid: 'b3e2d4f1-0000-4000-8000-000000000002', type: 'user', content: [{ tool_use_id: pushUse.content[0].id, type: 'tool_result',
    content: 'To github.com:alex/storefront.git\n * [new branch]      fix/checkout -> fix/checkout', is_error: false }] };
  mark('pushDone');
  await push('messages', { messages: [stamp(pushResult)] });
  await streamText(T.done, 338, 2, 'c4f3e5a2-0000-4000-8000-000000000003');
  await until(f + 4);
  mark('streamEnd');
  await push('stream_end', { continued: false });
  // 12.5–15 s: another Session needs input.
  await until(377);
  mark('banner');
  await page.evaluate((a) => window.__push(a), { action: 'notify_check', eventId: 'ev-1', device: 'pc-server', sessionId: PIPE, rootSessionId: PIPE,
    projectName: 'pipeline', sessionTitle: 'Add retries to the S3 uploader', body: `🟡 ${T.needs} · ${T.bucket}` });
  await until(436);
  const close = page.locator('.inapp-close').first();
  if (await close.count()) await tap(close);
  // 15–18 s: terminal output, then the Git graph.
  await until(444);
  mark('terminal');
  await tap(page.locator('[title*="erminal" i]').first());
  await until(483, 25);
  mark('files');
  await page.evaluate(() => window.openFile('docs/payments.md', 'payments.md'));
  if (duo) {
    // The clock is paused between frames: let the read's timers run (a few ms, not recorded).
    const settle = async (ms) => { for (let i = 0; i < 6; i++) { await page.clock.runFor(5); await page.waitForTimeout(ms / 6); } };
    await settle(1500);
    if (process.env.DEBUG_SHOT) await page.screenshot({ path: process.env.DEBUG_SHOT });
    const toggle = (t) => page.locator('#fileOverlay').getByText(t, { exact: true }).first().click({ timeout: 3000 });
    await toggle('Code'); await settle(600);
    await toggle('Preview'); await settle(2500);
    await page.addStyleTag({ content: '#fileOverlay .mermaid-svg{height:auto!important;contain:none!important}' });
    await page.waitForTimeout(300);
  }
  for (let i = 0; i < 6; i++) await frame(500);
  await until(513, 60);
  // Straight cut to Git: the viewer and terminal close in the same frame.
  mark('git');
  await page.evaluate((docked) => { window.closeFileViewer({ refresh: false }); if (!docked) document.querySelector('.project-terminal-header button')?.click(); window.openGitStatusPage(); }, duo);
  for (let i = 0; i < 4; i++) await frame(400);
  await until(GIT_END, 30);
  // Straight cut back to the chat: the agent beat.
  await page.evaluate((docked) => { window.closeGitStatus(); if (docked) document.querySelector('.project-terminal-header button')?.click(); }, duo || form === 'ipad');
  const settle = async (ms) => { for (let i = 0; i < 6; i++) { await page.clock.runFor(5); await page.waitForTimeout(ms / 6); } };
  await settle(400);
  const base = f;
  await require('../home/agents-scene.cjs')({ page, A, T, SID, frame, until: (n, w) => until(n + base, w), settle, tap, mark: (k) => mark('agent-' + k),
    now: () => now0 + vt, f: () => f - base, speed: SPEED });
  await until(END, 30);
  fs.writeFileSync(path.join(outDir, 'taps.json'), JSON.stringify({ dpr, w, h, taps, marks }));
  await browser.close();
})();
