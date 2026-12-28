import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { removeAccount, type Sql } from '../../../packages/sync/service.ts';
import { schema } from '../../../packages/sync/testing.ts';
import { visitKeys, visitSealedLength } from '../../../packages/sync/visits.ts';
import { sweepVisits, visits } from './visits.ts';

const day = 86_400_000;
const box = (letter: string) => letter.repeat(43);
const parcel = (letter = 'a') => letter.repeat(visitSealedLength);

async function harness() {
  const db = new PGlite();
  await db.exec(schema);
  const sql: Sql = {
    query: async (text, values) => ({
      rows: (await db.query<Record<string, unknown>>(text, values)).rows,
    }),
  };
  await db.query("insert into maxelle.accounts (user_id, proof) values ('u1', 'p'), ('u2', 'p')");
  const now = new Date('2026-12-01T10:00:00Z');
  const ask = (input: object, user = 'u1', at = now, byWorker = false) =>
    visits(sql, user, input, byWorker, at);
  const count = async () => (await db.query('select 1 from maxelle.visits')).rows.length;
  return { db, sql, ask, count, now };
}

test('a parcel of the real size is put, replaced, taken and dropped by its own account', async () => {
  const { ask, count } = await harness();
  const keys = await visitKeys('5e'.repeat(32), 'mac');
  const sealed = await keys.seal({ at: '2026-12-01T10:00:00Z', visits: [] });
  assert.deepEqual(await ask({ step: 'take', box: keys.box }), { gone: true });
  assert.deepEqual(await ask({ step: 'put', box: keys.box, sealed }), { ok: true });
  assert.deepEqual(await ask({ step: 'take', box: keys.box }), { sealed });
  assert.deepEqual(await ask({ step: 'take', box: keys.box }, 'u2'), { gone: true });
  await ask({ step: 'drop', box: keys.box }, 'u2');
  await ask({ step: 'put', box: keys.box, sealed: parcel() });
  assert.equal(await count(), 1);
  assert.deepEqual(await ask({ step: 'take', box: keys.box }), { sealed: parcel() });
  assert.deepEqual(await ask({ step: 'drop', box: keys.box }), { ok: true });
  assert.deepEqual(await ask({ step: 'drop', box: keys.box }), { ok: true });
  assert.equal(await count(), 0);
});

test('the worker gets nothing, and only whole requests are taken', async () => {
  const { ask, count, now } = await harness();
  for (const step of ['put', 'take', 'drop'])
    await assert.rejects(ask({ step, box: box('a'), sealed: parcel() }, 'u1', now, true), {
      status: 403,
    });
  for (const input of [
    { step: 'take', box: 'short' },
    { step: 'take' },
    { step: 'list', box: box('a') },
    { step: 'put', box: box('a'), sealed: parcel().slice(1) },
    { step: 'put', box: box('a'), sealed: parcel() + 'a' },
    { step: 'put', box: box('a'), sealed: parcel('=') },
  ])
    await assert.rejects(async () => ask(input), { status: 400 });
  await assert.rejects(ask({ step: 'put', box: box('a'), sealed: parcel() }, 'nobody'), {
    status: 409,
  });
  assert.equal(await count(), 0);
});

test('an account holds ten boxes at most', async () => {
  const { ask, count } = await harness();
  for (let at = 0; at < 10; at++)
    await ask({ step: 'put', box: box(String(at)), sealed: parcel() });
  await assert.rejects(ask({ step: 'put', box: box('x'), sealed: parcel() }), { status: 413 });
  await ask({ step: 'put', box: box('1'), sealed: parcel('b') });
  await ask({ step: 'put', box: box('x'), sealed: parcel() }, 'u2');
  assert.equal(await count(), 11);
});

test('a parcel ends 56 days after the last put, and the sweep deletes it', async () => {
  const { sql, ask, count, now } = await harness();
  const later = (days: number) => new Date(now.getTime() + days * day);
  await ask({ step: 'put', box: box('a'), sealed: parcel() });
  await ask({ step: 'put', box: box('b'), sealed: parcel() }, 'u1', later(10));
  assert.ok('sealed' in (await ask({ step: 'take', box: box('a') }, 'u1', later(55.9))));
  assert.deepEqual(await ask({ step: 'take', box: box('a') }, 'u1', later(56)), { gone: true });
  await sweepVisits(sql, later(57));
  assert.equal(await count(), 1);
  await sweepVisits(sql, later(67));
  assert.equal(await count(), 0);
});

// api/account.ts and server/deletion.ts both delete through removeAccount.
test('deleting the synced copy or the account deletes the parcels', async () => {
  const { sql, ask, count } = await harness();
  await ask({ step: 'put', box: box('a'), sealed: parcel() });
  await ask({ step: 'put', box: box('b'), sealed: parcel() }, 'u2');
  await removeAccount(sql, 'u1');
  assert.equal(await count(), 1);
  assert.deepEqual(await ask({ step: 'take', box: box('a') }), { gone: true });
});

test('nobody but the service reads the table', async () => {
  const { db } = await harness();
  const { rows } = await db.query<{ secured: boolean; open: boolean }>(
    `select relrowsecurity as secured,
       has_table_privilege('anon', 'maxelle.visits', 'select')
       or has_table_privilege('authenticated', 'maxelle.visits', 'select') as open
     from pg_class where oid = 'maxelle.visits'::regclass`,
  );
  assert.deepEqual(rows, [{ secured: true, open: false }]);
});
