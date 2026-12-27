import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.js';
import { parseWorkspace } from './decode.js';

const block = (value: string) =>
  'Here is what is around you.\n\n```maxelle-nearby\n' + value + '\n```';

test('a request to look around leaves the text and keeps one short line', () => {
  assert.deepEqual(core.extractNearby(block('{"query":"  cafe with\\noutdoor seating "}')), {
    text: 'Here is what is around you.',
    nearby: { query: 'cafe with outdoor seating' },
  });
  assert.equal(core.decodeNearby({ query: 'a'.repeat(200) })?.query.length, 80);
  for (const value of ['{"query":" "}', '{"query":7}', 'nonsense'])
    assert.deepEqual(core.extractNearby(block(value)), { text: 'Here is what is around you.' });
  assert.deepEqual(core.extractNearby('No block.'), { text: 'No block.' });
});

test('the query of a reply survives a restart and is read strictly', () => {
  let state = core.createRoom(core.createWorkspace(), { id: 'r', agentIds: ['maxelle'] });
  state = core.addMessage(state, 'r', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'Here is what is around you.',
    nearby: { query: 'pharmacy' },
  });
  const saved = JSON.parse(JSON.stringify(state)) as core.Workspace;
  assert.deepEqual(parseWorkspace(saved).rooms[0]!.messages[0]!.nearby, { query: 'pharmacy' });
  saved.rooms[0]!.messages[0]!.nearby = { query: '' };
  assert.throws(() => parseWorkspace(saved), /message\.nearby/);
});

test('an agent reads where the user is and what is there, and a kind only from the list', () => {
  assert.deepEqual(core.decodeNearby({ query: 'ramen', kind: 'restaurant' }), {
    query: 'ramen',
    kind: 'restaurant',
  });
  assert.deepEqual(core.decodeNearby({ query: 'ramen', kind: 'volcano' }), { query: 'ramen' });
  const here = { latitude: -48.876667, longitude: -123.393333 };
  const text = core.nearbyResults(
    here,
    [{ name: 'Cafe', address: 'Ocean Way 1', meters: 111.4, ...here }],
    true,
  );
  assert.match(text, /"position":\{"latitude":-48\.8767,"longitude":-123\.3933\}/);
  assert.match(text, /"meters":111,/);
  assert.match(core.nearbyResults(here, [], true), /Search once more/);
  assert.doesNotMatch(core.nearbyResults(here, [], false), /Search once more/);
});

test('a request without its fence is still a request', () => {
  for (const reply of [
    'maxelle-nearby\n{"query":"ramen"}',
    '```\nmaxelle-nearby\n{"query":"ramen"}\n```',
    '`maxelle-nearby {"query":"ramen"}`',
    '~~~~maxelle-nearby\n{"query":"ramen"}\n~~~~',
    '```maxelle-nearby\n{"query":"ramen"}',
  ])
    assert.deepEqual(core.extractNearby(reply), { text: '', nearby: { query: 'ramen' } }, reply);
});
