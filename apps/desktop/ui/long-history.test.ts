import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '@maxelle/core';
import type { UIState } from './types.js';
import { firstShown, part, roomList, thread } from './views/rooms.js';

const count = (html: string, text: string) => html.split(text).length - 1;

function rooms(total: number) {
  let state = core.createWorkspace();
  for (let index = 0; index < total; index++)
    state = core.createRoom(state, { id: 'r' + index, title: 'Room ' + index, agentIds: ['mira'] });
  return state;
}

test('a long list comes in parts and offers the rest', () => {
  const state = rooms(part + 5);
  const first = roomList(state);
  assert.equal(count(first, 'class="log-entry"'), part);
  assert.match(first, /data-action="rooms-more"/);
  const all = roomList(state, new Set(), '', part * 2);
  assert.equal(count(all, 'class="log-entry"'), part + 5);
  assert.doesNotMatch(all, /rooms-more/);
});

test('pinned conversations come first, once, also when they belong to a group', () => {
  let state = core.createRoomGroup(rooms(3), { id: 'g', name: 'Trips' });
  state = core.moveRoom(state, 'r1', 'g');
  state = core.setRoomPinned(state, 'r1', true);
  const html = roomList(state, new Set(), '', part, true);
  assert.equal(count(html, 'class="log-entry" data-action="room" data-id="r1"'), 1);
  assert.ok(html.indexOf('>Pinned<') < html.indexOf('data-id="r1"'));
  assert.ok(html.indexOf('data-id="r1"') < html.indexOf('data-group-id="g"'));
  assert.match(html, /The conversations of this group are pinned/);
});

test('the newest conversation is on top, or lifts its group when they stand by group', () => {
  let state = rooms(4);
  for (const [group, room] of [
    ['quiet', 'r0'],
    ['busy', 'r1'],
  ] as const)
    state = core.moveRoom(core.createRoomGroup(state, { id: group, name: group }), room, group);
  const say = (id: string, day: number) =>
    (state = core.addMessage(state, id, {
      role: 'user',
      text: 'Hi',
      createdAt: new Date(2030, 0, day),
    }));
  say('r2', 1);
  say('r1', 2);
  const order = (html: string, name: string) =>
    [...html.matchAll(new RegExp(name + '="([a-z0-9]+)"', 'g'))].map(([, id]) => id);
  const chats = (html: string) => order(html, 'data-action="room" data-id');
  const newest = roomList(state);
  assert.deepEqual(chats(newest).slice(0, 2), ['r1', 'r2']);
  assert.equal(chats(newest).length, 4);
  assert.match(newest, /busy · /);
  assert.doesNotMatch(newest, /data-group-id/);
  const groups = () => order(roomList(state, new Set(), '', part, true), 'data-group-id');
  assert.deepEqual(groups(), ['busy', 'quiet']);
  say('r0', 3);
  assert.deepEqual(groups(), ['quiet', 'busy']);
});

test('a conversation opens at its end, and new messages never move where it starts', () => {
  let state = rooms(1);
  for (let index = 0; index < part + 30; index++)
    state = core.addMessage(state, 'r0', { id: 'm' + index, role: 'user', text: 'Text ' + index });
  const ui = { since: new Map([['r0', 30]]), questions: new Map() } as unknown as UIState;
  assert.equal(firstShown(state.rooms[0]), 30);
  assert.equal(count(thread(state, state.rooms[0], ui), 'data-message='), part);
  state = core.addMessage(state, 'r0', { id: 'new', role: 'user', text: 'One more' });
  assert.equal(firstShown(state.rooms[0], ui.since), 30);
  ui.since?.set('r0', 0);
  const whole = thread(state, state.rooms[0], ui);
  assert.equal(count(whole, 'data-message='), part + 31);
  assert.doesNotMatch(whole, /data-action="earlier"/);
});
