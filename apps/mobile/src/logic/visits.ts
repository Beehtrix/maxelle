import type { SignalInput } from '@maxelle/emotion';
import {
  recentVisits,
  roundedVisit,
  visitDays,
  type VisitLog,
} from '../../../../packages/sync/visits.js';

/** What iOS tells about a visit. Null where it does not know the time. */
export interface RawVisit {
  arrival: number | null;
  departure: number | null;
  latitude: number;
  longitude: number;
  accuracy: number;
  /** Minutes east of UTC where the phone was. */
  offset: number;
}
/** A latitude and a longitude rounded to three decimals, about 110 meters. */
export type Spot = [number, number];
export interface Visit {
  id: string;
  arrived: number;
  /** Local `YYYY-MM-DDTHH:MM`, as the clock showed where the visit was. */
  from: string;
  to?: string;
  /** A place the person named, or else the spot. Never both, and never the exact point. */
  place?: string;
  at?: Spot;
}
export interface LeftOut {
  place?: string;
  at?: Spot;
  /** The day of the last visit there. */
  last: string;
}
export interface VisitData {
  /** Nothing that began before this is kept: the time of consent or of deleting everything. */
  since: number;
  visits: Visit[];
  left: LeftOut[];
  deleted: number[];
}
export interface KnownPlace {
  id: string;
  name: string;
  point?: { latitude: number; longitude: number; radius: number } | undefined;
}

export const unnamedDays = 28;
const same = 2 * 60_000;
const spotReach = 150;
const dayMs = 86_400_000;

export const noVisits = (since: number): VisitData => ({
  since,
  visits: [],
  left: [],
  deleted: [],
});

const two = (value: number) => String(value).padStart(2, '0');
export const today = (now: Date) =>
  `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
const stamp = (at: number, offset: number) =>
  new Date(at + offset * 60_000).toISOString().slice(0, 16);
const daysBefore = (day: string, count: number) =>
  new Date(Date.parse(day + 'T00:00:00Z') - count * dayMs).toISOString().slice(0, 10);
const lastDay = (visit: Visit) => (visit.to ?? visit.from).slice(0, 10);

function meters(a: { latitude: number; longitude: number }, b: Spot): number {
  const rad = Math.PI / 180;
  const north = (a.latitude - b[0]) * rad;
  const east = (a.longitude - b[1]) * rad;
  const h =
    Math.sin(north / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b[0] * rad) * Math.sin(east / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
}
const nearSpot = (point: { latitude: number; longitude: number }, spot: Spot | undefined) =>
  !!spot && meters(point, spot) <= spotReach;
const sameSpot = (a: Spot | undefined, b: Spot) => !!a && a[0] === b[0] && a[1] === b[1];
const round = (value: number) => Math.round(value * 1000) / 1000;

/** The nearest named place within its radius. */
function placeAt(raw: RawVisit, places: readonly KnownPlace[]): string | undefined {
  let found: { id: string; far: number } | undefined;
  for (const { id, point } of places) {
    if (!point) continue;
    const far = meters(raw, [point.latitude, point.longitude]);
    if (far <= point.radius && (!found || far < found.far)) found = { id, far };
  }
  return found?.id;
}

function addOne(data: VisitData, raw: RawVisit, places: readonly KnownPlace[]): VisitData {
  const { arrival, departure, offset } = raw;
  if (arrival === null) {
    if (departure === null) return data;
    const left = placeAt(raw, places);
    const open = data.visits
      .filter(
        (visit) =>
          !visit.to &&
          visit.arrived < departure &&
          (visit.place ? visit.place === left : nearSpot(raw, visit.at)),
      )
      .sort((a, b) => b.arrived - a.arrived)[0];
    if (!open) return data;
    return {
      ...data,
      visits: data.visits.map((visit) =>
        visit === open ? { ...visit, to: stamp(departure, offset) } : visit,
      ),
    };
  }
  if (arrival < data.since || data.deleted.some((at) => Math.abs(at - arrival) <= same))
    return data;
  const to = departure === null ? {} : { to: stamp(departure, offset) };
  if (data.visits.some((visit) => Math.abs(visit.arrived - arrival) <= same))
    return {
      ...data,
      visits: data.visits.map((visit) =>
        Math.abs(visit.arrived - arrival) <= same ? { ...visit, ...to } : visit,
      ),
    };
  const place = placeAt(raw, places);
  const out = data.left.find((entry) => (place ? entry.place === place : nearSpot(raw, entry.at)));
  const from = stamp(arrival, offset);
  if (out)
    return {
      ...data,
      left: data.left.map((entry) =>
        entry === out ? { ...entry, last: from.slice(0, 10) } : entry,
      ),
    };
  // A spot seen before keeps its numbers, so the visits to it stay together.
  const at = place
    ? undefined
    : (data.visits.find((visit) => nearSpot(raw, visit.at))?.at ??
      ([round(raw.latitude), round(raw.longitude)] as Spot));
  const visit: Visit = {
    id: String(arrival),
    arrived: arrival,
    from,
    ...to,
    ...(place ? { place } : { at: at! }),
  };
  return { ...data, visits: [...data.visits, visit].sort((a, b) => a.arrived - b.arrived) };
}

export const addVisits = (
  data: VisitData,
  raws: readonly RawVisit[],
  places: readonly KnownPlace[],
): VisitData => raws.reduce((next, raw) => addOne(next, raw, places), data);

/** Forgets what is old or belongs to a place that is gone. `known` is left out while unknown. */
export function pruneVisits(data: VisitData, day: string, known?: ReadonlySet<string>): VisitData {
  const oldSpot = daysBefore(day, unnamedDays);
  const there = (place: string | undefined) => !place || !known || known.has(place);
  const recent = recentVisits(data.visits, day).filter((visit) => there(visit.place));
  const visits = recent.filter(
    ({ at }) => !at || recent.some((other) => sameSpot(other.at, at) && lastDay(other) >= oldSpot),
  );
  const left = data.left.filter(({ place, last }) => (place ? there(place) : last >= oldSpot));
  const oldest = Date.parse(day + 'T00:00:00Z') - (visitDays + 1) * dayMs;
  const deleted = data.deleted.filter((at) => at >= oldest);
  return visits.length === data.visits.length &&
    left.length === data.left.length &&
    deleted.length === data.deleted.length
    ? data
    : { ...data, visits, left, deleted };
}

export function deleteVisit(data: VisitData, id: string): VisitData {
  const visit = data.visits.find((entry) => entry.id === id);
  if (!visit) return data;
  return {
    ...data,
    visits: data.visits.filter((entry) => entry !== visit),
    deleted: [...data.deleted, visit.arrived],
  };
}

/** "Don't notice this place": what is kept of it goes, and nothing new is noted. */
export function leaveOut(data: VisitData, id: string): VisitData {
  const visit = data.visits.find((entry) => entry.id === id);
  if (!visit) return data;
  const { place, at } = visit;
  const gone = (entry: Visit) => (place ? entry.place === place : !!at && sameSpot(entry.at, at));
  const last = data.visits.filter(gone).map(lastDay).sort().at(-1)!;
  return {
    ...data,
    visits: data.visits.filter((entry) => !gone(entry)),
    left: [...data.left, place ? { place, last } : { at: at!, last }],
  };
}

export const noticeAgain = (data: VisitData, index: number): VisitData => ({
  ...data,
  left: data.left.filter((_, at) => at !== index),
});

/** The unnamed visits at a spot get the place the person named it, and the spot is dropped. */
export function nameSpot(data: VisitData, spot: Spot, place: string): VisitData {
  return {
    ...data,
    visits: data.visits.map((visit) => {
      if (!sameSpot(visit.at, spot)) return visit;
      const named: Visit = { ...visit, place };
      delete named.at;
      return named;
    }),
  };
}

const nameOf = (places: readonly KnownPlace[]) => new Map(places.map(({ id, name }) => [id, name]));

/** Named places that are not left out, with the names as they are now. */
function named(data: VisitData, places: readonly KnownPlace[], day: string) {
  const names = nameOf(places);
  const left = new Set(data.left.map((entry) => entry.place));
  return recentVisits(data.visits, day).flatMap((visit) => {
    const name = visit.place && !left.has(visit.place) ? names.get(visit.place) : undefined;
    return name ? [{ visit, name }] : [];
  });
}

/** The only thing that is sent to a computer. */
export const parcelLog = (data: VisitData, places: readonly KnownPlace[], now: Date): VisitLog => ({
  at: now.toISOString(),
  visits: named(data, places, today(now)).map(({ visit, name }) => ({
    place: name.slice(0, 80),
    from: roundedVisit(visit.from),
    ...(visit.to ? { to: roundedVisit(visit.to) } : {}),
  })),
});

/** What the engine learns routines from. */
export const visitSignals = (
  data: VisitData,
  places: readonly KnownPlace[],
  now: Date,
): SignalInput[] =>
  named(data, places, today(now)).map(({ visit, name }) => ({
    id: `visit:${JSON.stringify(name)}:${visit.id}`,
    at: new Date(visit.arrived).toISOString(),
    source: 'place',
    place: name,
    change: 'arrived',
  }));
