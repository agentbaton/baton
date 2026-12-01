import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('agy: rows and tool ids by line, a failed command errs, a prompt cuts open and background calls; projects without conversations delete, a rename keeps the other annotation fields; /model and /effort are listed, a thinking level no model offers is refused', async () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-'));
  const [{ AgyReader, transcript }, { default: adapter, retitle }] = await Promise.all([import('../../bridge/agy.mjs'), import('../../bridge/agy-runtime.mjs')]);
  const file = transcript('antigravity-cli', 'c'), user = (t) => ({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: `<USER_REQUEST>${t}</USER_REQUEST>` });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [user('a'), { type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }, { name: 'run_command', args: {} }, { name: 'write_file', args: { Path: '/a' } }] },
    { type: 'GENERIC', content: 'Command exited with code 2.' }, { type: 'GENERIC', status: 'RUNNING', content: 'bg' }, { ...user('b'), step_index: 9 }].map((s, i) => `${JSON.stringify({ step_index: i, source: 'MODEL', ...s })}\n`).join(''));
  const reader = new AgyReader(file); reader.update();
  assert.deepEqual((await reader.rows(0, 5)).map((r) => [r.uuid, r.content.map((b) => b.text ?? `${b.name ?? 'out'}:${b.id ?? b.tool_use_id}${b.is_error ? '!' : ''}`).join()]), [['c:L0', 'a'], ['c:L1', 'Bash:1#0,Bash:1#1,Write:1#2'],
    ['c:L2', 'out:1#0!'], ['c:L3', 'out:1#1'], ['c:L3#cutb0', 'out:1#1!'], ['c:L3#cutb1', 'out:1#2!'], ['c:L3#cutb2', '[Request interrupted by user for tool use]'], ['c:L4', 'b']]);
  assert.equal(await adapter.deleteProjectHistory('-home-claude-only'), true);
  assert.deepEqual(adapter.interaction.listCommands({ cwd: '/x' }).commands.map((c) => `${c.name}:${c.behavior}`), ['model:picker', 'effort:picker']);
  for (const text of ['/model m', '/model n', '/effort low']) await adapter.interaction.localCommand({ nativeSessionId: 'c', text }).catch((e) => assert.match(e.message, /no thinking level "low"/));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.baton-bridge', 'agy-config.json'))), { 'agy:c': { model: 'n' } });
  assert.equal(retitle('title:"a"  last_user_view_time:{seconds:1}', 'b"\\中'), 'title:"b\\"\\\\中"  last_user_view_time:{seconds:1}');
});
