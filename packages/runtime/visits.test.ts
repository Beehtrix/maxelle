import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { visits as service } from '../../apps/landing/server/visits.ts';
import { approvalKey } from '../core/decisions.js';
import { startServer } from '../integrations/server.js';
import type { Vault } from '../integrations/vault.js';
import type { Sql } from '../sync/service.js';
import { schema } from '../sync/testing.js';
import { visitKeys, type SharedVisit } from '../sync/visits.js';
import { createApprovals } from './approvals.js';
import { createVisits } from './visits.js';

const day = 86_400_000;
const cafe: SharedVisit = { place: 'Cafe Zorza', from: '2026-12-01T09:00', to: '2026-12-01T09:45' };
const gym: SharedVisit = { place: 'Gym', from: '2026-12-03T18:05' };

/** A paired phone and the real service over a test database. */
async function harness() {
  const db = new PGlite();
  await db.exec(schema);
  const sql: Sql = {
    query: async (text, values) => ({
      rows: (await db.query<Record<string, unknown>>(text, values)).rows,
    }),
  };
  await db.query("insert into maxelle.accounts (user_id, proof) values ('u1', 'p')");
  const clock = { now: new Date('2026-12-10T12:00:00') };
  const net = { down: false, computer: 'mac' as string | undefined, asked: [] as string[] };
  const ask = async (body: object) => {
    if (net.down) throw new Error('offline');
    net.asked.push((body as { step: string }).step);
    return service(sql, 'u1', body, false, clock.now);
  };
  const rows = new Map<string, string>();
  const vault: Vault = {
    get: (id) => rows.get(id),
    set: (id, _, value) => void rows.set(id, value),
    delete: (id) => void rows.delete(id),
  };
  const phones = [{ id: 'p1', name: 'My phone', secret: 'ab'.repeat(32) }];
  const make = (durable = true) =>
    createVisits({
      vault,
      durable,
      phones: () => phones,
      service: () => ({ computer: () => net.computer, ask }),
      now: () => clock.now,
    });
  /** What the phone does. */
  const phone = async (at: string, visits: SharedVisit[] | 'drop', secret = phones[0]!.secret) => {
    const keys = await visitKeys(secret, 'mac');
    await ask(
      visits === 'drop'
        ? { step: 'drop', box: keys.box }
        : { step: 'put', box: keys.box, sealed: await keys.seal({ at, visits }) },
    );
  };
  const count = async () => (await db.query('select 1 from maxelle.visits')).rows.length;
  return { vault, rows, phones, clock, net, make, phone, count, computer: make() };
}
const stateOf = (computer: ReturnType<typeof createVisits>) => computer.view().phones[0]?.state;
const places = (computer: ReturnType<typeof createVisits>) =>
  computer.view().visits.map(({ place }) => place);

test('a parcel is taken, an older one is refused, and gone deletes the copy', async () => {
  const { computer, phone, rows } = await harness();
  await computer.refresh();
  assert.equal(stateOf(computer), 'off');
  await phone('2026-12-10T10:00:00Z', [cafe, gym]);
  await computer.refresh(true);
  assert.equal(stateOf(computer), 'on');
  assert.deepEqual(computer.view().visits, [gym, cafe]);
  assert.ok(!JSON.stringify(computer.view()).includes('abab'), 'The secret stays.');

  await phone('2026-12-09T10:00:00Z', [cafe]);
  await computer.refresh(true);
  assert.deepEqual(places(computer), ['Gym', 'Cafe Zorza']);

  await phone('', 'drop');
  await computer.refresh(true);
  assert.equal(stateOf(computer), 'off');
  assert.ok(![...rows.values()].join().includes('Zorza'));
  // A parcel from before the phone turned it off does not come back.
  await phone('2026-12-09T10:00:00Z', [cafe]);
  await computer.refresh(true);
  assert.equal(stateOf(computer), 'off');
});

test('it is asked at most about once an hour, and offline nothing is lost', async () => {
  const { computer, phone, net, clock } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  await computer.refresh();
  net.asked.length = 0;
  await computer.refresh();
  assert.deepEqual(net.asked, []);
  clock.now = new Date(clock.now.getTime() + 61 * 60_000);
  await computer.refresh();
  assert.deepEqual(net.asked, ['take']);
  net.down = true;
  await computer.refresh(true);
  assert.deepEqual(places(computer), ['Cafe Zorza']);
});

test('visits age out after 56 days, also without the service', async () => {
  const { computer, phone, net, clock, rows } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe, gym]);
  await computer.refresh();
  net.computer = undefined;
  clock.now = new Date(Date.parse('2026-12-01T12:00:00') + 56 * day);
  assert.deepEqual(places(computer), ['Gym']);
  assert.ok(![...rows.values()].join().includes('Zorza'));
});

test('a stop drops the row and holds against newer parcels until allowed here', async () => {
  const { computer, phone, count, make, rows, net } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  await computer.refresh();
  await computer.stop('p1');
  assert.equal(await count(), 0);
  assert.equal(stateOf(computer), 'stopped');
  assert.ok(![...rows.values()].join().includes('Zorza'));

  await phone('2026-12-11T10:00:00Z', [cafe]);
  const restarted = make();
  await restarted.refresh(true);
  assert.equal(stateOf(restarted), 'stopped');
  assert.deepEqual(places(restarted), []);
  assert.equal(await count(), 0);

  await phone('2026-12-12T10:00:00Z', [cafe]);
  net.asked.length = 0;
  await restarted.allow('p1');
  assert.equal(stateOf(restarted), 'on');
  assert.deepEqual(net.asked, ['take']);
  await assert.rejects(restarted.stop('nobody'), { status: 400 });
});

test('a stop without a connection reaches the service later', async () => {
  const { computer, phone, count, net } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  await computer.refresh();
  net.down = true;
  await computer.stop('p1');
  assert.deepEqual(places(computer), []);
  net.down = false;
  await computer.refresh(true);
  assert.equal(await count(), 0);
});

test('removing the phone and signing out delete what was kept', async () => {
  const { computer, phone, phones, count, rows } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  await computer.refresh();
  computer.wipe();
  assert.ok(![...rows.values()].join().includes('Zorza'));
  await computer.refresh();
  assert.deepEqual(places(computer), ['Cafe Zorza']);
  computer.forget('p1');
  assert.ok(![...rows.values()].join().includes('Zorza'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(await count(), 0);
  phones.length = 0;
  assert.deepEqual(computer.view(), { phones: [], visits: [] });
});

test('a pairing that is gone leaves nothing, however it went', async () => {
  const { computer, phone, phones, rows } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  await computer.refresh();
  phones.length = 0;
  computer.view();
  assert.ok(![...rows.values()].join().includes('Zorza'));
});

test('where secrets cannot be kept safely, nothing is asked or kept', async () => {
  const { make, phone, rows, net } = await harness();
  await phone('2026-12-10T10:00:00Z', [cafe]);
  net.asked.length = 0;
  const computer = make(false);
  await computer.refresh(true);
  assert.deepEqual(net.asked, []);
  assert.equal(rows.size, 0);
  assert.deepEqual(computer.view(), { phones: [], visits: [] });
});

test('the app gets the log through the local routes, and nothing lies open on the disk', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'maxelle-visits-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let secret = '';
  const way = {
    computer: () => 'mac',
    ask: async (body: object) => {
      const { step, box } = body as { step: string; box: string };
      if (step !== 'take') return { ok: true };
      const keys = await visitKeys(secret, 'mac');
      return box === keys.box
        ? { sealed: await keys.seal({ at: '2026-12-10T10:00:00Z', visits: [recent] }) }
        : { gone: true };
    },
  };
  const today = new Date().toLocaleDateString('sv');
  const recent = { place: 'Cafe Zorza', from: today + 'T09:00' };
  const vaultKey = randomBytes(32);
  const app = await startServer({
    dataDir: dir,
    port: 0,
    vaultKey,
    approvals: createApprovals,
    visits: createVisits,
    account: () => ({
      status: () => ({}),
      act: async () => ({}),
      finish: async () => false,
      tendHooks: async () => {},
      hookAddress: () => undefined,
      visits: way,
    }),
  });
  const token = (await readFile(join(dir, 'control-token'), 'utf8')).trim();
  const call = async (path: string, body?: object) => {
    const answer = await fetch(`http://127.0.0.1:${app.address.port}/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(answer.status, 200);
    return answer.text();
  };
  try {
    const added = JSON.parse(
      await call('/approvals/add', { name: 'Phone', computer: { id: 'mac', name: 'Mac' } }),
    ) as { text: string };
    secret = approvalKey(added.text)!.secret;
    const looked = await call('/visits/look', {});
    assert.match(looked, /Cafe Zorza/);
    assert.ok(!looked.includes(secret));
    const { id } = (JSON.parse(looked) as { phones: { id: string }[] }).phones[0]!;
    for (const name of await readdir(dir)) {
      const file = await readFile(join(dir, name)).catch(() => Buffer.alloc(0));
      assert.ok(!file.includes('Zorza'), name);
    }
    assert.match(await call('/visits/stop', { id }), /"state":"stopped"/);
    assert.match(await call('/visits/allow', { id }), /"state":"on"/);
    await call('/approvals/remove', { id });
    assert.equal(await call('/visits'), '{"phones":[],"visits":[]}');
  } finally {
    await app.close();
  }
});

test('Maxelle in the cloud has no visits, even where the pieces are given', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'maxelle-visits-cloud-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const app = await startServer({
    dataDir: dir,
    port: 0,
    approvals: createApprovals,
    visits: createVisits,
    account: () => ({
      status: () => ({}),
      act: async () => ({}),
      finish: async () => false,
      tendHooks: async () => {},
      hookAddress: () => undefined,
      shared: {
        worker: true,
        works: () => true,
        keys: async () => undefined,
        ask: async () => ({}),
      },
    }),
  });
  try {
    const token = (await readFile(join(dir, 'control-token'), 'utf8')).trim();
    const answer = await fetch(`http://127.0.0.1:${app.address.port}/v1/visits`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(answer.status, 404);
  } finally {
    await app.close();
  }
});
