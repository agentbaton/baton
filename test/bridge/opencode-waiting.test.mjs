import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

test('OpenCode: a busy session the service holds a request for waits, though no Baton turn saw it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-')), data = path.join(dir, 'opencode');
  Object.assign(process.env, { XDG_DATA_HOME: dir, XDG_STATE_HOME: dir });
  fs.mkdirSync(data);
  new DatabaseSync(path.join(data, 'opencode.db')).exec(`CREATE TABLE session_v2 (id TEXT, directory TEXT, parent_id TEXT, time_busy INT, time_idle INT);
    INSERT INTO session_v2 VALUES ('ses_root', '/p', NULL, 1, 2), ('ses_child', '/p', 'ses_root', 3, NULL)`);
  const server = http.createServer((req, res) => res.end(JSON.stringify({ data: req.url === '/api/session/active' ? { ses_child: { type: 'running' } }
    : req.url === '/api/session/ses_child/permission' ? [{ id: 'per_1', sessionID: 'ses_child', action: 'shell', resources: ['wc -l calc.py'] }] : [] })));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(data, 'service.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, password: 'x' }));
  const { interaction, observeWaiting, refreshActive } = await import('../../bridge/opencode-service.mjs');
  await refreshActive();
  assert.deepEqual([interaction.pending('ses_child'), await observeWaiting(), interaction.pending('ses_child')], [false, true, true]);
  server.close();
});

test('OpenCode: new sessions ask only for actions the user config does not set', async () => {
  const { askRules } = await import('../../bridge/opencode-service.mjs');
  const doc = (...actions) => ({ type: 'document', info: { permissions: actions.map((action) => ({ action, resource: '*', effect: 'allow' })) } });
  assert.deepEqual(askRules([doc('edit', 'shell'), { type: 'directory' }]), []);
  assert.deepEqual(askRules([doc('*')]), []);
  assert.deepEqual(askRules([doc('edit')]).map((r) => r.action), ['shell']);
  assert.deepEqual(askRules([]).map((r) => r.action), ['shell', 'edit']);
  assert.deepEqual(askRules(null).map((r) => r.action), ['shell', 'edit']);
});
