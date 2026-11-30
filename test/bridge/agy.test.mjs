import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('agy: rows and tool ids keyed by line, results by step order, a failed command errs, a prompt cuts an open call', async () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const { AgyReader, transcript } = await import('../../bridge/agy.mjs');
  const file = transcript('antigravity-cli', 'c');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [{ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\na\n</USER_REQUEST>' },
    { type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }, { name: 'write_file', args: { Path: '/a' } }] },
    { type: 'GENERIC', content: 'Created At: x\nCommand exited with code 2.' }, { step_index: 9, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>b</USER_REQUEST>' },
  ].map((s, i) => `${JSON.stringify({ step_index: i, source: 'MODEL', ...s })}\n`).join(''));
  const reader = new AgyReader(file);
  reader.update();
  assert.deepEqual((await reader.rows(0, 4)).map((r) => [r.uuid, r.content.map((b) => b.text ?? `${b.name ?? 'out'}:${b.id ?? b.tool_use_id}${b.is_error ? '!' : ''}`).join()]),
    [['c:L0', 'a'], ['c:L1', 'Bash:1#0,Write:1#1'], ['c:L2', 'out:1#0!'], ['c:L2#cut0', 'out:1#1!'], ['c:L2#cut1', '[Request interrupted by user for tool use]'], ['c:L3', 'b']]);
});
