import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptPlan,
  addMessage,
  agendaForDay,
  createRoom,
  createWorkspace,
  extractPlan,
  parseWorkspace,
  planDates,
  planInstruction,
  planStands,
  proposePlan,
  undoPlan,
} from './index.js';

const now = new Date('2026-12-22T09:00');
const reply = (items: unknown) =>
  'Dodane.\n\n```maxelle-plan\n' + JSON.stringify(items) + '\n```\n';
const task = { kind: 'task', title: 'Wysłać ofertę', date: '2026-12-23', time: '14:00' };

function chat(items = extractPlan(reply([task])).items) {
  let state = createRoom(createWorkspace(), { id: 'room', title: 'Plan', agentIds: ['maxelle'] });
  state = addMessage(state, 'room', { id: 'm', role: 'assistant', agentId: 'maxelle', text: 'Ok' });
  return proposePlan(state, 'room', 'm', items);
}

test('a sentence with a deadline becomes a task in the list, the calendar and the reminders', () => {
  const { text, items, invalid } = extractPlan(reply([{ ...task, remindMinutes: 15 }]));
  assert.equal(text, 'Dodane.');
  assert.equal(invalid, false);
  const state = acceptPlan(chat(items), 'room', 'm', now);
  assert.equal(state.tasks[0].title, 'Wysłać ofertę');
  assert.equal(state.tasks[0].reminderAt, new Date('2026-12-23T13:45').toISOString());
  assert.deepEqual(state.tasks[0].source, { roomId: 'room', messageId: 'm' });
  assert.equal(agendaForDay(state, '2026-12-23')[0].time, '14:00');
  assert.deepEqual(parseWorkspace(structuredClone(state)), state);
});

test('undo removes only what the message added', () => {
  const state = acceptPlan(chat(), 'room', 'm', now);
  const undone = undoPlan(state, 'room', 'm');
  assert.equal(undone.tasks.length, 0);
  assert.equal(undone.rooms[0].messages[0].plan?.state, 'undone');
  assert.equal(acceptPlan(undone, 'room', 'm', now).tasks.length, 1);
});

test('accepting twice or repeating an open task does not add a second one', () => {
  const once = acceptPlan(chat(), 'room', 'm', now);
  assert.equal(acceptPlan(once, 'room', 'm', now), once);
  const again = acceptPlan(
    proposePlan(once, 'room', 'm', chat().rooms[0].messages[0].plan!.items),
    'room',
    'm',
    now,
  );
  assert.equal(again.tasks.length, 1);
  assert.equal(undoPlan(again, 'room', 'm').tasks.length, 1);
});

test('the same thing at two times becomes two tasks', () => {
  const { items } = extractPlan(reply([task, { ...task, time: '18:00' }]));
  const state = acceptPlan(chat(items), 'room', 'm', now);
  assert.deepEqual(
    state.tasks.map((entry) => entry.time),
    ['14:00', '18:00'],
  );
  assert.equal(undoPlan(state, 'room', 'm').tasks.length, 0);
});

test('events get a sensible end and a past reminder is skipped', () => {
  const { items } = extractPlan(
    reply([
      { kind: 'event', title: 'Rozmowa', date: '2026-12-22', time: '09:05', remindMinutes: 30 },
    ]),
  );
  const [event] = acceptPlan(chat(items), 'room', 'm', now).events;
  assert.equal(event.end, '09:35');
  assert.equal(event.reminderAt, '');
});

test('unusable blocks never reach the workspace or the text', () => {
  for (const bad of [
    [{ ...task, date: '2026-02-30' }],
    [{ ...task, time: '25:00' }],
    [{ ...task, date: '' }],
    [{ ...task, title: ' ' }],
    [task, { kind: 'delete', id: 'x' }],
    [{ kind: 'event', title: 'No time', date: '2026-12-23' }],
    [],
    Array.from({ length: 9 }, () => task),
  ]) {
    const result = extractPlan(reply(bad));
    assert.deepEqual([result.items, result.invalid, result.text], [[], true, 'Dodane.']);
  }
  assert.equal(extractPlan('Hi ```maxelle-plan\n[{').invalid, true);
  assert.equal(extractPlan('A ```js\ncode\n``` b').text, 'A ```js\ncode\n``` b');
});

test('the instruction names the days, so relative dates resolve', () => {
  const text = planInstruction(now);
  assert.match(text, /Tuesday 2026-12-22, 09:00/);
  assert.match(text, /Wednesday 2026-12-23/);
});

const training = {
  kind: 'event',
  title: 'Training',
  date: '2026-12-22',
  time: '18:00',
  end: '19:00',
  remindMinutes: 30,
  repeat: { days: [1, 3, 5] },
};

test('an event on several days of every week fills twelve weeks, and Undo takes all of it', () => {
  const { items } = extractPlan(reply([training]));
  // Named on a Tuesday, so it starts on the next chosen day.
  assert.equal(items[0]?.date, '2026-12-23');
  const state = acceptPlan(chat(items), 'room', 'm', now);
  assert.equal(state.events.length, 36);
  assert.deepEqual(
    state.events.slice(0, 4).map(({ date }) => date),
    ['2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30'],
  );
  assert.equal(state.events[1]!.reminderAt, new Date('2026-12-25T17:30').toISOString());
  const plan = state.rooms[0].messages[0].plan!;
  assert.equal(plan.refs.length, 1);
  assert.deepEqual(parseWorkspace(structuredClone(state)), state);
  const less = { ...state, events: state.events.slice(1) };
  assert.ok(planStands(less, plan));
  assert.equal(undoPlan(less, 'room', 'm').events.length, 0);
});

test('a series ends on the day that was named, and a senseless one is refused', () => {
  const until = (value: unknown) =>
    extractPlan(reply([{ ...training, repeat: { days: [1, 3, 5], until: value } }])).items[0];
  assert.equal(planDates(until('2027-01-01')!).at(-1), '2027-01-01');
  assert.equal(planDates(until('2028-01-01')!).length, 36);
  for (const repeat of [{ days: [] }, { days: [7] }, 'weekly', { days: [1], until: '2026-12-01' }])
    assert.equal(extractPlan(reply([{ ...training, repeat }])).invalid, true);
});
