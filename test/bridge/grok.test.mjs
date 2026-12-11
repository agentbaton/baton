import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

test('grok: Merkle root → rows (prompt unwrapped, Shell → Bash, results paired), a root that does not continue the last is a new epoch', async () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-'));
  const { GrokReader, hostFile } = await import('../../bridge/grok.mjs');
  fs.mkdirSync(path.dirname(hostFile('s')), { recursive: true });
  const db = new DatabaseSync(hostFile('s')), put = (k, v) => db.prepare('INSERT OR REPLACE INTO cursorDiskKV VALUES (?, ?)').run(`agentKv:blob:${k}`, Buffer.from(v));
  db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE, value BLOB); CREATE TABLE cursorDiskKV (key TEXT UNIQUE, value BLOB)');
  const msgs = [{ role: 'user', content: '<user_info>x</user_info>' }, { role: 'user', content: [{ type: 'text', text: '<user_query>\nhi\n</user_query>' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'ok' }, { type: 'tool-call', toolCallId: 'c1', toolName: 'Shell', args: { command: 'ls' } }] }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', result: 'a' }] }];
  const ids = msgs.map((m, i) => (put(String(i).repeat(64), JSON.stringify(m)), String(i).repeat(64)));
  const root = (list) => { put('f'.repeat(64), Buffer.concat(list.flatMap((id) => [Buffer.from([10, 32]), Buffer.from(id, 'hex')]))); db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?, ?)').run('agentHost:sessionManifest', JSON.stringify({ latestRootBlobIdHex: 'f'.repeat(64) })); };
  root(ids);
  const reader = new GrokReader(hostFile('s')); reader.update();
  assert.deepEqual((await reader.rows(0, 4)).map((r) => [r.uuid.replace(/:.*:/, ':'), r.type, r.content.map((b) => b.text ?? `${b.name ?? 'out'}:${b.id ?? b.tool_use_id}:${b.input?.command ?? b.content}`).join()]), [['s:1', 'user', 'hi'], ['s:2', 'assistant', 'ok,Bash:c1:ls'], ['s:3', 'user', 'out:c1:a']]);
  const epoch = reader.epoch; root([...ids, ids[2]]); reader.update(); assert.equal(reader.epoch, epoch);
  root([ids[0], ids[3]]); reader.update(); const fresh = new GrokReader(hostFile('s')); fresh.update();
  assert.deepEqual([fresh.epoch !== epoch, fresh.epoch === reader.epoch, reader.index.kept], [true, true, 1]);
  // Grok moves Anthropic's cache marker to the newest messages, rewriting older ones under new ids: the same rows.
  root(ids); reader.update();
  const marked = msgs.map((m, i) => { const id = String(i + 4).repeat(64); put(id, JSON.stringify({ ...m, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } })); return id; });
  root([ids[0], marked[1], ids[2], marked[3]]); reader.update();
  assert.deepEqual([reader.epoch, reader.index.kept], [epoch, undefined]);
});

test('grok: a reply stored while it still streams is not streamed again', async () => {
  const { stored, unstreamed } = await import('../../bridge/grok.mjs');
  const turn = { block: null }, out = [];
  const chunk = (text) => { out.push(unstreamed(turn, text)); turn.block = 't'; };
  chunk("I'll "); chunk('launch.'); turn.block = null; stored(turn, "I'll launch.");
  chunk('The ['); stored(turn, 'The [sub] has 3.'); turn.block = null;
  chunk('sub'); chunk('] has 3.'); turn.block = null; chunk('Next');
  assert.deepEqual(out, ["I'll ", 'launch.', 'The [', '', '', 'Next']);
  const late = { block: null }; stored(late, 'Let me check the file first.'); // an older row drained into this turn
  assert.deepEqual(['Let', ' me'].map((t) => unstreamed(late, t)), ['Let', ' me']);
});

test('grok: a subagent approval shows its Task input', async () => {
  const { permissionTool } = await import('../../bridge/grok.mjs');
  const p = { toolCall: { kind: 'other', title: 'Count lines of calc.py', _meta: { 'x.ai/tool': { name: 'spawn_subagent', kind: 'task' } } },
    _meta: { subagentInput: { variant: 'Task', prompt: 'Count the lines of calc.py.', description: 'Count lines of calc.py' } } };
  assert.deepEqual(permissionTool(p), ['Agent', { description: 'Count lines of calc.py', subagent_type: undefined, prompt: 'Count the lines of calc.py.' }]);
});
