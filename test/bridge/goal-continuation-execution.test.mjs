import assert from 'node:assert/strict';
import test from 'node:test';

import { codexPlanRequest } from '../../bridge/codex-interaction.mjs';
import { busySessions, createStreamCallbacks, dropCodexPlanPrompt, pendingInteractionDetail } from '../../bridge/ws.mjs';

test('a message sent during a Goal continuation joins it, and the next send starts fresh', async () => {
  const sessionId = 'codex:goal-interject';
  const options = { runtime: 'codex', nativeSessionId: 'goal-interject', syncStatus: false };
  const goal = createStreamCallbacks(sessionId, 'goal-turn', '', () => {}, {
    ...options, goalContinuation: true,
  });

  const interjection = createStreamCallbacks(sessionId, 'user-1', '', () => {}, {
    ...options, userInitiated: true,
  });
  assert.equal(interjection, goal);

  goal.onResult(sessionId, { consumedInputIds: ['user-1'] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(goal.liveTurn.isEnded(), true);

  const next = createStreamCallbacks(sessionId, 'user-2', '', () => {}, {
    ...options, userInitiated: true,
  });
  assert.notEqual(next, goal);
  next.onResult(sessionId, { consumedInputIds: ['user-2'] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(next.liveTurn.isEnded(), true);
});

test('a Codex plan offer leaves the Session Done, never holds updates, and a later turn drops it', async () => {
  const sessionId = 'codex:plan-offer';
  const cb = createStreamCallbacks(sessionId, 'plan-turn', '', () => {}, { runtime: 'codex', nativeSessionId: 'plan-offer', syncStatus: false });
  cb.onResult(sessionId, { controlRequest: codexPlanRequest('t1', '1. Step') });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pendingInteractionDetail(sessionId), null);
  assert.ok(!busySessions().includes(sessionId));
  assert.equal(dropCodexPlanPrompt(sessionId), true);
  assert.equal(dropCodexPlanPrompt(sessionId), false);
});
