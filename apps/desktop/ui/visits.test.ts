import assert from 'node:assert/strict';
import test from 'node:test';
import { addMessage, createRoom, createWorkspace, parseWorkspace } from '@maxelle/core';
import { conversationContext } from './conversation-context.js';
import { receiverOf } from './views/rooms.js';
import { visitCard, visitList, visitRows } from './views/visits.js';
import { keptVisits, sharedVisits, Visits, type VisitsState } from './visits.js';

const period = { from: '2026-12-01', to: '2026-12-07' };
const cafe = { place: 'Cafe <Zorza>', from: '2026-12-01T09:00', to: '2026-12-01T09:45' };
const gym = { place: 'Gym', from: '2026-12-07T18:05' };
const older = { place: 'Office', from: '2026-11-30T08:00' };
const on = (visits: VisitsState['visits']): VisitsState => ({
  phones: [{ id: 'p1', name: 'My phone', state: 'on' }],
  visits,
});

function fake(first: VisitsState) {
  const held = { state: first, asked: [] as string[] };
  const visits = new Visits(async (method, path) => {
    held.asked.push(method + ' ' + path);
    return held.state;
  });
  return { held, visits };
}
async function asked(state = on([gym, cafe, older])) {
  const { held, visits } = fake(state);
  await visits.load();
  visits.ask('m1', { roomId: 'r', agentId: 'maxelle', period, provider: 'OpenAI' });
  return { held, visits };
}

test('the question names the provider and the places, and nothing goes without the yes', async () => {
  const { visits, held } = await asked();
  const card = visitCard('m1', visits.asked('m1')!, 'OpenAI');
  assert.match(card, /Share this with OpenAI\?/);
  assert.match(
    card,
    /To write your summary, OpenAI gets the names of 2 places and the times you were there\. The summary stays in this conversation and syncs with it\./,
  );
  assert.match(card, />Share once</);
  assert.match(card, />Show a plain list instead</);
  assert.ok(!card.includes('Zorza'));
  assert.deepEqual(await visits.share('m1', 'OpenAI'), [gym, cafe]);
  // Once.
  assert.equal(await visits.share('m1', 'OpenAI'), undefined);
  assert.ok(held.asked.every((call) => call === 'GET /v1/visits'));
});

test('the yes is only for what the card showed, and for who it named', async () => {
  const changed = await asked();
  changed.held.state = on([cafe]);
  assert.equal(await changed.visits.share('m1', 'OpenAI'), undefined);
  assert.match(visitCard('m1', changed.visits.asked('m1')!, 'OpenAI'), /names of 1 place /);
  assert.deepEqual(await changed.visits.share('m1', 'OpenAI'), [cafe]);

  const other = await asked();
  assert.equal(await other.visits.share('m1', 'Google'), undefined);
  assert.equal(other.visits.asked('m1')!.provider, 'Google');

  const stopped = await asked();
  stopped.held.state = on([]);
  assert.equal(await stopped.visits.share('m1', 'OpenAI'), undefined);
  assert.match(visitCard('m1', stopped.visits.asked('m1')!, 'OpenAI'), /No visits in that time/);
});

test('a plain list stays here, and the model learns only that nothing was shared', async () => {
  const { visits } = await asked();
  const listed = visits.list('m1')!;
  const card = visitCard('m1', listed, 'OpenAI');
  assert.match(card, /Cafe &lt;Zorza&gt;/);
  assert.match(card, /09:00 to 09:45/);
  assert.match(card, /From 18:05/);
  assert.ok(!card.includes('Office'));
  assert.equal(await visits.share('m1', 'OpenAI'), undefined);
  assert.ok(!keptVisits.includes('Zorza'));
  assert.match(sharedVisits([cafe]), /Cafe <Zorza>/);
});

test('the log shows the newest day first', () => {
  const log = visitList([gym, cafe]);
  assert.ok(log.indexOf('December 7') < log.indexOf('December 1'));
  assert.match(visitList([]), /No visits yet/);
});

test('the row says which phone sends, and how to turn it on', () => {
  assert.equal(visitRows({ phones: [], visits: [] }), '');
  const rows = visitRows(on([]));
  assert.match(rows, /Visits from your phone/);
  assert.match(rows, /On, from My phone\./);
  assert.match(rows, />Stop and delete them here</);
  const off = visitRows({ phones: [{ id: 'p1', name: 'My phone', state: 'off' }], visits: [] });
  assert.match(off, /To turn this on, use Settings on your phone\./);
  assert.ok(!off.includes('visits-stop'));
  const stopped = visitRows({
    phones: [{ id: 'p1', name: 'My phone', state: 'stopped' }],
    visits: [],
  });
  assert.match(stopped, /Stopped on this computer/);
  assert.match(stopped, /data-action="visits-allow"/);
});

test('the tool is there only with visits and a person, and never carries them', () => {
  let workspace = createRoom(createWorkspace(), {
    id: 'r',
    title: 'Week',
    agentIds: ['maxelle'],
  });
  workspace = addMessage(workspace, 'r', { role: 'user', text: 'Where was I last week?' });
  const room = workspace.rooms.find(({ id }) => id === 'r')!;
  const offered = (options: Parameters<typeof conversationContext>[3]) =>
    conversationContext(workspace, room, workspace.agents[0]!, options)[0]!.content.includes(
      'maxelle-visits',
    );
  assert.equal(offered({}), false);
  assert.equal(offered({ visits: true }), true);
  for (const options of [
    { away: true },
    { unattended: true },
    { task: 'Sum up my week' },
    { spoken: true },
    { folder: true },
    { excerpts: 'x' },
    { meeting: { title: 'm', lines: [], live: true } },
  ])
    assert.equal(offered({ visits: true, ...options }), false, JSON.stringify(options));

  const sent = conversationContext(workspace, room, workspace.agents[0]!, {
    excerpts: sharedVisits([cafe]),
  });
  assert.match(sent.at(-1)!.content, /Zorza/);
  // What was built for the request is not in the workspace.
  const kept = JSON.stringify(parseWorkspace(JSON.parse(JSON.stringify(workspace))));
  assert.ok(!kept.includes('Zorza'));
});

test('the question names who reads the visits, not the plan they are paid with', () => {
  assert.equal(receiverOf('maxelle'), 'OpenAI or Anthropic');
  assert.equal(receiverOf('gemini'), 'Google');
});
