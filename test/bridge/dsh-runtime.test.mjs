import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { catalog, DshHistoryReader, modelName, normalizeTitle } from '../../bridge/dsh-catalog.mjs';
import { mapTool } from '../../bridge/dsh-extract.mjs';

test('DSH logs: concatenated zstd frames become the catalog row and history rows', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-')), 'session.v4.jsonl.zstd');
  const frame = (...events) => zlib.zstdCompressSync(Buffer.from(events.map((e) => `${JSON.stringify(e)}\n`).join('')));
  fs.writeFileSync(file, Buffer.concat([frame({ type: 'session', version: 4, cwd: '/p/app' }, { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix the  failing\ttests now please' }] } }),
  frame({ type: 'assistant/message', data: { message: { id: 'a1', content: [{ type: 'reasoning', text: 'hm' }, { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"npm test"}' }] } } },
    { type: 'tool/result', data: { message: { id: 'r1', toolCallId: 'c1', content: [{ type: 'text', text: 'fail\n[exit code: 1]' }] } } })]));
  const state = catalog.summarize(file);
  assert.equal(catalog.view({ id: 's', state }, { cwdProject: (cwd) => cwd }).preview, 'Fix the failing tests now');
  const reader = new DshHistoryReader(file, 's');
  reader.update();
  const rows = await reader.rows(0, reader.index.count);
  assert.deepEqual(rows.map((r) => [r.uuid, r.content[0].type, r.content[0].name || r.content[0].is_error]), [['u1', 'text', undefined], ['a1', 'thinking', undefined], ['a1:1', 'tool_use', 'Bash'], ['r1', 'tool_result', true]]);
  assert.equal(reader.stableLine(), 0); // the turn is still open
  assert.equal(normalizeTitle('  改名\t\u001b[31m🚀 ' + 'x'.repeat(90)), `改名 🚀 ${'x'.repeat(68)}`); // DSH's 80-byte cut
});

test('DSH model ids read as the names its profiles give them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-'));
  fs.mkdirSync(path.join(home, 'profiles', 'acp'), { recursive: true });
  const arn = 'arn:aws:bedrock:ap-northeast-1:1:application-inference-profile/i7w4';
  fs.writeFileSync(path.join(home, 'profiles', 'acp', 'cordis.patch.yml'), `models:\n  - id: ${arn}\n    name: DeepSeek V3.2\n`);
  assert.equal(modelName(arn, home), 'DeepSeek V3.2');
  assert.equal(modelName('deepseek-v4', home), 'deepseek-v4');
});

test('DSH: a session grant never answers an escalated request, which offers no session grant', async () => {
  const home = process.env.HOME;
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-home-'));
  const { dshInteraction } = await import('../../bridge/dsh-interaction.mjs');
  const asks = [];
  const s = { sid: 'S1', tools: new Map(), controls: new Map(), callbacks: { onControlRequest: (r) => asks.push(r.request) } };
  dshInteraction.sessions.set('S1', s);
  const ask = (toolCallId, rawInput) => dshInteraction.approval(s, 'session/request_permission', { toolCall: { toolCallId, title: 'edit', rawInput } });
  const first = ask('a', { file_path: 'x.js', old_string: 'a', new_string: 'b' });
  dshInteraction.replyControl('S1', 'dsh:a', { decision: 'allow', scope: 'session' });
  await first;
  ask('b', { file_path: '/home/u/.bashrc', old_string: 'a', new_string: 'b', sandbox_permissions: 'require_escalated' });
  s.tools.set('c', mapTool('apply_patch', { input: '*** Begin Patch', sandbox_permissions: 'danger-full-access' }));
  ask('c');
  assert.equal(asks.length, 3);
  assert.equal(asks[1].permission_suggestions, undefined);
  dshInteraction.sessions.delete('S1');
  process.env.HOME = home;
});
