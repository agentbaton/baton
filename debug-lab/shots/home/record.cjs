// node record.cjs <en|zh> <phone|ipad|duo|duo-outer|mac> <outDir> — App footage for the homepage demo video.
// Same deterministic capture as ../video/record.cjs: page.clock moves one frame per screenshot, CSS animations follow it.
const fs = require('fs');
const path = require('path');
const pw = require('../tools/node_modules/playwright');
const { termMock } = require('../video/term.cjs');

const [lang = 'en', scene = 'phone', outDir = 'frames'] = process.argv.slice(2);
const PORT = process.env.PORT || 5196;
const FPS = 30;
const SID = '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
// Logical screen (pt), scale, safe areas (top, bottom, left, right) and the vertical status column of the Duo.
const FORMS = {
  phone: { vw: 402, vh: 874, dpr: 2, ua: IOS, touch: true, sa: [62, 34, 0, 0] },
  ipad: { vw: 1210, vh: 834, dpr: 1.5, ua: IPAD, touch: true, sa: [24, 20, 0, 0] },
  duo: { vw: 951, vh: 669, dpr: 1.5, ua: IOS, touch: true, sa: [0, 34, 0, 84], vbar: 'right', vbarTop: 124, vbarMid: 49 },
  'duo-outer': { vw: 466, vh: 678, dpr: 1.5, ua: IOS, touch: true, sa: [0, 34, 0, 84], vbar: 'right', vbarTop: 174, vbarMid: 49 },
  mac: { vw: 850, vh: 722, dpr: 2, ua: MAC, touch: false, sa: [0, 0, 0, 0] },
};
const F = FORMS[scene];
const T = {
  en: { commit: 'Yes, commit and push it.', pushed: 'Pushed `fix/checkout`. Shall I open a pull request?', reply: 'Yes, open a PR.', intro: 'Opening a pull request for `fix/checkout`.',
    done: 'Opened PR #42: **Wait for the payment confirmation**.', desk: 'Add a changelog entry too.', deskReply: "Adding it under 1.4.1." },
  zh: { commit: '好的，提交并推送。', pushed: '已推送 `fix/checkout`。要我开个 PR 吗？', reply: '好的，开个 PR。', intro: '我来为 `fix/checkout` 开一个 PR。',
    done: '已开好 PR #42：**Wait for the payment confirmation**。', desk: '再补一条更新日志。', deskReply: '我把它加到 1.4.1 下面。' },
}[lang];
// Same wall-clock times as the phone's live turn (its sends land at 09:41:31 and 09:41:38, Los Angeles): ts for rows pushed
// live, fx for rows in the history fixture (the mock shifts those, see __shotsNow).
const ts = (s) => `2026-11-29T09:41:${String(s).padStart(2, '0')}.000-08:00`;
const fx = (s) => `2026-11-29T09:41:${String(s).padStart(2, '0')}.000Z`;
const user = (uuid, text, s, at = fx) => ({ uuid, type: 'user', content: text, timestamp: at(s) });
const say = (uuid, text, s, at = fx) => ({ uuid, type: 'assistant', content: [{ type: 'text', text }], timestamp: at(s), stopReason: 'end_turn' });
const bash = (uuid, id, command, description, s) => ({ uuid, type: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command, description } }], timestamp: fx(s), stopReason: 'tool_use' });
const result = (uuid, id, text, s) => ({ uuid, type: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: text, is_error: false }], timestamp: fx(s) });
const PR_ID = 'toolu_01pr42create0000000';
const CHANGELOG = path.join(__dirname, '..', 'h-mac', 'storefront', 'CHANGELOG.md');
const CHANGELOG_TEXT = '# Changelog\n\n## 1.4.1\n\n## 1.4.0\n\n- Vite 6.2.\n'; // as make-repo.sh commits it
const later = (pushId) => [
  result('b3e2d4f1-0000-4000-8000-000000000002', pushId, 'To github.com:alex/storefront.git\n * [new branch]      fix/checkout -> fix/checkout', 34),
  say('c4f3e5a2-0000-4000-8000-000000000003', T.pushed, 35),
  user('d5a4f6b3-0000-4000-8000-000000000004', T.reply, 38),
  say('e6b5a7c4-0000-4000-8000-000000000005', T.intro, 39),
  bash('f7c6b8d5-0000-4000-8000-000000000006', PR_ID, 'gh pr create --fill', lang === 'zh' ? '开一个 PR' : 'Open a pull request', 39),
  result('a8d7c9e6-0000-4000-8000-000000000007', PR_ID, 'https://github.com/alex/storefront/pull/42', 40),
  say('b9e8dae7-0000-4000-8000-000000000008', T.done, 41),
];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: F.vw, height: F.vh }, deviceScaleFactor: F.dpr, isMobile: F.touch, hasTouch: F.touch,
    userAgent: F.ua, colorScheme: 'dark', timezoneId: 'America/Los_Angeles', locale: lang === 'zh' ? 'zh-CN' : 'en-US' });
  await ctx.addInitScript(({ l, f }) => {
    localStorage.setItem('_ak', btoa('bt_mock')); localStorage.setItem('_as', location.origin);
    // The mock dates its fixtures from this moment (09:41:40 in the fixtures = 09:41:40 in Los Angeles), not from the page's load time.
    window.__shotsNow = Date.parse('2026-11-29T09:41:40-08:00');
    // The spinner's verbs (typing-status.js pick(), 42 verbs): Cooking, then Brewing, alternating.
    { const R = Math.random; let n = 0; Math.random = function () { return (new Error().stack || '').includes('pick') ? ([10, 1][n++ % 2] + .5) / 42 : R(); }; }
    localStorage.setItem('baton-theme', 'dark'); localStorage.setItem('shotsLang', l);
    localStorage.setItem('baton-side-panel-ratio', '0.52');
    if (f.touch) window.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null), transformCallback: () => 0, metadata: {} };
    const apply = () => { const r = document.documentElement, st = r.style;
      ['sat', 'sab', 'sal', 'sar'].forEach((k, i) => st.setProperty('--' + k, f.sa[i] + 'px'));
      if (f.vbar) { st.setProperty('--vbar-top', f.vbarTop + 'px'); st.setProperty('--vbar-mid', f.vbarMid + 'px'); r.dataset.vbar = f.vbar; } };
    if (document.documentElement) apply(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); apply(); } }).observe(document, { childList: true });
    document.addEventListener('DOMContentLoaded', () => { const el = document.createElement('style');
      el.textContent = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'
        + '.runtime-mark-mono .runtime-icon{visibility:visible!important;filter:brightness(0) invert(.92)}.runtime-mark-mono::before{display:none!important}'
        + 'html[data-vbar="right"] .inapp-stack{padding-right:calc(var(--sar) + 12px)!important}';
      document.head.append(el); });
  }, { l: lang, f: F });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/\/api\//, (r) => r.fulfill({ json: {} }));
  // The computer's turn ended with a question; the phone sends the answer (turn 2) after taking the Session over.
  // The other devices show the whole conversation, with turn 2 as the phone sent it.
  let pushUse, turn2;
  await page.route(/\/_shots\/data-\w+\.json/, async (route) => {
    const data = await (await route.fetch()).json();
    const d = data.devices['pc-mac'];
    const hist = d.history[SID];
    pushUse = hist.messages[hist.messages.length - 1];
    const cut = hist.messages.findIndex((m, i) => i > 0 && m.type === 'user' && typeof m.content === 'string');
    hist.messages[cut] = { ...hist.messages[cut], content: T.commit, timestamp: fx(31) };
    turn2 = hist.messages.slice(cut + 1);
    if (scene === 'phone') hist.messages = hist.messages.slice(0, cut);
    else hist.messages.push(...later(pushUse.content[0].id));
    hist.status = 'completed';
    d.statusOf[SID] = 'completed';
    route.fulfill({ json: data });
  });
  await page.clock.install({ time: new Date('2026-11-29T09:41:00-08:00') });
  const S = `http://localhost:${PORT}/index.html#/pc-mac/-Users-alex-code-storefront/${SID}`;
  if (scene === 'duo') { // Git with the graph expanded once, so it opens expanded
    await page.goto(S); await page.waitForTimeout(2500);
    await page.evaluate(() => window.openGitStatusPage()); await page.waitForTimeout(2500);
    await page.getByText('Graph', { exact: true }).first().click(); await page.waitForTimeout(2000);
  } else await page.goto(S);
  await page.waitForTimeout(3000);
  if (scene === 'mac') { await page.evaluate(() => window.openGitStatusPage()); await page.waitForTimeout(3000); }
  if (scene === 'mac') { const g = page.getByText('Graph', { exact: true }).first(); if (await g.count()) { await g.click(); await page.waitForTimeout(2000); } }
  // Every device's frame 0 is the same wall-clock moment, so the phone's live rows and the others' history agree.
  const now0 = new Date(ts(30)).getTime();
  await page.clock.pauseAt(now0);
  await page.waitForTimeout(300);
  // The terminal's Claude Code still holds the Session: the first send gets the Bridge's claude_active_writer answer
  // (bridge/ws.mjs writerConflict, the writer as session.mjs claudeSessionWriter reports an idle CLI); the takeover send goes through.
  await page.evaluate(() => { window.__rpc = { send_message: (p) => (p.takeover || window.__taken
    ? (window.__taken = true, { ok: true, turnId: p.turnId, sessionId: p.sessionId })
    // the Bridge's answer arrives once the keyboard has gone down
    : new Promise((r) => setTimeout(() => r({ ok: false, turnId: p.turnId, sessionId: p.sessionId, errorCode: 'claude_active_writer', error: 'The Claude Code session is open elsewhere',
      writer: { pid: 48213, status: 'idle', label: 'A Claude Code terminal', canTerminate: true } }), 320))) }; });
  await termMock(page);

  let f = 0, vt = 0;
  const taps = [], marks = {};
  const mark = (k) => { marks[k] = f; };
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
    vhs.push(vh); keys.push(key); key = '';
    if (scene === 'phone') rowB.push(await page.evaluate(() => document.querySelector('#input-bar .input-row')?.getBoundingClientRect().bottom || 0));
    f++;
  }
  // iPhone: the on-screen keyboard. On iOS, WebKit pans the page up with the keyboard so the focused composer stays
  // just above it (ws.js _webKitPans); Chromium has no keyboard, so the page keeps its full size and the film pans the
  // frame and draws the keyboard. vh = where the keyboard's top edge is, per frame.
  const KB = 336;
  let vh = F.vh, key = '';
  const vhs = [], keys = [], rowB = [];
  async function keyboard(open) {
    for (let i = 1; i <= 8; i++) { const k = 1 - Math.pow(1 - i / 8, 3); vh = Math.round(open ? F.vh - KB * k : F.vh - KB + KB * k); await frame(20); }
  }
  const until = async (n, realWait) => { while (f < n) await frame(realWait); };
  // Timers of a request that arrives between two frames (a few ms of clock, not recorded).
  const settle = async (ms) => { for (let i = 0; i < 6; i++) { await page.clock.runFor(5); await page.waitForTimeout(ms / 6); } };
  async function tap(locator) {
    const b = await locator.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    taps.push({ frame: f, x, y });
    if (F.touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
  }
  let seq = 0, turnId = '';
  const push = (action, payload = {}) => page.evaluate((e) => window.__push(e),
    { ...payload, action, sessionId: SID, turnId, seq, executionId: turnId, executionSeq: seq++, consumedInputIds: seq > 2 ? [turnId] : [] });
  const rows = (messages) => page.evaluate((e) => window.__push(e), { action: 'messages', sessionId: SID, messages });
  const stamp = (m) => ({ ...m, timestamp: new Date(now0 + vt).toISOString() });
  const chunks = (s) => (/[一-鿿]/.test(s) ? s.match(/[`a-z/#0-9.*]+`?|.{1,2}/gi) : s.match(/\S+\s*/g));
  async function streamText(text, every, uuid) {
    await push('stream_block_start', { kind: 'text', name: '' });
    for (const c of chunks(text)) { await push('stream_delta', { chunk: c }); await until(f + every); }
    await push('messages', { messages: [stamp({ uuid, type: 'assistant', content: [{ type: 'text', text }], stopReason: 'end_turn' })] });
    await push('stream_block_stop');
  }
  async function streamTool(row) {
    const tu = row.content[0];
    await push('stream_block_start', { kind: 'tool_use', name: tu.name });
    const json = JSON.stringify(tu.input);
    for (let i = 0; i < json.length; i += 24) await push('stream_tool_input', { chunk: json.slice(i, i + 24) }); // whole before the next frame: no half-parsed JSON on screen
    await push('messages', { messages: [stamp(row)] });
    await push('stream_block_stop');
  }

  if (scene === 'phone') {
    const L = later(pushUse.content[0].id);
    const [commitUse, commitResult] = turn2;
    const typeIn = async (text) => { for (const ch of text) { key = ch; await page.keyboard.insertText(ch); await until(f + (/[一-鿿]/.test(ch) ? 2 : 1)); } };
    await until(12, 25);
    mark('compose'); await tap(page.locator('#msg-input'));
    await keyboard(true);
    await until(22); await typeIn(T.commit);
    await until(Math.max(f + 2, 48));
    mark('send'); await tap(page.locator('#send-btn'));
    await page.evaluate(() => { document.activeElement?.blur(); document.getElementById('input-bar')?.classList.remove('kb-up'); });
    await keyboard(false);
    await until(111, 25);
    mark('takeover'); await tap(page.locator('#codexTakeoverConfirm'));
    await frame(60);
    turnId = await page.evaluate(() => window.__requests.filter((r) => r.method === 'send_message').pop()?.params.turnId);
    await until(116);
    await push('stream_turn_start');
    await push('messages', { messages: [{ uuid: turnId.slice(5), nativeId: `live:user:${turnId}`, type: 'user', content: T.commit, timestamp: new Date(now0 + vt).toISOString() }] });
    await until(119); await streamTool(commitUse);
    await until(131); await push('messages', { messages: [stamp(commitResult)] });
    await until(135); await streamTool(pushUse);
    await until(142);
    await push('permission_request', { kind: 'tool', requestId: 'r-push', toolName: 'Bash', approvalType: null, input: pushUse.content[0].input });
    await until(180, 20);
    mark('yes'); await tap(page.locator('.permission-option, .permission-options button').first());
    await settle(120); // the App's own reply round trip first, then the Bridge's answer (still running)
    await push('permission_resolved', { requestId: 'r-push', activity: 'running' });
    await until(188); await push('messages', { messages: [stamp(L[0])] });
    await until(193); await streamText(T.pushed, 2, L[1].uuid);
    await until(Math.max(f + 2, 222)); await push('stream_end', { continued: false });
    await until(234);
    mark('compose2'); await tap(page.locator('#msg-input'));
    await keyboard(true);
    await until(244); await typeIn(T.reply);
    await until(Math.max(f + 2, 262));
    mark('send2'); await tap(page.locator('#send-btn'));
    await page.evaluate(() => { document.activeElement?.blur(); document.getElementById('input-bar')?.classList.remove('kb-up'); });
    await keyboard(false);
    turnId = await page.evaluate(() => window.__requests.filter((r) => r.method === 'send_message').pop()?.params.turnId);
    seq = 0;
    await until(261);
    await push('stream_turn_start');
    await push('messages', { messages: [{ uuid: turnId.slice(5), nativeId: `live:user:${turnId}`, type: 'user', content: T.reply, timestamp: new Date(now0 + vt).toISOString() }] });
    await until(264); await streamText(T.intro, 2, L[3].uuid);
    await until(f + 4); await streamTool(L[4]);
    await until(309); await push('messages', { messages: [stamp(L[5])] });
    await until(318); await streamText(T.done, 2, L[6].uuid);
    await until(f + 4); await push('stream_end', { continued: false });
    await until(378);
  } else if (scene === 'ipad') {
    await until(15);
    mark('terminal'); await tap(page.locator('[title*="erminal" i]').first());
    await until(80, 25);
    mark('files'); await tap(page.locator('[title*="Files" i], [title*="File"]').first());
    await frame(300); await until(100, 60);
    await tap(page.getByText('docs', { exact: true }).first());
    await frame(300); await until(115, 60);
    await tap(page.getByText('payments.md', { exact: true }).first());
    await settle(1500);
    const toggle = (t) => page.locator('#fileOverlay').getByText(t, { exact: true }).first().click({ timeout: 3000 }).catch(() => {});
    await toggle('Code'); await settle(600); await toggle('Preview'); await settle(2500);
    await page.addStyleTag({ content: '#fileOverlay .mermaid-svg{height:auto!important;contain:none!important}' });
    await settle(300);
    await page.evaluate(() => { const els = [...document.querySelectorAll('#fileOverlay *')].filter((e) => e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY));
      const el = els.sort((a, b) => b.clientHeight - a.clientHeight)[0]; if (el) el.scrollTop = 60; });
    await settle(300);
    await until(186, 25);
  } else if (scene === 'duo') {
    await until(25, 25);
    mark('commit'); await tap(page.locator('.git-commit').first());
    await frame(400); await frame(300);
    await until(84, 25);
  } else if (scene === 'duo-outer') {
    await frame(100);
  } else if (scene === 'mac') {
    await until(114, 25); await rows([user('c1a2b3d4-0000-4000-8000-000000000009', T.desk, 50, ts)]);
    await until(126); await rows([{ ...say('c1a2b3d4-0000-4000-8000-00000000000a', T.deskReply, 52, ts), stopReason: null }]);
    await until(138);
    // the agent's edit lands in the working tree, and the Git page shows it
    fs.writeFileSync(CHANGELOG, CHANGELOG_TEXT.replace('## 1.4.1\n', '## 1.4.1\n\n- Checkout waits for the payment confirmation.\n'));
    await page.evaluate(() => { window.refreshGitStatus?.(); }); await settle(600); await settle(600);
    await rows([({ uuid: 'c1a2b3d4-0000-4000-8000-00000000000b', type: 'assistant', content: [{ type: 'tool_use', id: 'toolu_01changelog0000000000',
      name: 'Edit', input: { file_path: '/Users/alex/code/storefront/CHANGELOG.md', old_string: '## 1.4.1\n', new_string: '## 1.4.1\n\n- Checkout waits for the payment confirmation.\n' } }], stopReason: 'tool_use', timestamp: ts(54) })]);
    await until(142, 25);
    // a line the chat's top edge cuts: scroll the rest by the cut part, so that line is hidden whole
    await page.evaluate(() => { const c = document.getElementById('content'), top = c.getBoundingClientRect().top; let cut = 0;
      const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) { const rg = document.createRange(); rg.selectNodeContents(n);
        for (const q of rg.getClientRects()) if (q.top < top && q.bottom > top + 1) cut = Math.max(cut, q.bottom - top); }
      if (cut) { const last = c.lastElementChild; if (last) last.style.marginBottom = (parseFloat(getComputedStyle(last).marginBottom) + cut + 2) + 'px'; c.scrollTop = c.scrollHeight; } });
    await until(180, 25);
  }
  if (scene === 'mac') fs.writeFileSync(CHANGELOG, CHANGELOG_TEXT);
  fs.writeFileSync(path.join(outDir, 'taps.json'), JSON.stringify({ form: F, taps, marks, frames: f, vh: vhs, keys, kb: KB, rowB }));
  await browser.close();
})();
