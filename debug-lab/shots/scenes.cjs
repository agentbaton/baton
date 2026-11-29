const S = '#/pc-mac/-Users-alex-code-storefront/6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
module.exports = {
  home: {},
  approve: { route: S, run: async (page) => {
    await page.evaluate(() => window.__push({ action: 'permission_request', sessionId: '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11', requestId: 'r1',
      kind: 'tool', toolName: 'Bash', input: { command: 'git push origin fix/checkout', description: 'Push the branch' },
      sessionScope: { label: 'Allow git push in this session' } }));
  } },
  live: { route: S, run: async (page, form) => {
    // WebKit sometimes re-renders the history after the first click; retry until the diff is drawn.
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => { const c = [...document.querySelectorAll('.tool-header, .tool-name, summary')].find((n) => /Edit/.test(n.textContent) && n.getClientRects().length); c?.click(); });
      await page.waitForTimeout(1200);
      if (await page.evaluate(() => [...document.querySelectorAll('.diff-container')].some((d) => d.getClientRects().length && d.offsetHeight > 40))) break;
    }
    if (form === 'desktop') return page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
    await page.evaluate(() => { const n = [...document.querySelectorAll('#content p')].find((x) => /^(I'll start|我先读)/.test(x.textContent.trim()));
      const c = document.getElementById('content'); c.scrollTop += n.getBoundingClientRect().top - c.getBoundingClientRect().top - 16; });
  } },
};
// A terminal: the Bridge's open sequence (sessions → ready → snapshot → synced) with a prepared screen.
const TERM = [
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m git status -sb',
  '\x1b[1;32m##\x1b[0m \x1b[32mfix/checkout\x1b[0m',
  '\x1b[32mM\x1b[0m  src/checkout.ts',
  ' \x1b[31mM\x1b[0m README.md',
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m git log --oneline -4',
  '\x1b[33m0af4a40\x1b[0m \x1b[1;36m(HEAD -> fix/checkout)\x1b[0m Add checkout test',
  '\x1b[33mc4205fc\x1b[0m \x1b[1;31m(origin/main)\x1b[0m Bump vite to 6.2',
  '\x1b[33m828dc40\x1b[0m Merge feat/coupons',
  '\x1b[33m5b12757\x1b[0m Cart totals',
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m npm test',
  '',
  '\x1b[1m> storefront@1.4.0 test\x1b[0m',
  '\x1b[1m> vitest run\x1b[0m',
  '',
  ' \x1b[32m✓\x1b[0m src/cart.test.ts \x1b[2m(12 tests)\x1b[0m \x1b[33m41ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/checkout.test.ts \x1b[2m(9 tests)\x1b[0m \x1b[33m88ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/coupons.test.ts \x1b[2m(6 tests)\x1b[0m \x1b[33m12ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/pricing.test.ts \x1b[2m(14 tests)\x1b[0m \x1b[33m23ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/search.test.ts \x1b[2m(8 tests)\x1b[0m \x1b[33m31ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/shipping.test.ts \x1b[2m(7 tests)\x1b[0m \x1b[33m17ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/tax.test.ts \x1b[2m(4 tests)\x1b[0m \x1b[33m6ms\x1b[0m',
  '',
  ' \x1b[2mTest Files\x1b[0m  \x1b[1;32m7 passed\x1b[0m (7)',
  '      \x1b[2mTests\x1b[0m  \x1b[1;32m60 passed\x1b[0m (60)',
  '   \x1b[2mDuration\x1b[0m  1.94s',
  '',
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m npm run dev',
  '',
  '  \x1b[1;32mVITE\x1b[0m \x1b[32mv6.2.0\x1b[0m  ready in \x1b[1m312\x1b[0m ms',
  '',
  '  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:\x1b[1m3000\x1b[0m\x1b[36m/\x1b[0m',
  '  \x1b[2m➜  press h + enter to show help\x1b[0m',
  '\x1b[2m9:41:12 AM\x1b[0m \x1b[1;36m[vite]\x1b[0m \x1b[32mhmr update\x1b[0m \x1b[2m/src/checkout.ts\x1b[0m',
  '\x1b[2m9:41:26 AM\x1b[0m \x1b[1;36m[vite]\x1b[0m \x1b[32mhmr update\x1b[0m \x1b[2m/src/cart.ts\x1b[0m',
].join('\r\n');
async function terminalMock(page, text = TERM) {
  await page.evaluate((screen) => {
    let seq = 0;
    window.__onStream = (ch, id, m) => {
      if (ch !== 'terminal' || m.type !== 'open') return;
      const say = (x) => setTimeout(() => window.__stream(id, { ...x, eventSeq: ++seq }), 20 * seq);
      const sid = 'term-1';
      const bytes = new TextEncoder().encode(screen);
      const data = btoa(String.fromCharCode(...bytes));
      say({ type: 'sessions', limit: 5, sessions: [{ id: sid, name: 'Terminal 1', exited: false }] });
      say({ type: 'ready', view: 1, epoch: 1, sessionId: sid, name: 'Terminal 1', cwd: '/Users/alex/code/storefront', cols: m.cols || 46, rows: m.rows || 40,
        peers: 1, exited: false, snapshotId: 'snap', snapshotBytes: bytes.length, snapshotChunks: 1, historyTruncated: false });
      say({ type: 'snapshot', snapshotId: 'snap', index: 0, data });
      say({ type: 'synced', snapshotId: 'snap' });
    };
  }, text);
}
module.exports.terminal = { route: S, run: async (page) => {
  await terminalMock(page);
  await page.click('[title*="erminal" i]');
  await page.waitForTimeout(2500);
} };
module.exports.terminalMock = terminalMock;
module.exports.git = { route: S, run: async (page) => {
  await page.click('[title="Git" i], [title*="Git"]');
  await page.waitForTimeout(2500);
  await page.fill('input[placeholder^="Message (commit"], textarea[placeholder^="Message (commit"]', 'Wait for payment confirmation');
  await page.getByText('Graph', { exact: true }).first().click();
  await page.waitForTimeout(2000);
} };
module.exports.files = { route: S, run: async (page) => {
  await page.click('[title*="Files" i], [title*="File"]');
  await page.waitForTimeout(1500);
  await page.getByText('docs', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.getByText('payments.md', { exact: true }).first().click();
  await page.waitForTimeout(4000);
} };
// Desktop: the approval prompt with the project's Files docked beside the chat.
module.exports.approveFiles = { route: S, run: async (page) => {
  await page.click('[title*="Files" i], [title*="File"]');
  await page.waitForTimeout(1500);
  await page.getByText('src', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(1000);
  await module.exports.approve.run(page);
} };
