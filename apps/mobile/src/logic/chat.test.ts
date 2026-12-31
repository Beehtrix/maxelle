import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, parseWorkspace } from '@maxelle/core';
import { keepReply, needsComputer, replyContext, say, visibleDraft } from './chat.js';

const now = new Date(2026, 0, 14, 9, 0);

test('a first message starts a conversation with Maxelle', () => {
  const first = say(createWorkspace(), '', 'Plan my week');
  assert.deepEqual(first.answering, ['maxelle']);
  assert.equal(first.workspace.rooms[0]?.title, 'Plan my week');
});

test('a mention invites the agent and makes them answer', () => {
  const first = say(createWorkspace(), '', 'Hello');
  const next = say(first.workspace, first.roomId, '@Niko find a table');
  assert.deepEqual(next.answering, ['niko']);
  assert.deepEqual(next.workspace.rooms[0]?.agentIds, ['maxelle', 'niko']);
});

test('the context starts with the person and names who spoke', () => {
  const first = say(createWorkspace(), '', 'Hello');
  const kept = keepReply(first.workspace, first.roomId, 'maxelle', 'Hi.', now).workspace;
  const room = kept.rooms[0]!;
  const context = replyContext(kept, room, kept.agents[0]!, now);
  assert.deepEqual(context.messages, [
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Maxelle: Hi.' },
  ]);
  assert.match(context.system, /You are Maxelle/);
  assert.match(context.system, /maxelle-plan/);
});

test('a plan in a reply lands on the list and in the calendar', () => {
  const first = say(createWorkspace(), '', 'Dentist Friday at nine');
  const reply =
    'Both are in.\n```maxelle-plan\n[{"kind":"event","title":"Dentist","date":"2026-01-16","time":"09:00","remindMinutes":60},{"kind":"task","title":"Send Ola the photos","date":"2026-01-14"}]\n```';
  const { workspace, missed } = keepReply(first.workspace, first.roomId, 'maxelle', reply, now);
  assert.equal(missed, undefined);
  assert.equal(workspace.events[0]?.title, 'Dentist');
  assert.equal(workspace.tasks[0]?.title, 'Send Ola the photos');
  const message = workspace.rooms[0]!.messages.at(-1)!;
  assert.equal(message.text, 'Both are in.');
  assert.equal(message.plan?.state, 'added');
  parseWorkspace(JSON.parse(JSON.stringify(workspace)));
});

test('a block never shows while it is being written', () => {
  assert.equal(visibleDraft('Done.\n``'), 'Done.');
  assert.equal(visibleDraft('Done.\n```maxelle-plan\n[{'), 'Done.');
});

test('work goes to the computer also when the model loses the fence of its block', () => {
  for (const reply of ['```maxelle-computer\n{"continue":true}\n```', 'maxelle-computer ```']) {
    assert.ok(needsComputer(reply));
    assert.equal(visibleDraft(reply), '');
  }
  assert.ok(!needsComputer('Maxelle needs your computer for this.'));
  assert.equal(visibleDraft('I am'), 'I am');
});

test('looking around stays on the phone, and its block is kept apart from the words', () => {
  const first = say(createWorkspace(), '', 'Find cafes near me');
  const room = first.workspace.rooms[0]!;
  const { system } = replyContext(
    first.workspace,
    room,
    first.workspace.agents[0]!,
    now,
    undefined,
    true,
  );
  assert.match(system, /maxelle-nearby/);
  assert.match(system, /places near the user, which this phone finds/);
  const reply = '```maxelle-nearby\n{"query":"cafe"}\n```';
  assert.equal(visibleDraft('Here.\n' + reply), 'Here.');
  const { workspace } = keepReply(first.workspace, first.roomId, 'maxelle', reply, now);
  const message = workspace.rooms[0]!.messages.at(-1)!;
  assert.equal(message.text, 'Let me look around you.');
  assert.deepEqual(message.nearby, { query: 'cafe' });
});

const daily = () =>
  'Every morning at eight.\n```maxelle-automation\n{"title":"News","instruction":"List the top stories","days":[1,2,3,4,5],"time":"08:00","web":true}\n```';

test('an automation asked for on the phone is added and waits for a computer', () => {
  const first = say(createWorkspace(), '', 'Send me the news every weekday at eight');
  const { system } = replyContext(
    first.workspace,
    first.workspace.rooms[0]!,
    first.workspace.agents[0]!,
    now,
    undefined,
    true,
  );
  assert.match(system, /maxelle-automation/);
  const { workspace, missed } = keepReply(first.workspace, first.roomId, 'maxelle', daily(), now);
  assert.equal(missed, undefined);
  const [added] = workspace.automations!;
  assert.equal(added?.title, 'News');
  assert.equal(added?.agentId, 'maxelle');
  assert.equal(added?.web, true);
  assert.equal(added?.runsOn, undefined);
  const message = workspace.rooms[0]!.messages.at(-1)!;
  assert.equal(message.text, 'Every morning at eight.');
  assert.deepEqual([message.automation?.state, message.automation?.id], ['added', added?.id]);
  parseWorkspace(JSON.parse(JSON.stringify(workspace)));
});

test('an automation waits for a tap when a team or another chat had a part in it', () => {
  const first = say(createWorkspace(), '', 'News every day');
  const keep = (read?: Parameters<typeof keepReply>[5], teaming = false) =>
    keepReply(first.workspace, first.roomId, 'maxelle', daily(), now, read, teaming).workspace;
  const other = { chats: [{ roomId: 'other', title: 'Other' }] } as unknown as Parameters<
    typeof keepReply
  >[5];
  for (const workspace of [keep(other), keep(undefined, true)]) {
    assert.equal(workspace.automations?.length ?? 0, 0);
    assert.equal(workspace.rooms[0]!.messages.at(-1)!.automation?.state, 'proposed');
  }
});

test('a broken automation is reported instead of confirmed in silence', () => {
  const first = say(createWorkspace(), '', 'News every day');
  const reply = daily().replace('08:00', 'later');
  const kept = keepReply(first.workspace, first.roomId, 'maxelle', reply, now);
  assert.equal(kept.missed, 'automation');
  assert.equal(kept.workspace.automations?.length ?? 0, 0);
});
