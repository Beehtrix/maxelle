import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, removePlace, type Workspace } from '@maxelle/core';
import { visitKeys, type VisitLog } from '../../../../packages/sync/visits.js';
import { createVisits, type VisitAccess } from './visit-keeper.js';
import type { RawVisit } from './visits.js';

const nemo = { latitude: -48.876667, longitude: -123.393333 };
const computer = { id: 'laptop', name: 'Laptop' };
const secret = 'pairing-secret';

function phone() {
  let clock = new Date(2030, 4, 20, 12);
  const gym = { id: 'gym', name: 'Gym', createdAt: clock.toISOString() };
  let workspace: Workspace = { ...createWorkspace(), places: [gym] };
  const listeners = new Set<() => void>();
  const saved = new Map<string, string>();
  const secrets = new Map<string, string>();
  const state = {
    vault: null as string | null,
    inbox: [] as RawVisit[],
    started: 0,
    access: 'always' as VisitAccess,
    offline: false,
    locked: false,
    computers: [{ computer, secret }],
  };
  const posts: { step: string; box: string; sealed?: string }[] = [];
  const points: Record<string, { latitude: number; longitude: number; radius: number }> = {
    gym: { ...nemo, radius: 200 },
  };
  const change = (next: Workspace) => {
    workspace = next;
    for (const listener of listeners) listener();
  };
  const visits = createVisits({
    platform: {
      vault: {
        read: async () => state.vault,
        write: async (value) => void (state.vault = value),
        erase: async () => {
          if (state.locked) throw new Error('locked');
          state.vault = null;
        },
      },
      recorder: {
        start: async () => `key-${++state.started}`,
        resume: async () => {},
        stop: async () => void (state.inbox = []),
        status: async () => ({ access: state.access, precise: true }),
        requestAlways: async () => {},
        read: async () => ({ visits: [...state.inbox], count: state.inbox.length }),
        consume: async (count) => void state.inbox.splice(0, count),
      },
    },
    storage: {
      read: async (key) => saved.get(key) ?? null,
      write: async (entries) => {
        for (const [key, value] of Object.entries(entries)) saved.set(key, value!);
      },
    },
    secrets: {
      get: async (name) => secrets.get(name) ?? null,
      set: async (name, value) => void secrets.set(name, value),
      delete: async (name) => void secrets.delete(name),
    },
    store: {
      get view() {
        return { status: 'ready', workspace };
      },
      update: async (mutate) => change(mutate(workspace)),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    places: {
      points: async () => points,
      setPoint: async (id, point) => void (points[id] = point),
    },
    computers: async () => state.computers,
    post: async (body) => {
      if (state.offline) throw new Error('offline');
      posts.push(body);
    },
    random: (size) => new Uint8Array(size).fill(15),
    visible: () => false,
    now: () => clock,
  });
  const arrive = (hour: number, point = nemo) => {
    const at = new Date(2030, 4, 20, hour);
    state.inbox.push({
      arrival: at.getTime(),
      departure: at.getTime() + 3600_000,
      ...point,
      accuracy: 30,
      offset: -at.getTimezoneOffset(),
    });
  };
  const open = async (): Promise<VisitLog> => {
    const put = posts.filter((post) => post.step === 'put').at(-1)!;
    return (await visitKeys(secret, computer.id)).open(put.sealed!);
  };
  return {
    visits,
    state,
    posts,
    saved,
    secrets,
    arrive,
    open,
    change,
    workspace: () => workspace,
    at: (hour: number, days = 0) => (clock = new Date(2030, 4, 20 + days, hour)),
  };
}

async function recording() {
  const made = phone();
  await made.visits.turnOn();
  made.arrive(13);
  made.arrive(16, { latitude: -48.854321, longitude: -123.393333 });
  made.at(14, 1);
  await made.visits.tick();
  return made;
}

test('nothing runs and nothing is kept while the switch is off', async () => {
  const made = phone();
  made.arrive(13);
  await made.visits.tick();
  assert.equal(made.state.started, 0);
  assert.equal(made.state.vault, null);
  assert.equal(made.visits.snapshot().on, false);
  assert.deepEqual(made.posts, []);
});

test('the inbox is emptied into the vault, and no visit reaches the workspace', async () => {
  const made = await recording();
  assert.equal(made.visits.snapshot().visits.length, 2);
  assert.deepEqual(made.state.inbox, []);
  assert.doesNotMatch(
    JSON.stringify(made.workspace()),
    /2030-05-2\dT1[34]|48\.8|123\.3|visit|"from"/i,
  );
  assert.doesNotMatch(made.state.vault!, /48\.876667|48\.854321/);
  assert.match(made.saved.get('visits.consent')!, /"on":true.*"textVersion":"2026-12-25"/);
  // Nothing of the visits is in the app's own database, where only the consent is.
  assert.deepEqual([...made.saved.keys()], ['visits.consent']);
});

test('a parcel goes once a day at the hour kept for that day, with named places only', async () => {
  const made = await recording();
  made.at(14, 1);
  await made.visits.setSending('laptop', true);
  assert.equal(made.posts.length, 0);
  made.at(15, 1);
  await made.visits.tick();
  await made.visits.tick();
  assert.deepEqual(
    made.posts.map((post) => post.step),
    ['put'],
  );
  const log = await made.open();
  assert.deepEqual(log.visits, [
    { place: 'Gym', from: '2030-05-20T13:00', to: '2030-05-20T14:00' },
  ]);
  made.at(16, 2);
  await made.visits.tick();
  assert.equal(made.posts.length, 2);
});

test('a deletion sends a new parcel at once and tries until it worked', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  made.state.offline = true;
  const [, gym] = made.visits.snapshot().visits;
  await made.visits.deleteVisit(gym!.id);
  assert.equal(made.posts.length, 0);
  made.state.offline = false;
  await made.visits.tick();
  assert.deepEqual((await made.open()).visits, []);
  await made.visits.tick();
  assert.equal(made.posts.length, 1);
  await made.visits.deleteAll();
  assert.equal(made.posts.length, 2);
});

test('deleting everything keeps the places that are not to be noticed', async () => {
  const made = await recording();
  const [first] = made.visits.snapshot().visits;
  await made.visits.leaveOut(first!.id);
  const { left } = made.visits.snapshot();
  assert.equal(left.length, 1);
  await made.visits.deleteAll();
  assert.deepEqual(made.visits.snapshot().visits, []);
  assert.deepEqual(made.visits.snapshot().left, left);
});

test('a removed place takes its visits, and a new parcel goes', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  made.change(removePlace(made.workspace(), 'gym'));
  await made.visits.tick();
  assert.deepEqual((await made.open()).visits, []);
  assert.equal(made.visits.snapshot().visits.length, 1);
});

test('turning a switch off drops the row, also after being offline', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  const { box } = await visitKeys(secret, computer.id);
  made.state.offline = true;
  await made.visits.turnOff();
  assert.equal(made.state.vault, null);
  assert.equal(made.secrets.size, 0);
  const { a, b } = JSON.parse(made.saved.get('visits.consent')!);
  assert.equal(a.on, false);
  assert.equal(b.laptop.on, false);
  made.state.offline = false;
  await made.visits.tick();
  assert.deepEqual(made.posts, [{ step: 'drop', box }]);
  await made.visits.tick();
  assert.equal(made.posts.length, 1);
});

test('turning off drops the row and erases later when the phone could not do it now', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  made.state.locked = true;
  await made.visits.turnOff();
  assert.equal(made.visits.snapshot().on, false);
  assert.deepEqual(made.visits.snapshot().visits, []);
  assert.equal(made.posts.at(-1)!.step, 'drop');
  assert.notEqual(made.state.vault, null);
  made.state.locked = false;
  await made.visits.tick();
  assert.equal(made.state.vault, null);
});

test('a pairing that is gone drops its row', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  made.state.computers = [];
  await made.visits.tick();
  assert.deepEqual(
    made.posts.map((post) => post.step),
    ['drop'],
  );
});

test('naming an unnamed place gives its visits the name and keeps the point rough', async () => {
  const made = await recording();
  const unnamed = made.visits.snapshot().visits.find((visit) => visit.at)!;
  await made.visits.name(unnamed.id, ' Clinic ');
  assert.equal(made.workspace().places!.at(-1)!.name, 'Clinic');
  assert.deepEqual(
    made.visits.snapshot().visits.map((visit) => visit.name),
    ['Clinic', 'Gym'],
  );
});

test('the hour is chosen again each day and kept', async () => {
  const made = await recording();
  await made.visits.setSending('laptop', true);
  made.at(3, 2);
  await made.visits.tick();
  assert.equal(made.posts.length, 0);
});
