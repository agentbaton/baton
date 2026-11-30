import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stepRow } from '../../bridge/agy.mjs';

test('agy: transcript steps become rows; a tool result pairs with its call by step order, not line order; ids are keyed by line', () => {
  const calls = new Map();
  const step = (step_index, type, extra) => stepRow({ step_index, type, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', ...extra }, 'c', calls, step_index + 10);
  assert.deepEqual(step(0, 'USER_INPUT', { content: '<USER_REQUEST>\nHi\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nx\n</ADDITIONAL_METADATA>' }).content, [{ type: 'text', text: 'Hi' }]);
  const plan = step(4, 'PLANNER_RESPONSE', { content: 'ok', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }, { name: 'write_file', args: { Path: '/a', Content: 'b' } }] });
  assert.deepEqual(plan.content.slice(1).map((b) => [b.id, b.name, b.input.command ?? b.input.file_path]), [['14#0', 'Bash', 'ls'], ['14#1', 'Write', '/a']]);
  assert.deepEqual(step(6, 'GENERIC', { status: 'INVALID', content: 'Created At: x\nCompleted At: y\nError invalid tool call' }).content,
    [{ type: 'tool_result', tool_use_id: '14#1', content: 'Error invalid tool call', is_error: true }]);
  assert.deepEqual(step(5, 'GENERIC', { status: 'DONE', content: 'Command exited with code 2.' }).content.map((b) => [b.tool_use_id, b.is_error]), [['14#0', true]]);
  assert.equal(step(7, 'GENERIC', { status: 'DONE', content: 'late' }), null);
  assert.equal(step(8, 'SYSTEM_MESSAGE', { content: 'notice' }), null);
  assert.equal(step(9, 'ERROR_MESSAGE', { error: 'Error 503' }).type, 'system_event');
});

test('agy: a tool call the next prompt left without a result gets an error result and an interrupted row', async () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const { AgyReader, transcript } = await import('../../bridge/agy.mjs?home');
  const file = transcript('antigravity-cli', 'c');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","content":"a"}\n{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","tool_calls":[{"name":"run_command"}]}\n{"step_index":3,"source":"USER_EXPLICIT","type":"USER_INPUT","content":"b"}\n');
  const reader = new AgyReader(file);
  reader.update();
  assert.deepEqual((await reader.rows(0, 3)).map((r) => r.content[0].tool_use_id ?? r.content[0].text), ['a', undefined, '1#0', '[Request interrupted by user for tool use]', 'b']);
});
