import assert from 'node:assert/strict';
import test from 'node:test';
import { extractVisitAsk } from './visit-ask.js';

const block = (body: string) => 'I have to look.\n```maxelle-visits\n' + body + '\n```';

test('a period is read from the block, and the block never stays in the reply', () => {
  assert.deepEqual(extractVisitAsk(block('{"from":"2026-12-01","to":"2026-12-07"}')), {
    text: 'I have to look.',
    period: { from: '2026-12-01', to: '2026-12-07' },
  });
  for (const body of [
    'where was I',
    'null',
    '{"from":"2026-12-07","to":"2026-12-01"}',
    '{"from":"last week","to":"2026-12-01"}',
    '{"from":"2026-12-01"}',
  ])
    assert.deepEqual(extractVisitAsk(block(body)), { text: 'I have to look.' }, body);
  assert.deepEqual(extractVisitAsk('Nothing to ask.'), { text: 'Nothing to ask.' });
});
