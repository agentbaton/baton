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
  assert.equal(step(5, 'GENERIC', { status: 'DONE', content: 'OK' }).content[0].tool_use_id, '14#0');
  assert.equal(step(7, 'GENERIC', { status: 'DONE', content: 'late' }), null);
  assert.equal(step(8, 'SYSTEM_MESSAGE', { content: 'notice' }), null);
  assert.equal(step(9, 'ERROR_MESSAGE', { error: 'Error 503' }).type, 'system_event');
});
