import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentLinks, withLinks } from '../../bridge/agent-links.mjs';
import { replyFrom } from '../../bridge/agent-calls.mjs';

test('a linked child folds into its parent; the reply is the text after the turn prompt', () => {
  const links = new AgentLinks(fs.mkdtempSync(path.join(os.tmpdir(), 'baton-links-')));
  links.add({ child: 'codex:c', childProject: 'p', parent: 'a', parentProject: 'p', turnId: 't' });
  const rows = [{ sessionId: 'a', status: 'completed', agentCount: 0 }, { sessionId: 'codex:c', status: 'running', agentCount: 0 }];
  const rowOf = (_, id) => rows.find((row) => row.sessionId === id);
  assert.deepEqual(withLinks(new AgentLinks(links.dir), 'p', rows, rowOf), [{ sessionId: 'a', status: 'running', agentCount: 1 }]);
  const text = (t) => [{ type: 'text', text: t }];
  assert.equal(replyFrom([{ type: 'user', content: text('old') }, { type: 'assistant', content: text('x') },
    { type: 'user', nativeId: 'live:user:t', content: text('task') }, { type: 'assistant', content: text('done') }], 't'), 'done');
});
