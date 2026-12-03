// Terminal mock for the video: the open sequence with a short screen, then `npm test` output arriving live.
const P = '\x1b[1;34m~/storefront\x1b[0m \x1b[35mfix/checkout\x1b[0m \x1b[1;32m❯\x1b[0m ';
const SNAP = [P + 'git log --oneline -3',
  '\x1b[33m2b3d7e6\x1b[0m Wait for the payment confirmation before marking an order paid',
  '\x1b[33m4ffa391\x1b[0m Add checkout test',
  '\x1b[33mc4205fc\x1b[0m Bump vite to 6.2',
  P].join('\r\n');
// [delay ms after the previous piece, text]
const LIVE = [[100, 'n'], [40, 'p'], [40, 'm'], [40, ' '], [40, 't'], [40, 'e'], [40, 's'], [40, 't'], [120, '\r\n\r\n'],
  [60, '\x1b[1m> storefront@1.4.0 test\x1b[0m\r\n\x1b[1m> vitest run\x1b[0m\r\n\r\n'],
  [90, ' \x1b[32m✓\x1b[0m src/cart.test.ts \x1b[2m(12 tests)\x1b[0m \x1b[33m41ms\x1b[0m\r\n'],
  [100, ' \x1b[32m✓\x1b[0m src/checkout.test.ts \x1b[2m(9 tests)\x1b[0m \x1b[33m88ms\x1b[0m\r\n'],
  [140, ' \x1b[32m✓\x1b[0m src/pricing.test.ts \x1b[2m(14 tests)\x1b[0m \x1b[33m23ms\x1b[0m\r\n'],
  [80, ' \x1b[32m✓\x1b[0m src/shipping.test.ts \x1b[2m(7 tests)\x1b[0m \x1b[33m17ms\x1b[0m\r\n\r\n'],
  [100, ' \x1b[2mTest Files\x1b[0m  \x1b[1;32m4 passed\x1b[0m (4)\r\n      \x1b[2mTests\x1b[0m  \x1b[1;32m42 passed\x1b[0m (42)\r\n   \x1b[2mDuration\x1b[0m  1.82s\r\n\r\n' + P]];
async function termMock(page) {
  await page.evaluate(({ snap, live }) => {
    const b64 = (s) => { const bytes = new TextEncoder().encode(s); return [btoa(String.fromCharCode(...bytes)), bytes.length]; };
    let seq = 0;
    window.__onStream = (ch, id, m) => {
      if (ch !== 'terminal' || m.type !== 'open') return;
      const send = (x) => window.__stream(id, { ...x, eventSeq: ++seq });
      const sid = 'term-1';
      const [data, n] = b64(snap);
      setTimeout(() => {
        send({ type: 'sessions', limit: 5, sessions: [{ id: sid, name: 'Terminal 1', exited: false }] });
        send({ type: 'ready', view: 1, epoch: 1, sessionId: sid, name: 'Terminal 1', cwd: '/Users/alex/code/storefront', cols: m.cols || 46, rows: m.rows || 40,
          peers: 1, exited: false, snapshotId: 'snap', snapshotBytes: n, snapshotChunks: 1, historyTruncated: false });
        send({ type: 'snapshot', snapshotId: 'snap', index: 0, data });
        send({ type: 'synced', snapshotId: 'snap' });
        let at = 0;
        for (const [d, text] of live) { at += d; setTimeout(() => send({ type: 'output', data: b64(text)[0] }), at); }
      }, 20);
    };
  }, { snap: SNAP, live: LIVE });
}
module.exports = { termMock };
