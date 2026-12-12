import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  clearLiveMessageRegistry,
  registerClaudeInterruptTurn,
} from '../../bridge/live-message-registry.mjs';
import {
  correlateClaudeInterruptMessage,
  createClaudeFileQueue,
  claudeRowPushedLive,
  shouldSkipClaudeSession,
  startWatcher,
} from '../../bridge/watcher.mjs';
import { CLAUDE_PROJECTS } from '../../bridge/config.mjs';
import { synced } from '../../bridge/extract.mjs';
import { recentSessions } from '../../bridge/sync.mjs';

test.afterEach(clearLiveMessageRegistry);

test('parent file updates share one queue while child delivery stays independent', async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  let parentReads = 0;
  let active = 0;
  let maxActive = 0;
  let delivered = 0;
  const enqueue = createClaudeFileQueue({}, async (_config, _file, id, queue) => {
    if (id !== 'parent') {
      delivered++;
      queue('parent.jsonl', 'parent');
      return;
    }
    parentReads++;
    maxActive = Math.max(maxActive, ++active);
    if (parentReads === 1) await blocked;
    active--;
  });
  await Promise.all([enqueue('child-a.jsonl', 'child-a'), enqueue('child-b.jsonl', 'child-b')]);
  assert.equal(delivered, 2);
  assert.equal(parentReads, 1);
  release();
  await enqueue('parent.jsonl', 'parent');
  assert.equal(parentReads, 2);
  assert.equal(maxActive, 1);
});

test('runtime-owned Claude JSONL rows were pushed live', () => {
  assert.equal(claudeRowPushedLive(true, null), true);
  assert.equal(claudeRowPushedLive(false, {
    pushed: true,
    runtimeOwned: true,
  }), true);
});

test('external Claude JSONL rows are pushed by the watcher', () => {
  assert.equal(claudeRowPushedLive(false, null), false);
  assert.equal(claudeRowPushedLive(false, {
    pushed: false,
    runtimeOwned: false,
  }), false);
});

test('empty non-daemon Claude sessions are skipped regardless of running status', () => {
  assert.equal(shouldSkipClaudeSession('', null), true);
  assert.equal(shouldSkipClaudeSession('Real user prompt', null), false);
  assert.equal(shouldSkipClaudeSession('', { agentName: 'worker' }), false);
});

test('watcher preserves the native UUID while linking the Claude interrupt to its live turn', () => {
  registerClaudeInterruptTurn('session-1', 'sent-turn-1', 1_000);
  const message = correlateClaudeInterruptMessage('session-1', {
    uuid: 'claude-jsonl-uuid',
    type: 'user',
    content: [{ type: 'text', text: '[Request interrupted by user]' }],
    timestamp: '2026-09-01T09:18:42.101Z',
  }, 1_001);

  assert.deepEqual(message, {
    uuid: 'claude-jsonl-uuid',
    nativeId: 'live:interrupt:sent-turn-1',
    turnId: 'sent-turn-1',
    type: 'user',
    content: [{ type: 'text', text: '[Request interrupted by user]' }],
    timestamp: '2026-09-01T09:18:42.101Z',
  });
});

test('unrelated rows do not consume a pending Claude interrupt turn', () => {
  registerClaudeInterruptTurn('session-1', 'sent-turn-1', 1_000);
  const assistant = {
    uuid: 'assistant-1',
    type: 'assistant',
    content: [{ type: 'text', text: 'partial' }],
  };

  assert.equal(
    correlateClaudeInterruptMessage('session-1', assistant, 1_001),
    assistant,
  );
  assert.equal(
    correlateClaudeInterruptMessage('session-1', {
      uuid: 'claude-jsonl-uuid',
      type: 'user',
      content: [{
        type: 'text',
        text: '[Request interrupted by user for tool use]',
      }],
    }, 1_002).uuid,
    'claude-jsonl-uuid',
  );
});

test('external Claude interrupts retain their native JSONL identity', () => {
  const message = {
    uuid: 'external-interrupt',
    type: 'user',
    content: [{ type: 'text', text: '[Request interrupted by user]' }],
  };

  assert.equal(
    correlateClaudeInterruptMessage('session-1', message, 1_000),
    message,
  );
});

test('a Claude watch error falls back to polling instead of crashing', (t) => {
  const watcher = Object.assign(new EventEmitter(), { close: t.mock.fn() });
  t.mock.method(fs, 'existsSync', () => true);
  t.mock.method(fs, 'watch', () => watcher);
  const poll = t.mock.method(globalThis, 'setInterval', () => 0);
  assert.equal(startWatcher({}), watcher);
  watcher.emit('error', Object.assign(new Error('ENOENT: scandir'), { code: 'ENOENT' }));
  assert.equal(poll.mock.callCount(), 0);
  watcher.emit('error', Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
  watcher.emit('error', Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
  assert.equal(watcher.close.mock.callCount(), 1);
  assert.equal(poll.mock.callCount(), 1);
});

test('a bad transcript line waits while last and is skipped once lines follow it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sid = '0f0f0f0f-1111-4222-8333-444444444444';
  const file = path.join(dir, `${sid}.jsonl`);
  const row = (n) => `${JSON.stringify({ type: 'user', uuid: `u-${n}`, sessionId: sid, message: { role: 'user', content: `p${n}` } })}\n`;
  fs.writeFileSync(file, `${row(1)}{"type":"assi`);
  recentSessions.add(sid);
  synced.set(sid, 1);
  const enqueue = createClaudeFileQueue({ deviceName: 'test' });
  const step = async (text) => { fs.appendFileSync(file, text); await enqueue(path.relative(CLAUDE_PROJECTS, file), sid); return synced.get(sid); };
  assert.equal(await step(''), 1);
  assert.equal(await step(row(2)), 1);
  assert.equal(await step(row(3)), 3);
});
