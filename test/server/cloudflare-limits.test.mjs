import assert from 'node:assert/strict';
import { test } from 'node:test';
import { network } from '../../server/core/accounts.mjs';
import { createItems } from '../../server/cloudflare/store.mjs';
import { bridgesFull, leastActive, limits } from '../../server/cloudflare/ports.mjs';

test('the 21st App closes the least recently active; a 6th Bridge is refused, a same-device one is not', () => {
  const max = limits({});
  const apps = Array.from({ length: 20 }, (_, i) => [`ws${i}`, { connectedAt: i, ...(i === 0 && { activeAt: 99 }) }]);
  assert.deepEqual(leastActive(apps, max.apps - 1).map(([ws]) => ws), ['ws1']);
  const bridges = Array.from({ length: 5 }, (_, i) => [`b${i}`, { device: `pc${i}` }]);
  assert.equal(bridgesFull(bridges, 'pc5', max.bridges), true);
  assert.equal(bridgesFull(bridges, 'pc0', max.bridges), false);
});

test('IPv6 callers share their /64; an account object stores nothing until its first write', () => {
  assert.deepEqual(['1.2.3.4', '2001:db8:1:2:3:4:5:6', '2001:db8::9'].map(network), ['1.2.3.4', '2001:db8:1:2', '2001:db8:0:0']);
  const run = [];
  const items = createItems({ exec: (text) => { run.push(text.split(' ')[0]); return { toArray: () => [] }; } });
  assert.deepEqual(items.getItem({ Key: { pk: 'a', sk: 'b' } }), { Item: undefined });
  assert.deepEqual(run, ['SELECT']);
});
