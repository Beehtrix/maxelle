import assert from 'node:assert/strict';
import test from 'node:test';

import { quietLimit } from './quiet-limit.js';

test('a reply that grows is not cut, and one that went quiet is', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const limit = quietLimit(100);
  for (let step = 0; step < 5; step++) {
    t.mock.timers.tick(80);
    limit.heard();
  }
  assert.ok(!limit.signal.aborted);
  t.mock.timers.tick(100);
  assert.equal((limit.signal.reason as Error).name, 'TimeoutError');

  const ended = quietLimit(100);
  ended.end();
  t.mock.timers.tick(200);
  assert.ok(!ended.signal.aborted);
});
