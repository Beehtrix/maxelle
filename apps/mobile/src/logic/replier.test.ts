import test from 'node:test';
import assert from 'node:assert/strict';
import { say } from './chat.js';
import { maxelleSays, type ChatRequest } from '../../../../packages/sync/models.js';
import { Replier, type ReplierOptions } from './replier.js';
import { createNearby } from './nearby.js';
import type { PlacesPlatform } from './places.js';
import { PhoneStore } from './store.js';
import type { Options } from './provider.js';

const events = (...data: unknown[]) =>
  data.map((entry) => `data: ${JSON.stringify(entry)}\n\n`).join('');
const answer = (text: string) =>
  new Response(
    events(
      { type: 'content_block_delta', delta: { type: 'text_delta', text } },
      { type: 'message_stop' },
    ),
    { headers: { 'content-type': 'text/event-stream' } },
  );

async function phone(
  fetch: Options['fetch'],
  key: string | null = 'sk-test-key',
  plan?: ReplierOptions['plan'],
  handOver?: ReplierOptions['handOver'],
  cameBack?: ReplierOptions['cameBack'],
  nearby?: ReplierOptions['nearby'],
) {
  const store = new PhoneStore({ read: async () => null, write: async () => {} });
  await store.load();
  await store.update((workspace) => ({
    ...workspace,
    settings: { ...workspace.settings, provider: 'anthropic', model: 'claude-opus-5-6' },
  }));
  const replier = new Replier({
    store,
    key: async () => key,
    fetch,
    plan,
    planReady: () => !!plan,
    handOver,
    ...(cameBack ? { cameBack } : {}),
    ...(nearby ? { nearby } : {}),
  });
  let roomId = '';
  let answering: string[] = [];
  await store.update((workspace) => {
    const said = say(workspace, '', '@Mira and @Niko, hello');
    roomId = said.roomId;
    answering = said.answering;
    return said.workspace;
  });
  const messages = () => store.view.workspace.rooms[0]!.messages;
  return { store, replier, roomId, answering, messages };
}

test('named agents answer one after another', async () => {
  const bodies: string[] = [];
  const { replier, roomId, answering, messages } = await phone(async (_url, init) => {
    bodies.push(String(init?.body));
    return answer(`Reply ${bodies.length}`);
  });
  await replier.answer(roomId, answering);
  assert.deepEqual(
    messages()
      .slice(1)
      .map((message) => [message.agentId, message.text]),
    [
      ['mira', 'Reply 1'],
      ['niko', 'Reply 2'],
    ],
  );
  assert.match(bodies[1]!, /Reply 1/);
  assert.deepEqual(replier.snapshot()[roomId], {});
});

test('a failure keeps who is left, and asking again finishes', async () => {
  let calls = 0;
  const { replier, roomId, answering, messages } = await phone(async () => {
    calls += 1;
    return calls === 2 ? new Response('broken', { status: 500 }) : answer('Fine');
  });
  await replier.answer(roomId, answering);
  const trouble = replier.snapshot()[roomId]!.trouble!;
  assert.deepEqual(trouble.agentIds, ['niko']);
  assert.equal(trouble.needsKey, false);
  assert.equal(messages().length, 2);
  await replier.answer(roomId, trouble.agentIds);
  assert.equal(messages().at(-1)?.agentId, 'niko');
});

test('without a key nothing is sent', async () => {
  const { replier, roomId, answering, messages } = await phone(async () => {
    throw new Error('must not be called');
  }, null);
  await replier.answer(roomId, answering);
  assert.equal(replier.snapshot()[roomId]?.trouble?.needsKey, true);
  assert.equal(messages().length, 1);
});

test('stopping a reply saves nothing of it', async () => {
  let started: () => void;
  const waiting = new Promise<void>((resolve) => (started = resolve));
  const { replier, roomId, answering, messages } = await phone(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        started();
      }),
  );
  const done = replier.answer(roomId, answering);
  await waiting;
  replier.stop(roomId);
  await done;
  assert.equal(messages().length, 1);
  assert.equal(replier.snapshot()[roomId]?.replying, undefined);
});

test('the plan answers without a key, and says itself what went wrong', async () => {
  const sent: ChatRequest[] = [];
  const answers = [
    () =>
      new Response(
        events(
          { part: { text: 'Hm.', thought: true } },
          { part: { text: 'Good ' } },
          { part: { text: 'day.' } },
          { end: { charged: 120 } },
        ),
      ),
    () => Response.json({ error: maxelleSays.credits }, { status: 402 }),
  ];
  const { store, replier, roomId, answering, messages } = await phone(
    async () => {
      throw new Error('must not be called');
    },
    null,
    async (body) => {
      sent.push(body);
      return answers.shift()!();
    },
  );
  await store.update((workspace) => ({
    ...workspace,
    settings: { ...workspace.settings, provider: 'maxelle', model: 'auto' },
  }));
  await replier.answer(roomId, answering);
  assert.equal(messages()[1]!.text, 'Good day.');
  assert.equal(sent[0]!.model, 'auto');
  assert.ok(sent[0]!.system);
  assert.equal(sent[0]!.thread.at(-1)!.role, 'user');
  assert.equal(replier.snapshot()[roomId]!.trouble!.text, maxelleSays.credits);
});

test('what only the computer can do goes there, and nothing is said here', async () => {
  const handed: unknown[] = [];
  const reply = () =>
    new Response(events({ part: { text: '```maxelle-computer\n```' } }, { end: { charged: 1 } }));
  const systems: string[] = [];
  const { store, replier, roomId, answering, messages } = await phone(
    async () => new Response(),
    null,
    async (body) => {
      systems.push(body.system ?? '');
      return reply();
    },
    async (...args) => void handed.push(args),
  );
  assert.equal(await replier.canAnswer(answering), false);
  await store.update((workspace) => ({
    ...workspace,
    settings: { ...workspace.settings, provider: 'maxelle', model: 'auto' },
  }));
  assert.equal(await replier.canAnswer(answering), true);
  await replier.answer(roomId, answering, true);
  assert.deepEqual(handed, [[roomId, answering]]);
  assert.match(systems[0]!, /maxelle-computer/);
  assert.equal(messages().length, 1);
  assert.deepEqual(replier.snapshot()[roomId], {});
  // Without a computer behind it, the agent is not told that there is one.
  await replier.answer(roomId, [answering[0]!]);
  assert.doesNotMatch(systems.at(-1)!, /maxelle-computer/);
});

const team = (...asks: string[]) => ['Plan.', '```maxelle-team', ...asks, '```'].join('\n');

test('a team works on the phone alone, also when the app is put away in between', async () => {
  const bodies: string[] = [];
  let lost = 0;
  const { store, replier, roomId, messages } = await phone(
    async (_url, init) => {
      const body = String(init?.body);
      bodies.push(body);
      if (body.includes('Your part now: Costs')) {
        if (!lost++) throw new TypeError('The connection was lost.');
        return answer('Niko: It costs 900.');
      }
      if (body.includes('your turn as the lead')) return answer('Result: 900.');
      return answer(team('ask: Niko | Costs'));
    },
    'sk-test-key',
    undefined,
    undefined,
    async () => lost === 1,
  );
  await replier.answer(roomId, ['mira']);
  assert.deepEqual(
    messages()
      .slice(1)
      .map(({ agentId, text }) => [agentId, text]),
    [
      ['mira', 'Plan.'],
      ['niko', 'It costs 900.'],
      ['mira', 'Result: 900.'],
    ],
  );
  assert.equal(store.view.workspace.rooms[0]!.team!.state, 'done');
  assert.match(bodies[1]!, /Mira leads/);
});

test('a failure pauses the team, and it goes on from the same part', async () => {
  let broken = true;
  const { store, replier, roomId, messages } = await phone(async (_url, init) => {
    const body = String(init?.body);
    if (body.includes('Your part now'))
      return broken ? new Response('no', { status: 401 }) : answer('900.');
    return answer(body.includes('your turn as the lead') ? 'Result.' : team('ask: Niko | Costs'));
  });
  await replier.answer(roomId, ['mira']);
  const run = () => store.view.workspace.rooms[0]!.team!;
  assert.equal(run().state, 'paused');
  assert.ok(run().note);
  assert.equal(replier.snapshot()[roomId]!.trouble, undefined);
  broken = false;
  // The same as taking over what a closed computer left.
  await store.update((s) => ({
    ...s,
    rooms: s.rooms.map((room) => ({
      ...room,
      team: { ...room.team!, state: 'working' as const, by: 'mac' },
    })),
  }));
  await replier.goOn(roomId);
  assert.equal(run().state, 'done');
  assert.equal(run().by, 'phone');
  assert.equal(messages().at(-1)!.text, 'Result.');
});

test('an agent looks around, tries again when nothing is there, and answers from what it got', async () => {
  const here = { latitude: -48.876667, longitude: -123.393333 };
  const asked: string[] = [];
  const nearby = createNearby({
    permission: async () => 'on',
    around: async () => here,
    nearby: async (query: string) => {
      asked.push(query);
      return query === 'ramen'
        ? [{ name: 'Ramen Bay', address: 'Ocean Way 1', latitude: -48.8757, longitude: -123.3933 }]
        : [];
    },
  } as unknown as PlacesPlatform);
  const block = (query: string) => '```maxelle-nearby\n' + JSON.stringify({ query }) + '\n```';
  const replies = [block('ramen for a late dinner'), block('ramen'), 'Ramen Bay is 100 m away.'];
  const bodies: string[] = [];
  const { store, replier, roomId, messages } = await phone(
    async (_url, init) => {
      bodies.push(String(init?.body));
      return answer(replies[bodies.length - 1]!);
    },
    undefined,
    undefined,
    undefined,
    undefined,
    nearby,
  );
  await replier.answer(roomId, ['mira']);
  assert.deepEqual(asked, ['ramen for a late dinner', 'ramen']);
  assert.match(bodies[1]!, /Nothing was found/);
  assert.match(bodies[2]!, /-48\.8767/);
  const last = messages().at(-1)!;
  assert.deepEqual([last.text, last.nearby], ['Ramen Bay is 100 m away.', { query: 'ramen' }]);
  const shown = nearby.state(last.id);
  assert.equal(shown.step === 'found' && shown.places[0]!.name, 'Ramen Bay');
  // Where the person is was part of that one reply only.
  assert.doesNotMatch(JSON.stringify(store.view.workspace), /48\.87/);
});
