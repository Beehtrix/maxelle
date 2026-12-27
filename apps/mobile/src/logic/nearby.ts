import type { Message, MessageNearby } from '@maxelle/core';
import type { Access } from './permissions.js';
import type { Nearby, PlacesPlatform } from './places.js';

export interface NearbyPlace extends Nearby {
  meters: number;
}
export type NearbyState =
  | { step: 'idle' | 'ask' | 'denied' | 'looking' | 'nothing' | 'failed' }
  | { step: 'found'; places: NearbyPlace[] };

const idle: NearbyState = { step: 'idle' };
const freshFor = 10 * 60_000;

/** Whether the card may look without a tap. */
export const searchesByItself = (
  message: Pick<Message, 'createdAt'>,
  arrivedWhileOpen: boolean,
  now = Date.now(),
): boolean => arrivedWhileOpen || now - Date.parse(message.createdAt) < freshFor;

type At = Pick<Nearby, 'latitude' | 'longitude'>;
export function metersBetween(from: At, to: At): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const a =
    Math.sin(radians(to.latitude - from.latitude) / 2) ** 2 +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      Math.sin(radians(to.longitude - from.longitude) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function distanceLabel(meters: number): string {
  const rounded = Math.max(10, Math.round(meters / 10) * 10);
  return rounded < 1000 ? `${rounded} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function mapsSearch(system: PlacesPlatform['system'], query: string): string {
  const q = encodeURIComponent(query);
  if (system === 'android') return `geo:0,0?q=${q}`;
  if (system === 'ios') return `https://maps.apple.com/?q=${q}`;
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

/** Goes to a model, so it names the places and nothing about where the person is. */
export const aboutThese = (places: readonly Nearby[]): string =>
  [
    'What do you know about these places?',
    ...places.map(({ name, address }) => '- ' + [name, address].filter(Boolean).join(', ')),
  ].join('\n');

/** Results by message, in memory only. */
export function createNearby(platform: PlacesPlatform) {
  const states = new Map<string, NearbyState>();
  const listeners = new Set<() => void>();
  const set = (id: string, state: NearbyState) => {
    states.set(id, state);
    for (const listener of listeners) listener();
  };

  /** Around the phone, nearest first. */
  async function search({ query, kind }: MessageNearby) {
    const here = await platform.around();
    const at = [here.latitude, here.longitude] as const;
    let found = await platform.nearby!(query, null, ...at);
    if (!found.length && kind) found = await platform.nearby!(query, kind, ...at);
    const places = found
      .map((place) => ({ ...place, meters: metersBetween(here, place) }))
      .sort((a, b) => a.meters - b.meters);
    return { here, places };
  }

  /** `asks`: the person did something just now, the only time the system may ask them. */
  async function allowed(asks: boolean): Promise<Access> {
    const access = await platform.permission();
    if (access !== 'ask' || !asks) return access;
    await platform.ask();
    return platform.permission();
  }

  async function look(id: string, request: MessageNearby, tapped: boolean): Promise<void> {
    const before = states.get(id) ?? idle;
    if (!platform.nearby || before.step === 'looking') return;
    if (!tapped && before !== idle) return;
    try {
      const access = await allowed(tapped);
      if (access !== 'on') {
        if (access === 'off') set(id, { step: 'denied' });
        else if (tapped) set(id, { step: 'ask' });
        return;
      }
      // Another call may have started while this one waited.
      if (states.get(id)?.step === 'looking') return;
      set(id, { step: 'looking' });
      const { places } = await search(request);
      set(id, places.length ? { step: 'found', places } : { step: 'nothing' });
    } catch {
      set(id, { step: 'failed' });
    }
  }

  /** For an agent that is answering now. Nothing when this phone cannot or may not look. */
  async function forAgent(request: MessageNearby) {
    if (!platform.nearby) return undefined;
    try {
      return (await allowed(true)) === 'on' ? await search(request) : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    platform,
    state: (id: string): NearbyState => states.get(id) ?? idle,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    look,
    /** Without asking the system. */
    allowed: async () => (await allowed(false).catch(() => 'off')) === 'on',
    forAgent,
    /** What an agent found shows under its answer without another search. */
    keep: (id: string, places: NearbyPlace[]) => set(id, { step: 'found', places }),
  };
}
export type NearbySearch = ReturnType<typeof createNearby>;
