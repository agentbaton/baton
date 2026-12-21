import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a projects dir created after start is watched and its sessions indexed', async (t) => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-home-'));
  t.after(() => fs.rmSync(process.env.HOME, { recursive: true, force: true })); // also ends the watches
  const [{ CLAUDE_PROJECTS }, { sessionIndex }, { startWatcher }] = await Promise.all(['config', 'session-index', 'watcher'].map((m) => import(`../../bridge/${m}.mjs`)));
  await sessionIndex.warm();
  startWatcher({});
  const sid = '0f0f0f0f-1111-4222-8333-444444444444';
  fs.mkdirSync(path.join(CLAUDE_PROJECTS, '-tmp-demo'), { recursive: true });
  fs.writeFileSync(path.join(CLAUDE_PROJECTS, '-tmp-demo', `${sid}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'u1', sessionId: sid, message: { role: 'user', content: 'hi' } })}\n`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual((await sessionIndex.sessions({ project: '-tmp-demo' })).sessions.map((s) => s.sessionId), [sid]);
});
