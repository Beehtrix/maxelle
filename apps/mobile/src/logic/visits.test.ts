import test from 'node:test';
import assert from 'node:assert/strict';
import { runRoutines } from './routine-run.js';
import {
  addVisits,
  deleteVisit,
  leaveOut,
  nameSpot,
  noVisits,
  noticeAgain,
  parcelLog,
  pruneVisits,
  visitSignals,
  type KnownPlace,
  type RawVisit,
} from './visits.js';

/** Point Nemo and two spots north of it, far from anyone. */
const nemo = { latitude: -48.876667, longitude: -123.393333 };
const clinic = { latitude: -48.854321, longitude: -123.393333 };
const places: KnownPlace[] = [
  { id: 'gym', name: 'Gym', point: { ...nemo, radius: 200 } },
  { id: 'far', name: 'Office', point: { ...clinic, latitude: -48.6, radius: 200 } },
  { id: 'nowhere', name: 'Not set here' },
];
const utc = (value: string) => Date.parse(value + ':00Z');
const raw = (
  from: string,
  to: string | null,
  point: { latitude: number; longitude: number } = nemo,
  offset = 0,
): RawVisit => ({
  arrival: utc(from) - offset * 60_000,
  departure: to === null ? null : utc(to) - offset * 60_000,
  ...point,
  accuracy: 30,
  offset,
});
const start = () => noVisits(0);
const now = new Date('2030-05-20T12:00:00');

test('a visit goes to the nearest named place within its radius, without the point', () => {
  const data = addVisits(
    start(),
    [raw('2030-05-06T18:00', '2030-05-06T19:00', { ...nemo, latitude: -48.877 })],
    [{ id: 'near', name: 'Near', point: { ...nemo, latitude: -48.8771, radius: 200 } }, ...places],
  );
  assert.deepEqual(data.visits, [
    {
      id: String(utc('2030-05-06T18:00')),
      arrived: utc('2030-05-06T18:00'),
      from: '2030-05-06T18:00',
      to: '2030-05-06T19:00',
      place: 'near',
    },
  ]);
  assert.doesNotMatch(JSON.stringify(data), /48\.|123\./);
});

test('an unnamed place keeps three decimals and one spot for all its visits', () => {
  const data = addVisits(
    start(),
    [
      raw('2030-05-06T08:00', '2030-05-06T09:00', clinic),
      raw('2030-05-07T08:00', '2030-05-07T09:00', { ...clinic, latitude: -48.854999 }),
    ],
    places,
  );
  assert.deepEqual(
    data.visits.map(({ at, place }) => [at, place]),
    [
      [[-48.854, -123.393], undefined],
      [[-48.854, -123.393], undefined],
    ],
  );
  assert.doesNotMatch(JSON.stringify(data), /48\.854321|393333/);
});

test('arrival and departure of one visit are one record, also with unknown times', () => {
  let data = addVisits(start(), [raw('2030-05-06T23:40', null)], places);
  assert.equal(data.visits[0]!.to, undefined);
  data = addVisits(data, [raw('2030-05-06T23:40', '2030-05-07T00:20')], places);
  assert.equal(data.visits.length, 1);
  assert.equal(data.visits[0]!.to, '2030-05-07T00:20');

  data = addVisits(data, [raw('2030-05-08T10:00', null)], places);
  data = addVisits(
    data,
    [{ ...raw('2030-05-08T10:00', '2030-05-08T11:00'), arrival: null }],
    places,
  );
  assert.equal(data.visits[1]!.to, '2030-05-08T11:00');
  // Leaving one place does not end a visit somewhere else.
  const elsewhere = {
    ...raw('2030-05-08T12:00', '2030-05-08T13:00', clinic),
    arrival: null,
  };
  const staying = addVisits(data, [raw('2030-05-08T11:30', null)], places);
  assert.equal(addVisits(staying, [elsewhere], places), staying);
  // Nothing is known about when it began, and nothing is open.
  const lost = { ...raw('2030-05-09T10:00', '2030-05-09T11:00'), arrival: null };
  assert.equal(addVisits(data, [lost], places), data);
  assert.equal(addVisits(data, [{ ...lost, departure: null }], places), data);
});

test('the times are those of the clock where the visit was', () => {
  const [visit] = addVisits(
    start(),
    [raw('2030-05-07T00:30', '2030-05-07T01:00', nemo, 9 * 60)],
    places,
  ).visits;
  assert.equal(visit!.from, '2030-05-07T00:30');
  assert.equal(visit!.arrived, utc('2030-05-06T15:30'));
});

test('nothing from before the consent or deleted by the person comes back', () => {
  const since = noVisits(utc('2030-05-06T12:00'));
  assert.equal(addVisits(since, [raw('2030-05-06T11:00', null)], places), since);
  let data = addVisits(since, [raw('2030-05-06T13:00', null)], places);
  data = deleteVisit(data, data.visits[0]!.id);
  data = addVisits(data, [raw('2030-05-06T13:00', '2030-05-06T14:00')], places);
  assert.deepEqual(data.visits, []);
});

test('unnamed places go after 28 days and every visit after 56', () => {
  const data = addVisits(
    start(),
    [
      raw('2030-03-26T08:00', '2030-03-26T09:00'),
      raw('2030-04-23T08:00', '2030-04-23T09:00', clinic),
      raw('2030-03-30T08:00', '2030-03-30T09:00', clinic),
    ],
    places,
  );
  assert.equal(pruneVisits(data, '2030-05-20').visits.length, 3);
  // 28 days after the last visit there, the spot goes with all of its visits.
  assert.deepEqual(
    pruneVisits(data, '2030-05-22').visits.map((visit) => visit.place),
    [],
  );
  assert.equal(pruneVisits(data, '2030-05-21').visits.length, 2);
  const gone = pruneVisits(data, '2030-05-20', new Set(['far']));
  assert.ok(gone.visits.every((visit) => visit.at));
});

test('a place left out is not noticed until it is noticed again', () => {
  let data = addVisits(
    start(),
    [
      raw('2030-05-06T08:00', '2030-05-06T09:00'),
      raw('2030-05-07T08:00', '2030-05-07T09:00', clinic),
    ],
    places,
  );
  data = leaveOut(data, data.visits[0]!.id);
  data = leaveOut(data, data.visits[0]!.id);
  assert.deepEqual(data.visits, []);
  assert.deepEqual(data.left, [
    { place: 'gym', last: '2030-05-06' },
    { at: [-48.854, -123.393], last: '2030-05-07' },
  ]);
  data = addVisits(
    data,
    [raw('2030-05-13T08:00', null), raw('2030-05-14T08:00', null, clinic)],
    places,
  );
  assert.deepEqual(data.visits, []);
  assert.deepEqual(
    data.left.map((entry) => entry.last),
    ['2030-05-13', '2030-05-14'],
  );
  // What is kept of an unnamed spot goes 28 days after the last visit there.
  assert.equal(pruneVisits(data, '2030-06-30').left.length, 1);
  data = noticeAgain(data, 0);
  data = addVisits(data, [raw('2030-05-20T08:00', null)], places);
  assert.equal(data.visits.length, 1);
});

test('no coordinate and no unnamed or left out place can reach a parcel', () => {
  let data = addVisits(
    start(),
    [
      raw('2030-03-01T08:00', '2030-03-01T09:00'),
      raw('2030-05-06T08:03', '2030-05-06T09:58'),
      raw('2030-05-07T08:00', '2030-05-07T09:00', clinic),
      raw('2030-05-08T08:00', null, { ...clinic, latitude: -48.6 }),
    ],
    places,
  );
  const log = parcelLog(data, places, now);
  assert.deepEqual(log.visits, [
    { place: 'Gym', from: '2030-05-06T08:00', to: '2030-05-06T09:55' },
    { place: 'Office', from: '2030-05-08T08:00' },
  ]);
  assert.doesNotMatch(JSON.stringify(log), /48\.|123\.|latitude|longitude|radius/);
  data = leaveOut(data, data.visits.at(-1)!.id);
  assert.deepEqual(
    parcelLog(data, places, now).visits.map((visit) => visit.place),
    ['Gym'],
  );
  assert.deepEqual(parcelLog(data, [], now).visits, []);
  assert.doesNotMatch(JSON.stringify(visitSignals(data, places, now)), /48\.|123\.|Office/);
});

test('naming a spot drops the spot', () => {
  let data = addVisits(start(), [raw('2030-05-07T08:00', null, clinic)], places);
  data = nameSpot(data, data.visits[0]!.at!, 'clinic');
  assert.equal(data.visits[0]!.place, 'clinic');
  assert.doesNotMatch(JSON.stringify(data), /48\./);
});

test('the engine proposes a routine from named places, once', () => {
  const data = addVisits(
    start(),
    ['06', '13', '20'].map((day) => ({
      arrival: new Date(`2030-05-${day}T18:00:00`).getTime(),
      departure: null,
      ...nemo,
      accuracy: 30,
      offset: 0,
    })),
    places,
  );
  const signals = visitSignals(data, places, new Date('2030-05-27T12:00:00'));
  const at = new Date('2030-05-27T12:00:00').toISOString();
  const first = runRoutines({ op: 'offer', now: at, state: null, signals });
  assert.match(first.offer!.title, /Gym/);
  assert.deepEqual(first.state.signals, []);
  for (const response of ['accepted', 'later', 'dismissed'] as const) {
    const { state } = runRoutines({
      op: 'answer',
      now: at,
      state: first.state,
      offer: first.offer!,
      response,
    });
    const next = new Date('2030-05-28T12:00:00').toISOString();
    assert.equal(runRoutines({ op: 'offer', now: next, state, signals }).offer, undefined);
  }
});
