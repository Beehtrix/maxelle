/**
 * The visited places the paired phones send to this computer. They stay in the vault beside the
 * pairing secrets, so never in the workspace, and nothing is kept where the vault is only memory.
 */
import { ApiError } from '../integrations/errors.js';
import type { Vault } from '../integrations/vault.js';
import { recentVisits, visitKeys, type SharedVisit } from '../sync/visits.js';

/** How the service is asked. Missing while nobody is signed in and syncing. */
export interface VisitService {
  computer(): string | undefined;
  ask(body: object): Promise<unknown>;
}
export interface VisitPhone {
  id: string;
  name: string;
  secret: string;
}
/** `at` stays after the visits went, so an older parcel is still refused. */
interface Held {
  at: string;
  visits?: SharedVisit[];
}

const scope = 'maxelle:visits';
const heldRow = 'visits:held';
const stoppedRow = 'visits:stopped';
const logRow = (phone: string) => 'visits:log:' + phone;
const apartMs = 60 * 60_000;

export function createVisits({
  vault,
  durable,
  phones,
  service,
  now = () => new Date(),
}: {
  vault: Vault;
  durable: boolean;
  phones: () => VisitPhone[];
  service: () => VisitService | undefined;
  now?: () => Date;
}) {
  function read<T>(row: string): T | undefined {
    try {
      const value = vault.get(row, scope);
      return value === undefined ? undefined : (JSON.parse(value) as T);
    } catch {
      return undefined;
    }
  }
  const keep = (row: string, value: unknown) => vault.set(row, scope, JSON.stringify(value));
  const index = () => read<string[]>(heldRow) ?? [];
  const stopped = () => read<string[]>(stoppedRow) ?? [];
  const log = (phone: string) => read<Held>(logRow(phone));
  function write(phone: string, value: Held | undefined): void {
    if (value) keep(logRow(phone), value);
    else vault.delete(logRow(phone));
    const others = index().filter((id) => id !== phone);
    keep(heldRow, value ? [...others, phone] : others);
  }
  const today = () => now().toLocaleDateString('sv');
  /** Raised by every removal, so an answer asked for before it is not written. */
  let change = 0;
  let asked = -Infinity;
  let queue = Promise.resolve();

  function prune(): void {
    const paired = new Set(phones().map(({ id }) => id));
    for (const id of index()) {
      const held = log(id);
      if (!paired.has(id)) write(id, undefined);
      else if (held?.visits) {
        const visits = recentVisits(held.visits, today());
        if (visits.length !== held.visits.length) write(id, { at: held.at, visits });
      }
    }
    const refused = stopped().filter((id) => paired.has(id));
    if (refused.length !== stopped().length) keep(stoppedRow, refused);
  }

  async function pass(force: boolean): Promise<void> {
    prune();
    const way = service();
    const computer = way?.computer();
    if (!durable || !way || !computer || !phones().length) return;
    if (!force && now().getTime() - asked < apartMs) return;
    asked = now().getTime();
    const before = change;
    for (const phone of phones()) {
      // Something was removed meanwhile, so what comes now may be what was just taken away.
      if (change !== before) return;
      try {
        const keys = await visitKeys(phone.secret, computer);
        if (stopped().includes(phone.id)) {
          await way.ask({ step: 'drop', box: keys.box });
          continue;
        }
        const answer = (await way.ask({ step: 'take', box: keys.box })) as {
          sealed?: unknown;
          gone?: unknown;
        };
        const opened =
          typeof answer.sealed === 'string' ? await keys.open(answer.sealed) : undefined;
        if (change !== before) return;
        const last = log(phone.id);
        if (answer.gone === true) {
          if (last) write(phone.id, { at: last.at });
        } else if (opened && !(last && Date.parse(opened.at) < Date.parse(last.at)))
          write(phone.id, { at: opened.at, visits: recentVisits(opened.visits, today()) });
      } catch {
        // Offline or not readable: what is here stays, and ages out.
      }
    }
  }

  function refresh(force = false): Promise<void> {
    queue = queue.then(() => pass(force)).catch(() => {});
    return queue;
  }

  /** The row at the service goes too. Without a connection the next pass or its end takes it. */
  async function dropBox(phone: VisitPhone): Promise<void> {
    const way = service();
    const computer = way?.computer();
    if (!way || !computer) return;
    const { box } = await visitKeys(phone.secret, computer);
    await way.ask({ step: 'drop', box }).catch(() => {});
  }

  const paired = (id: unknown): VisitPhone => {
    const found = phones().find((phone) => phone.id === id);
    if (!found) throw new ApiError(400, 'This request is not valid.');
    return found;
  };

  function view() {
    prune();
    const refused = stopped();
    return {
      phones: (durable ? phones() : []).map(({ id, name }) => ({
        id,
        name,
        state: refused.includes(id) ? 'stopped' : log(id)?.visits ? 'on' : 'off',
      })),
      visits: index()
        .flatMap((id) => log(id)?.visits ?? [])
        .sort((a, b) => b.from.localeCompare(a.from)),
    };
  }

  return {
    view,
    refresh,
    async stop(id: unknown) {
      const phone = paired(id);
      keep(stoppedRow, [...stopped().filter((other) => other !== phone.id), phone.id]);
      change++;
      const held = log(phone.id);
      if (held) write(phone.id, { at: held.at });
      await dropBox(phone);
      return view();
    },
    async allow(id: unknown) {
      const phone = paired(id);
      keep(
        stoppedRow,
        stopped().filter((other) => other !== phone.id),
      );
      await refresh(true);
      return view();
    },
    /** Before the pairing is removed, as its box is made from the secret. */
    forget(id: unknown): void {
      const phone = phones().find((entry) => entry.id === id);
      if (!phone) return;
      change++;
      write(phone.id, undefined);
      void dropBox(phone).catch(() => {});
    },
    /** Signing out and deleting the copy. A stop the person chose is remembered. */
    wipe(): void {
      change++;
      asked = -Infinity;
      for (const id of index()) write(id, undefined);
    },
  };
}
