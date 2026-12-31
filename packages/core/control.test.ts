import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.js';

const block = (value: unknown) =>
  'I will look.\n```maxelle-control\n' + JSON.stringify(value) + '\n```';

test('a task is offered only for what the person switched on', () => {
  let state = core.createWorkspace();
  assert.deepEqual(core.controlTargets(state), ['browser']);
  state = core.setConsent(state, { browserControl: false, computerControl: true });
  assert.deepEqual(core.controlTargets(state), ['computer']);
  const browser = block({ target: 'browser', task: 'Find a train' });
  assert.deepEqual(core.extractControl(browser, ['computer']), { text: 'I will look.' });
  assert.deepEqual(core.extractControl(browser, ['browser']).control, {
    target: 'browser',
    task: 'Find a train',
  });
  assert.deepEqual(core.extractControl('```maxelle-control\n{oops', ['browser']), { text: '' });
  assert.deepEqual(core.controlTargets(core.parseWorkspace(structuredClone(state))), ['computer']);
});

test('a task is answered once and survives saving', () => {
  let state = core.createRoom(core.createWorkspace(), {
    id: 'r',
    title: 'T',
    agentIds: ['maxelle'],
  });
  state = core.addMessage(state, 'r', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'x',
  });
  state = core.askControl(state, 'r', 'm', { target: 'browser', task: 'Find a train' });
  state = core.parseWorkspace(structuredClone(state));
  assert.equal(state.rooms[0].messages[0].control?.state, 'asked');
  state = core.answerControl(state, 'r', 'm', 'allowed');
  assert.throws(() => core.answerControl(state, 'r', 'm', 'allowed'), /already/);
});

test('only an explicit beginning starts a task directly', () => {
  assert.deepEqual(core.directControl('Use the browser: find a train'), {
    target: 'browser',
    task: 'find a train',
  });
  assert.equal(core.directControl('use this computer: open Notes')?.target, 'computer');
  assert.equal(core.directControl('Could you use the browser: maybe'), undefined);
  assert.equal(core.directControl('Use the browser:  '), undefined);
});

const room = (...messages: Partial<core.Message>[]): core.Room => ({
  id: 'r',
  title: 'R',
  agentIds: ['maxelle'],
  createdAt: '2026-12-31T20:00:00.000Z',
  messages: messages.map((message, index) => ({
    id: 'm' + index,
    role: 'assistant',
    agentId: 'maxelle',
    text: 'Text',
    createdAt: '2026-12-31T20:00:00.000Z',
    ...message,
  })),
});
const started = { state: 'allowed', target: 'cloud', task: 'Read the page' } as const;

test('a block between tildes counts, and a file keeps its own fence', () => {
  const tilde = core.tidyBlocks(
    'Yes.\n\n~~~maxelle-control\n{"target":"browser","task":"Go"}\n~~~',
  );
  assert.deepEqual(core.extractControl(tilde, ['browser']), {
    text: 'Yes.',
    control: { target: 'browser', task: 'Go' },
  });
  const cut = core.tidyBlocks('~~~maxelle-control\n{"target":"browser","task":"Go"}');
  assert.equal(core.extractControl(cut, ['browser']).control?.task, 'Go');
  const file = '~~~~maxelle-file a.md\n~~~js\nx\n~~~\n~~~~';
  assert.equal(core.tidyBlocks(file), file);
});

test('an agent gets the turn back after a task, a few times at most', () => {
  const reply = '```maxelle-control\n{"target":"cloud","task":"Read","then":"Write slides"}\n```';
  assert.equal(core.extractControl(reply, ['cloud']).control?.then, 'Write slides');
  const asked = { control: { ...started, then: 'Write slides' } };
  const result = { work: { items: [], seconds: 1, target: 'cloud' as const } };
  const person = { role: 'user' as const };
  assert.equal(core.afterControl(room(person, asked, result)), 'Write slides');
  assert.equal(core.afterControl(room(person, asked, result, person)), '');
  assert.equal(core.afterControl(room(person, { control: started }, result)), '');
  const often = Array.from({ length: 4 }, () => [asked, result]).flat();
  assert.equal(core.afterControl(room(person, ...often)), '');
  assert.match(core.controlNote(started), /"cloud"\. The task was started/);
});

test('a forgotten task is looked for only after tasks, and the model names it', () => {
  const talk = [{ control: started }, { role: 'user' as const }];
  assert.ok(core.maybeForgotten(room(...talk, {}), 'm2'));
  assert.ok(!core.maybeForgotten(room({ role: 'user' }, {}), 'm1'));
  assert.ok(!core.maybeForgotten(room(...talk, { control: started }), 'm2'));
  assert.ok(!core.maybeForgotten(room(...talk, {}, { role: 'user' }), 'm2'));
  assert.deepEqual(core.forgottenTask('Sure: {"target":"browser","task":"Go"}', ['browser']), {
    target: 'browser',
    task: 'Go',
  });
  for (const answer of ['{}', '', '{"target":"computer","task":"Go"}'])
    assert.equal(core.forgottenTask(answer, ['browser']), undefined);
});

test('a chat approved ahead never sends, posts, invites or does what cannot be undone', () => {
  const base = { service: 's', serviceName: 'S', verbs: [] };
  const act = (offer: object) =>
    core.approvedAhead({ act: { state: 'asked', offer: { ...base, ...offer } } as never });
  assert.equal(core.approvedAhead({ control: { ...started, state: 'asked' } }), 'control');
  assert.equal(core.approvedAhead({ control: started }), undefined);
  assert.equal(act({ kind: 'event', guests: [] }), 'event');
  assert.equal(act({ kind: 'event', guests: ['a@b.c'] }), undefined);
  assert.equal(act({ kind: 'change', risky: false }), 'change');
  assert.equal(act({ kind: 'change', risky: true }), undefined);
  for (const kind of ['mail', 'x']) assert.equal(act({ kind }), undefined);
  assert.equal(
    core.approvedAhead({
      act: { state: 'asked', offer: { ...base, kind: 'change' }, question: {} } as never,
    }),
    undefined,
  );
});
