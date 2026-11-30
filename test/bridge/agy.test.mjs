import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('agy: rows and tool ids keyed by line, results by step order, a failed command errs, a prompt cuts open and background calls', async () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const { AgyReader, transcript } = await import('../../bridge/agy.mjs');
  const file = transcript('antigravity-cli', 'c');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [{ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\na\n</USER_REQUEST>' },
    { type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }, { name: 'run_command', args: {} }, { name: 'write_file', args: { Path: '/a' } }] },
    { type: 'GENERIC', content: 'Created At: x\nCommand exited with code 2.' }, { type: 'GENERIC', status: 'RUNNING', content: 'background task' }, { step_index: 9, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>b</USER_REQUEST>' },
  ].map((s, i) => `${JSON.stringify({ step_index: i, source: 'MODEL', ...s })}\n`).join(''));
  const reader = new AgyReader(file); reader.update();
  assert.deepEqual((await reader.rows(0, 5)).map((r) => [r.uuid, r.content.map((b) => b.text ?? `${b.name ?? 'out'}:${b.id ?? b.tool_use_id}${b.is_error ? '!' : ''}`).join()]),
    [['c:L0', 'a'], ['c:L1', 'Bash:1#0,Bash:1#1,Write:1#2'], ['c:L2', 'out:1#0!'], ['c:L3', 'out:1#1'], ['c:L3#cutb0', 'out:1#1!'], ['c:L3#cutb1', 'out:1#2!'],
      ['c:L3#cutb2', '[Request interrupted by user for tool use]'], ['c:L4', 'b']]);
});

test('agy: a project without Antigravity conversations deletes; a conversation is not deleted', async () => {
  const { default: adapter } = await import('../../bridge/agy-runtime.mjs');
  assert.equal(adapter.features.deleteHistory, true);
  assert.equal(await adapter.deleteProjectHistory('-home-claude-only'), true);
  assert.throws(() => adapter.deleteSessionHistory('c'), /not deleted from Baton/);
});
