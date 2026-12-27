import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.js';

const now = new Date('2026-12-27T10:00:00.000Z');
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const key = { computer: { id: 'mac', name: 'Studio' }, secret: 'ab'.repeat(32) };

test('a yes in advance holds for the words that were sent, for an hour', async () => {
  const agent = core.createWorkspace().agents[0]!.id;
  let state = core.createRoom(core.createWorkspace(), { id: 'r', title: 'T', agentIds: [agent] });
  state = core.addMessage(state, 'r', { id: 'm', role: 'user', text: 'Open Notes, write XYZ.' });
  const go = (await core.signGo('r', state.rooms[0]!.messages[0]!, [key], now))!;
  state = core.askComputer(state, 'r', [agent], now, '', { go });
  state = core.parseWorkspace(JSON.parse(JSON.stringify(state)));
  state = core.claimAsks(state, key.computer, now);
  const sent = state.rooms[0]!.messages[0]!;
  assert.deepEqual(sent.ask?.go, go);
  assert.equal(await core.goFits('r', sent, later(5)), true);
  assert.equal(await core.goFits('r', sent, later(61)), false);
  assert.equal(await core.goFits('other', sent, later(5)), false);
  assert.equal(await core.goFits('r', { ...sent, text: 'Delete it all.' }, later(5)), false);
  assert.equal(await core.signGo('r', sent, [], now), undefined);
});
