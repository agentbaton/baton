import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewDue } from '../../web/js/components/review-prompt.js';

test('review prompt: 30th, 40th, 50th send, 3 days apart and from a star prompt, at most 3 times', () => {
  const now = 100 * 864e5, old = now - 3 * 864e5;
  assert.equal(reviewDue({ sent: 29 }, {}, now), false);
  assert.equal(reviewDue({ sent: 30 }, {}, now), true);
  assert.equal(reviewDue({ sent: 30 }, { at: now - 864e5 }, now), false);
  assert.equal(reviewDue({ sent: 39, shown: 1, at: old }, {}, now), false);
  assert.equal(reviewDue({ sent: 40, shown: 1, at: now - 864e5 }, {}, now), false);
  assert.equal(reviewDue({ sent: 50, shown: 2, at: old }, { at: old }, now), true);
  assert.equal(reviewDue({ sent: 99, shown: 3, at: 0 }, {}, now), false);
});
