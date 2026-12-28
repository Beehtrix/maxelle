import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  recentVisits,
  roundedVisit,
  visitKeys,
  visitSealedLength,
  type SharedVisit,
} from './visits.js';

const secret = 'a1'.repeat(32);
const at = '2026-12-28T16:00:00.000Z';
const visit: SharedVisit = { place: 'Siłownia', from: '2026-12-28T08:05', to: '2026-12-28T09:30' };

test('a visit opens only with the pairing it was sealed for', async () => {
  const phone = await visitKeys(secret, 'mac');
  const sealed = await phone.seal({ at, visits: [visit] });
  assert.deepEqual(await (await visitKeys(secret, 'mac')).open(sealed), { at, visits: [visit] });
  await assert.rejects((await visitKeys('b2'.repeat(32), 'mac')).open(sealed));
  await assert.rejects((await visitKeys(secret, 'other')).open(sealed));
  assert.notEqual(phone.box, (await visitKeys(secret, 'other')).box);
});

test('every parcel has the same size, and a long log loses its oldest visits', async () => {
  const keys = await visitKeys(secret, 'mac');
  const many = Array.from({ length: 4000 }, (_, index) => ({
    ...visit,
    place: `Place ${index}`,
  }));
  const [none, full] = await Promise.all([
    keys.seal({ at, visits: [] }),
    keys.seal({ at, visits: many }),
  ]);
  assert.equal(none.length, visitSealedLength);
  assert.equal(full.length, visitSealedLength);
  const { visits } = await keys.open(full);
  assert.ok(visits.length > 500 && visits.length < 4000);
  assert.equal(visits.at(-1)!.place, 'Place 3999');
});

test('coordinates and other fields do not survive the way', async () => {
  const keys = await visitKeys(secret, 'mac');
  const sealed = await keys.seal({ at, visits: [{ ...visit, latitude: 52.1 } as SharedVisit] });
  assert.deepEqual((await keys.open(sealed)).visits, [visit]);
  await assert.rejects(
    keys.open(await keys.seal({ at, visits: [{ place: 'Gym', from: '2026-12-28T08:07' }] })),
  );
});

test('times are rounded to five minutes and visits end after 56 days', () => {
  assert.equal(roundedVisit('2026-12-28T08:09'), '2026-12-28T08:05');
  assert.equal(roundedVisit('2026-12-28T08:00'), '2026-12-28T08:00');
  const days = [{ from: '2026-11-02T10:00' }, { from: '2026-11-03T10:00' }];
  assert.deepEqual(recentVisits(days, '2026-12-28'), [days[1]]);
});
