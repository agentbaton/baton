// iPad: open the tool cards whose header matches, so the wide layout is not half empty.
async function expand(page, res) {
  for (const re of res) {
    await page.evaluate((src) => { const h = [...document.querySelectorAll('.tool-header, .thinking-toggle')].find((n) => new RegExp(src).test(n.textContent.replace(/\s+/g, ' '))); h?.click(); }, re);
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
}
const S = '#/pc-mac/-Users-alex-code-storefront/6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
module.exports = {
  home: {},
  approve: { route: S, run: async (page, form) => {
    if (form === 'ipad') await expand(page, ['Read', 'Run the checkout test 5', 'Edit']);
    await page.evaluate(() => window.__push({ action: 'permission_request', sessionId: '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11', requestId: 'r1',
      kind: 'tool', toolName: 'Bash', input: { command: 'git push origin fix/checkout', description: 'Push the branch' },
      sessionScope: { label: 'Allow git push in this session' } }));
  } },
  live: { route: S, run: async (page, form) => {
    if (form === 'ipad') { await expand(page, ['Read', 'Run the checkout test 5', 'Edit', 'Run the checkout test 20', 'Commit the fix']);
      await page.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; }); return; }
    await page.evaluate(() => { const c = [...document.querySelectorAll('.tool-header, .tool-name, summary')].find((n) => /Edit/.test(n.textContent)); c?.click(); });
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const n = [...document.querySelectorAll('*')].find((x) => x.children.length === 0 && /^Edit$/.test(x.textContent.trim())); n?.scrollIntoView({ block: 'start' }); document.getElementById('content').scrollTop -= 120; });
  } },
};
// A terminal: the Bridge's open sequence (sessions → ready → snapshot → synced) with a prepared screen.
const TERM = [
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m git log --oneline -4',
  '\x1b[33m3f2a91c\x1b[0m \x1b[1;36m(HEAD -> fix/checkout)\x1b[0m Wait for payment confirmation',
  '\x1b[33m8c41d07\x1b[0m Add checkout test',
  '\x1b[33m51e9b2a\x1b[0m \x1b[1;31m(origin/main)\x1b[0m Bump vite to 6.2',
  '\x1b[33md07a3f4\x1b[0m Cart totals',
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m npm test',
  '',
  '\x1b[1m> storefront@1.4.0 test\x1b[0m',
  '\x1b[1m> vitest run\x1b[0m',
  '',
  ' \x1b[32m✓\x1b[0m src/cart.test.ts \x1b[2m(12 tests)\x1b[0m \x1b[33m41ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/checkout.test.ts \x1b[2m(9 tests)\x1b[0m \x1b[33m88ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/pricing.test.ts \x1b[2m(14 tests)\x1b[0m \x1b[33m23ms\x1b[0m',
  ' \x1b[32m✓\x1b[0m src/shipping.test.ts \x1b[2m(7 tests)\x1b[0m \x1b[33m17ms\x1b[0m',
  '',
  ' \x1b[2mTest Files\x1b[0m  \x1b[1;32m4 passed\x1b[0m (4)',
  '      \x1b[2mTests\x1b[0m  \x1b[1;32m42 passed\x1b[0m (42)',
  '   \x1b[2mDuration\x1b[0m  1.82s',
  '',
  '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m npm run dev',
  '',
  '  \x1b[1;32mVITE\x1b[0m \x1b[32mv6.2.0\x1b[0m  ready in \x1b[1m312\x1b[0m ms',
  '',
  '  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:\x1b[1m3000\x1b[0m\x1b[36m/\x1b[0m',
  '  \x1b[2m➜  press h + enter to show help\x1b[0m',
].join('\r\n');
// iPad shows ~70 rows: the status and diff that come before the log.
const P = '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m ';
const TERM_IPAD = [
  P + 'git status --short',
  ' \x1b[32mM\x1b[0m src/checkout.ts',
  ' \x1b[31mM\x1b[0m README.md',
  P + 'git diff --staged',
  '\x1b[1mdiff --git a/src/checkout.ts b/src/checkout.ts\x1b[0m',
  '\x1b[1mindex 4b1c2e0..9a7f3d1 100644\x1b[0m',
  '\x1b[1m--- a/src/checkout.ts\x1b[0m',
  '\x1b[1m+++ b/src/checkout.ts\x1b[0m',
  '\x1b[36m@@ -1,5 +1,6 @@\x1b[0m',
  ' export async function checkout(cart, gateway) {',
  '   const order = { total: cart.total, status: "pending" };',
  '\x1b[31m-  const charge = gateway.charge(order.total);\x1b[0m',
  '\x1b[31m-  return { ...order, status: "paid" };\x1b[0m',
  '\x1b[32m+  const charge = await gateway.charge(order.total);\x1b[0m',
  '\x1b[32m+  await charge.confirmed();\x1b[0m',
  '\x1b[32m+  return { ...order, status: charge.status };\x1b[0m',
  ' }',
  P + 'git commit -m "Wait for payment confirmation"',
  '[fix/checkout 3f2a91c] Wait for payment confirmation',
  ' 1 file changed, 3 insertions(+), 2 deletions(-)',
  P + 'npm run build',
  '',
  '\x1b[1m> storefront@1.4.0 build\x1b[0m',
  '\x1b[1m> vite build\x1b[0m',
  '',
  '\x1b[36mvite v6.2.0 \x1b[32mbuilding for production...\x1b[0m',
  '\x1b[32m✓\x1b[0m 128 modules transformed.',
  '\x1b[2mdist/\x1b[0mindex.html                 \x1b[2m  0.46 kB │ gzip:  0.30 kB\x1b[0m',
  '\x1b[2mdist/\x1b[0m\x1b[35massets/index-4f9c1a.css  \x1b[0m\x1b[2m  8.12 kB │ gzip:  2.41 kB\x1b[0m',
  '\x1b[2mdist/\x1b[0m\x1b[36massets/index-b83e27.js   \x1b[0m\x1b[2m142.37 kB │ gzip: 45.88 kB\x1b[0m',
  '\x1b[32m✓ built in 1.94s\x1b[0m',
  '',
].join('\r\n') + '\r\n' + TERM;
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
module.exports.terminal = { route: S, run: async (page, form) => {
  await terminalMock(page, form === 'ipad' ? TERM_IPAD : TERM);
  await page.click('[title*="erminal" i]');
  await page.waitForTimeout(2500);
} };
module.exports.terminalMock = terminalMock;
module.exports.git = { route: S, run: async (page, form) => {
  await page.click('[title="Git" i], [title*="Git"]');
  await page.waitForTimeout(2500);
  await page.getByText('Graph', { exact: true }).first().click();
  await page.waitForTimeout(2000);
  if (form === 'ipad') for (const t of ['Add checkout test']) {
    await page.locator('.git-commit', { hasText: t }).first().click();
    await page.waitForTimeout(1200);
  }
} };
module.exports.files = { route: S, run: async (page) => {
  await page.click('[title*="Files" i], [title*="File"]');
  await page.waitForTimeout(1500);
  await page.getByText('docs', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  await page.getByText('payments.md', { exact: true }).first().click();
  await page.waitForTimeout(4000);
} };
