import test from 'node:test';
import assert from 'node:assert/strict';
import { createFiles } from '../../server/cloudflare/r2.mjs';

const env = { FILES: {}, R2_BUCKET: 'files', CF_ACCOUNT_ID: 'c', R2_API_TOKEN: 't', R2_PARENT_KEY_ID: 'p' };
const map = () => { const m = new Map(); return { get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v) }; };
const bucket = async (vars, colo, storage = map()) => (await createFiles({ ...env, ...vars }, storage, async () => colo).info('a'.repeat(16))).bucket;

test('an account keeps the bucket of its first region; an unknown place and a single bucket use the default', async () => {
  const regions = { R2_REGIONS: 'apac,enam,weur' };
  for (const [colo, name] of [['IAD', 'enam'], ['SEA', 'enam'], ['FRA', 'weur'], ['NRT', 'apac'], ['', 'apac'], ['ZZZ', 'apac']]) assert.equal(await bucket(regions, colo), `files-${name}`);
  const storage = map();
  await bucket(regions, '', storage); // not kept
  await bucket(regions, 'IAD', storage);
  assert.equal(await bucket(regions, 'NRT', storage), 'files-enam');
  assert.equal(await bucket({ R2_REGIONS: 'apac,weur' }, 'NRT', storage), 'files-apac');
  assert.equal(await bucket({}, 'IAD'), 'files');
});
