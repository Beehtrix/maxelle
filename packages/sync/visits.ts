/**
 * Visited places on their way from a phone to one computer of the same person. They are never part
 * of the workspace: the key comes from the secret of the pairing by QR code, which our service and
 * the cloud worker never hold, and a table of their own keeps them.
 * A parcel is the whole log, so what the person deleted is gone with the next one.
 */
export const visitDays = 56;
export const visitStep = 5;
/** Every parcel has this size, so it does not tell how much somebody moves around. */
export const visitParcelBytes = 96 * 1024;
export const visitSealedLength = Math.ceil(((visitParcelBytes + 28) * 4) / 3);
const nameLimit = 80;

type Bytes = Uint8Array<ArrayBuffer>;
const text = new TextEncoder();

/** Local times as `YYYY-MM-DDTHH:MM`, on the five minutes. */
export interface SharedVisit {
  place: string;
  from: string;
  to?: string;
}
export interface VisitLog {
  /** When the phone made it. An older one than the last is refused. */
  at: string;
  visits: SharedVisit[];
}
export interface VisitKeys {
  /** The row at the service. It says nothing about the two devices. */
  box: string;
  seal(log: VisitLog): Promise<string>;
  open(sealed: string): Promise<VisitLog>;
}

const encode = (bytes: Uint8Array): string => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192)
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const decode = (value: string): Bytes =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const localTime = /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5][05]$/;

function readLog(value: unknown): VisitLog {
  const { at, visits } = (value ?? {}) as Partial<VisitLog>;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at)) || !Array.isArray(visits))
    throw new Error('The visits could not be read.');
  return {
    at,
    visits: visits.map(({ place, from, to }: SharedVisit) => {
      if (
        typeof place !== 'string' ||
        !place ||
        place.length > nameLimit ||
        !localTime.test(from) ||
        (to !== undefined && !localTime.test(to))
      )
        throw new Error('The visits could not be read.');
      return { place, from, ...(to === undefined ? {} : { to }) };
    }),
  };
}

/** `secret` is the one of the pairing between this phone and this computer. */
export async function visitKeys(secret: string, computer: string): Promise<VisitKeys> {
  const root = await crypto.subtle.importKey('raw', text.encode(secret), 'HKDF', false, [
    'deriveBits',
  ]);
  const derive = async (purpose: string) =>
    new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: new Uint8Array(32),
          info: text.encode(`maxelle/visits/${purpose}/${computer}`),
        },
        root,
        256,
      ),
    );
  const box = encode(await derive('box'));
  const key = await crypto.subtle.importKey('raw', await derive('data'), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  const additionalData = text.encode(box);
  return {
    box,
    async seal(log) {
      let visits = [...log.visits];
      let body = text.encode(JSON.stringify({ at: log.at, visits }));
      // The oldest go first when a log is longer than a parcel.
      while (body.length > visitParcelBytes) {
        visits = visits.slice(Math.ceil(visits.length / 20));
        body = text.encode(JSON.stringify({ at: log.at, visits }));
      }
      const padded = new Uint8Array(visitParcelBytes).fill(32);
      padded.set(body);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const closed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData },
        key,
        padded,
      );
      const sealed = new Uint8Array(12 + closed.byteLength);
      sealed.set(iv);
      sealed.set(new Uint8Array(closed), 12);
      return encode(sealed);
    },
    async open(sealed) {
      const bytes = decode(sealed);
      const body = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData },
        key,
        bytes.subarray(12),
      );
      return readLog(JSON.parse(new TextDecoder().decode(body)));
    },
  };
}

/** Rounds a local `YYYY-MM-DDTHH:MM` down to the five minutes. */
export const roundedVisit = (time: string): string => {
  const minute = Number(time.slice(14, 16));
  return time.slice(0, 14) + String(minute - (minute % visitStep)).padStart(2, '0');
};

/** Both sides forget by themselves, also when they never meet again. `today` is `YYYY-MM-DD`. */
export function recentVisits<T extends { from: string }>(visits: readonly T[], today: string): T[] {
  const first = new Date(Date.parse(today + 'T00:00:00Z') - (visitDays - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return visits.filter(({ from }) => from.slice(0, 10) >= first);
}
