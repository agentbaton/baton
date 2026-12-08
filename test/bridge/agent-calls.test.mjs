import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentLinks, withLinks } from '../../bridge/agent-links.mjs';
import { finalEnd, replyFrom } from '../../bridge/agent-calls.mjs';
import { LiveExecutionStream } from '../../bridge/live-execution-stream.mjs';

test("a send steered into the child's turn (a grandchild's wake) does not end its run", () => {
  const events = [];
  const turn = new LiveExecutionStream({ sessionId: 'c', turnId: 'x', send: (e) => events.push(e) });
  const prompt = (id) => turn.sendAuthoritative({ uuid: id, nativeId: `live:user:${id}`, type: 'user', content: 'p' });
  turn.registerInput('x');
  prompt('x');
  turn.registerInput('w');
  prompt('w');
  turn.sendEnd({ consumedInputIds: ['w'] });
  assert.deepEqual(events.filter(finalEnd).map((e) => [e.executionId, e.turnId]), [['x', 'w']]);
});

test('a linked child folds into its parent; the reply is the text after the turn prompt', () => {
  const links = new AgentLinks(fs.mkdtempSync(path.join(os.tmpdir(), 'baton-links-')));
  links.add({ child: 'codex:c', childProject: 'p', parent: 'a', parentProject: 'p', turnId: 't' });
  const rows = [{ sessionId: 'a', status: 'completed', agentCount: 0 }, { sessionId: 'codex:c', status: 'running', agentCount: 0 }];
  const rowOf = (_, id) => rows.find((row) => row.sessionId === id);
  assert.deepEqual(withLinks(new AgentLinks(links.dir), 'p', rows, rowOf), [{ sessionId: 'a', status: 'running', agentCount: 1 }]);
  const text = (t) => [{ type: 'text', text: t }];
  assert.equal(replyFrom([{ type: 'user', content: text('old') }, { type: 'assistant', content: text('x') },
    { type: 'user', nativeId: 'live:user:t', content: text('task') }, { type: 'assistant', content: text('working') },
    { type: 'assistant', content: [{ type: 'tool_use', id: 'u', name: 'Bash', input: {} }] },
    { type: 'user', content: [{ type: 'tool_result', tool_use_id: 'u', content: 'ok' }] }, { type: 'assistant', content: text('done') }], 't'), 'done');
});

test("a caller's Done waits while its --no-wait children run", async () => {
  const { configureNotifier, alertFor } = await import('../../bridge/notify.mjs');
  let held = true;
  configureNotifier({ holdsDone: () => held, history: async () => ({ messages: [{ type: 'assistant', stopReason: 'end_turn', content: 'ok' }] }) });
  const old = { sessionId: 'a', project: 'p', status: 'running' };
  assert.equal(await alertFor(old, { ...old, status: 'completed' }), null);
  held = false;
  assert.match((await alertFor(old, { ...old, status: 'completed' })).body, /Done/);
});
