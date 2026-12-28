import { newId, renamePlace, type ApprovalKey, type Workspace } from '@maxelle/core';
import { visitKeys } from '../../../../packages/sync/visits.js';
import type { Offer, Response, RoutineRequest, RoutineReply, RoutineState } from './routines.js';
import {
  addVisits,
  deleteVisit,
  leaveOut,
  nameSpot,
  noticeAgain,
  noVisits,
  parcelLog,
  pruneVisits,
  today,
  visitSignals,
  type KnownPlace,
  type RawVisit,
  type Spot,
  type VisitData,
} from './visits.js';

/** Changes with any change of the words a person agrees to. */
export const visitTextVersion = '2026-12-25';
export const spotRadius = 200;

export type VisitAccess = 'always' | 'whenInUse' | 'denied' | 'notDetermined';
export interface VisitsPlatform {
  /** Encrypted, on this phone only, apart from the workspace. */
  vault: {
    read(): Promise<string | null>;
    write(value: string): Promise<void>;
    erase(): Promise<void>;
  };
  /** What iOS notes and seals, also while no JavaScript runs. */
  recorder: {
    /** Starts with a new pair of keys and gives the private one. */
    start(): Promise<string>;
    resume(): Promise<void>;
    /** Also deletes what waits and the keys. */
    stop(): Promise<void>;
    status(): Promise<{ access: VisitAccess; precise: boolean }>;
    requestAlways(): Promise<void>;
    read(secret: string): Promise<{ visits: RawVisit[]; count: number }>;
    consume(count: number): Promise<void>;
  };
}

export interface Consent {
  on: boolean;
  at: string;
  textVersion: string;
}
interface Consents {
  a?: Consent;
  b: Record<string, Consent & { box: string }>;
  /** Rows at the service that still have to go. */
  drop: string[];
  /** Computers that have to get a new parcel at once, because something was deleted. */
  resend: string[];
  /** Turned off, and what is on this phone still has to go. */
  erase?: boolean;
}
interface Kept {
  data: VisitData;
  routine: { state: RoutineState | null; day: string; offer: Offer | null };
  send: { day: string; hour: number; sent: Record<string, string> };
}
export interface ListedVisit {
  id: string;
  name?: string;
  at?: Spot;
  from: string;
  to?: string;
}
export interface VisitsView {
  available: boolean;
  on: boolean;
  access: VisitAccess | null;
  precise: boolean;
  visits: ListedVisit[];
  left: { name?: string; at?: Spot }[];
  computers: { id: string; name: string; sending: boolean }[];
  offer: Offer | null;
}
export type RunRoutines = (request: RoutineRequest) => Promise<RoutineReply>;

interface Deps {
  platform?: VisitsPlatform | undefined;
  storage: {
    read(key: string): Promise<string | null>;
    write(entries: Record<string, string | null>): Promise<void>;
  };
  secrets: {
    get(name: string): Promise<string | null>;
    set(name: string, value: string): Promise<void>;
    delete(name: string): Promise<void>;
  };
  store: {
    view: { status: string; workspace: Workspace };
    update(change: (workspace: Workspace) => Workspace): Promise<unknown>;
    subscribe(listener: () => void): () => void;
  };
  places: {
    points(): Promise<Record<string, { latitude: number; longitude: number; radius: number }>>;
    setPoint(
      id: string,
      point: { latitude: number; longitude: number; radius: number },
    ): Promise<void>;
  };
  computers(): Promise<ApprovalKey[]>;
  post(body: { step: 'put' | 'drop'; box: string; sealed?: string }): Promise<unknown>;
  random(size: number): Uint8Array;
  visible(): boolean;
  now?: () => Date;
}

const consentKey = 'visits.consent';
const secretKey = 'visits.key';
const often = 60_000;
const rarely = 10 * 60_000;

export function createVisits({ now = () => new Date(), ...deps }: Deps) {
  const { platform, storage, secrets, store } = deps;
  let view: VisitsView = {
    available: !!platform,
    on: false,
    access: null,
    precise: true,
    visits: [],
    left: [],
    computers: [],
    offer: null,
  };
  const listeners = new Set<() => void>();
  let run: RunRoutines | undefined;
  /** Counts deletions, so a parcel made before one is not taken for current. */
  let revision = 0;

  const queue = () => {
    let last: Promise<unknown> = Promise.resolve();
    return <T>(work: () => Promise<T>): Promise<T> => {
      const next = last.then(work);
      last = next.catch(() => {});
      return next;
    };
  };
  const change = queue();
  const wire = queue();

  async function consents(): Promise<Consents> {
    const saved = await storage.read(consentKey);
    return { b: {}, drop: [], resend: [], ...(saved ? (JSON.parse(saved) as Consents) : {}) };
  }
  const keepConsents = (value: Consents) => storage.write({ [consentKey]: JSON.stringify(value) });
  const consent = (on: boolean): Consent => ({
    on,
    at: now().toISOString(),
    textVersion: visitTextVersion,
  });

  async function kept(since: string): Promise<Kept> {
    const saved = await platform!.vault.read();
    return saved
      ? (JSON.parse(saved) as Kept)
      : {
          data: noVisits(Date.parse(since)),
          routine: { state: null, day: '', offer: null },
          send: { day: '', hour: 0, sent: {} },
        };
  }
  const keep = (value: Kept) => platform!.vault.write(JSON.stringify(value));

  async function places(): Promise<KnownPlace[]> {
    const points = await deps.places.points().catch(() => ({}) as Record<string, undefined>);
    return (store.view.workspace.places ?? []).map(({ id, name }) => ({
      id,
      name,
      point: points[id],
    }));
  }

  async function publish(data?: Kept, known?: KnownPlace[]): Promise<void> {
    const agreed = await consents();
    const on = !!agreed.a?.on;
    const status = on ? await platform!.recorder.status() : undefined;
    const names = new Map((known ?? []).map(({ id, name }) => [id, name]));
    view = {
      available: true,
      on,
      access: status?.access ?? null,
      precise: status?.precise ?? true,
      visits: (data?.data.visits ?? [])
        .map(({ id, place, at, from, to }) => ({
          id,
          ...(place ? { name: names.get(place) ?? '' } : { at: at! }),
          from,
          ...(to ? { to } : {}),
        }))
        .reverse(),
      left: (data?.data.left ?? []).map(({ place, at }) =>
        place ? { name: names.get(place) ?? '' } : { at: at! },
      ),
      computers: on
        ? (await deps.computers()).map(({ computer }) => ({
            ...computer,
            sending: !!agreed.b[computer.id]?.on,
          }))
        : [],
      offer: data?.routine.offer ?? null,
    };
    for (const listener of listeners) listener();
  }

  /** One change of what is kept, then the screens see it. */
  function edit(work: (data: Kept, known: KnownPlace[], agreed: Consents) => Promise<void> | void) {
    return change(async () => {
      const agreed = await consents();
      if (!agreed.a?.on) return publish();
      const data = await kept(agreed.a.at);
      const known = await places();
      const before = JSON.stringify(data);
      await work(data, known, agreed);
      if (JSON.stringify(data) !== before) await keep(data);
      await publish(data, await places());
    });
  }

  /** Something was deleted, so every computer gets the log anew. */
  async function erased(data: Kept): Promise<void> {
    revision++;
    data.routine.offer = null;
    const agreed = await consents();
    agreed.resend = Object.keys(agreed.b).filter((id) => agreed.b[id]!.on);
    await keepConsents(agreed);
  }

  /** Takes in what iOS sealed since the last time. */
  async function drain(data: Kept, known: KnownPlace[]): Promise<void> {
    const secret = await secrets.get(secretKey);
    if (!secret) {
      await secrets.set(secretKey, await platform!.recorder.start());
      return;
    }
    await platform!.recorder.resume();
    const { visits, count } = await platform!.recorder.read(secret);
    if (!count) return;
    data.data = addVisits(data.data, visits, known);
    // Kept first, so a visit is not lost when the app is ended here.
    await keep(data);
    await platform!.recorder.consume(count);
  }

  const forget = (data: Kept) => {
    const ready = store.view.status === 'ready';
    const ids = ready
      ? new Set((store.view.workspace.places ?? []).map(({ id }) => id))
      : undefined;
    const before = data.data;
    data.data = pruneVisits(before, today(now()), ids);
    return before.visits.some((visit) => visit.place && ids && !ids.has(visit.place));
  };

  /** A computer whose pairing is gone or new no longer reads the old row. */
  async function pairings(): Promise<void> {
    const agreed = await consents();
    const keys = await deps.computers();
    let changed = false;
    for (const [id, entry] of Object.entries(agreed.b)) {
      if (!entry.on) continue;
      const key = keys.find(({ computer }) => computer.id === id);
      const box = key && (await visitKeys(key.secret, id)).box;
      if (box === entry.box) continue;
      changed = true;
      agreed.drop.push(entry.box);
      if (box) {
        agreed.b[id] = { ...entry, box };
        agreed.resend = [...new Set([...agreed.resend, id])];
      } else agreed.b[id] = { ...consent(false), box: entry.box };
    }
    if (changed) await keepConsents(agreed);
  }

  async function update(mutate: (agreed: Consents) => void): Promise<void> {
    await change(async () => {
      const agreed = await consents();
      mutate(agreed);
      await keepConsents(agreed);
    });
  }

  /** What has to reach the service: rows to drop, and parcels that are due. */
  function flush(): Promise<void> {
    return wire(async () => {
      for (const box of (await consents()).drop) {
        await deps.post({ step: 'drop', box });
        await update((agreed) => {
          agreed.drop = agreed.drop.filter((other) => other !== box);
        });
      }
      if (!platform) return;
      const agreed = await consents();
      if (!agreed.a?.on) return;
      for (const [id, entry] of Object.entries(agreed.b)) {
        if (!entry.on) continue;
        const day = today(now());
        const made = revision;
        const parcel = await change(async () => {
          const current = await consents();
          if (!current.a?.on || !current.b[id]?.on) return;
          const data = await kept(current.a.at);
          if (data.send.day !== day) {
            data.send = { ...data.send, day, hour: deps.random(1)[0]! % 24 };
            await keep(data);
          }
          const due = data.send.sent[entry.box] !== day && now().getHours() >= data.send.hour;
          if (!due && !current.resend.includes(id)) return;
          forget(data);
          return parcelLog(data.data, await places(), now());
        });
        if (!parcel) continue;
        const key = (await deps.computers()).find(({ computer }) => computer.id === id);
        if (!key) continue;
        const { box, seal } = await visitKeys(key.secret, id);
        if (box !== entry.box) continue;
        await deps.post({ step: 'put', box, sealed: await seal(parcel) });
        await change(async () => {
          const current = await consents();
          if (!current.a?.on) return;
          const data = await kept(current.a.at);
          data.send.sent[box] = day;
          await keep(data);
          if (made !== revision) return;
          current.resend = current.resend.filter((other) => other !== id);
          await keepConsents(current);
        });
      }
    }).catch(() => {});
  }

  async function suggest(): Promise<void> {
    if (!run) return;
    const ask = run;
    const request = await change(async () => {
      const agreed = await consents();
      if (!agreed.a?.on) return;
      const data = await kept(agreed.a.at);
      if (data.routine.day === today(now())) return;
      const signals = visitSignals(data.data, await places(), now());
      if (!signals.length) return;
      return {
        made: revision,
        body: {
          op: 'offer' as const,
          now: now().toISOString(),
          state: data.routine.state,
          signals,
        },
      };
    });
    if (!request) return;
    const reply = await ask(request.body);
    await edit((data) => {
      if (request.made !== revision) return;
      data.routine.state = reply.state;
      if (reply.offer) data.routine = { state: reply.state, day: today(now()), offer: reply.offer };
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  async function wait(): Promise<void> {
    clearTimeout(timer);
    const agreed = await consents();
    const pending = !!agreed.erase || agreed.drop.length > 0 || agreed.resend.length > 0;
    if (deps.visible() && (pending || agreed.a?.on))
      timer = setTimeout(() => void tick(), pending ? often : rarely);
  }

  /** Everything that is due. Safe to call at any time, also while the phone is locked. */
  async function tick(): Promise<void> {
    if (!platform || store.view.status !== 'ready') return;
    try {
      await change(wipe);
      let gone = false;
      await edit(async (data, known) => {
        await drain(data, known);
        gone = forget(data);
        if (gone) await erased(data);
      });
      await change(pairings);
      await flush();
      await suggest().catch(() => {});
      await change(async () => {
        const agreed = await consents();
        if (!agreed.a?.on) return publish();
        await publish(await kept(agreed.a.at), await places());
      });
    } catch {
      // A locked phone opens neither the keys nor the vault. The next time does it.
    }
    await wait().catch(() => {});
  }

  let listed = store.view.workspace.places;
  store.subscribe(() => {
    if (store.view.workspace.places === listed) return;
    listed = store.view.workspace.places;
    if (view.on) void tick();
  });

  /** Tried again until all of it is gone. */
  async function wipe(): Promise<void> {
    const agreed = await consents();
    if (!agreed.erase) return;
    await platform!.recorder.stop();
    await secrets.delete(secretKey);
    await platform!.vault.erase();
    await keepConsents({ ...agreed, erase: false });
  }

  async function stop(ids: readonly string[] | 'all'): Promise<void> {
    await update((agreed) => {
      for (const [id, entry] of Object.entries(agreed.b)) {
        if (!entry.on || (ids !== 'all' && !ids.includes(id))) continue;
        agreed.b[id] = { ...consent(false), box: entry.box };
        agreed.drop.push(entry.box);
        agreed.resend = agreed.resend.filter((other) => other !== id);
      }
    });
    await flush();
  }

  return {
    snapshot: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tick,
    /** The engine, while a page runs it. */
    setRunner(runner: RunRoutines | undefined): void {
      run = runner;
      if (runner) void suggest().catch(() => {});
    },
    /** Consent A. The system is asked afterwards, with `allow`. */
    async turnOn(): Promise<void> {
      if (!platform) return;
      await change(wipe);
      await update((agreed) => {
        agreed.a = consent(true);
      });
      await edit(async (data) => {
        await secrets.set(secretKey, await platform.recorder.start());
        await keep(data);
      });
    },
    async allow(): Promise<void> {
      await platform!.recorder.requestAlways();
      await tick();
    },
    async turnOff(): Promise<void> {
      if (!platform) return;
      revision++;
      await update((agreed) => {
        agreed.a = consent(false);
        agreed.erase = true;
      });
      await change(() => publish());
      await change(wipe).catch(() => {});
      await stop('all');
      await wait();
    },
    /** Consent B, for one computer. */
    async setSending(computer: string, on: boolean): Promise<void> {
      if (!on) await stop([computer]);
      else {
        const key = (await deps.computers()).find((entry) => entry.computer.id === computer);
        if (!key) return;
        const { box } = await visitKeys(key.secret, computer);
        await update((agreed) => {
          if (!agreed.a?.on) return;
          agreed.drop = agreed.drop.filter((other) => other !== box);
          agreed.b[computer] = { ...consent(true), box };
        });
      }
      await tick();
    },
    async deleteVisit(id: string): Promise<void> {
      await edit(async (data) => {
        data.data = deleteVisit(data.data, id);
        await erased(data);
      });
      await flush();
      await wait();
    },
    async leaveOut(id: string): Promise<void> {
      await edit(async (data) => {
        data.data = leaveOut(data.data, id);
        await erased(data);
      });
      await flush();
      await wait();
    },
    async noticeAgain(index: number): Promise<void> {
      await edit((data) => {
        data.data = noticeAgain(data.data, index);
      });
    },
    async deleteAll(): Promise<void> {
      await edit(async (data) => {
        // What the person told the phone not to notice stays that way.
        data.data = { ...noVisits(now().getTime()), left: data.data.left };
        data.routine = { state: null, day: data.routine.day, offer: null };
        await platform!.recorder.consume(Number.MAX_SAFE_INTEGER);
        await erased(data);
      });
      await flush();
      await wait();
    },
    /** The name syncs like any place. Its point, known only roughly, stays on this phone. */
    async name(id: string, name: string): Promise<void> {
      const spot = view.visits.find((visit) => visit.id === id)?.at;
      if (!spot) return;
      const wanted = name.replace(/\s+/g, ' ').trim().toLowerCase();
      let place = store.view.workspace.places?.find((p) => p.name.toLowerCase() === wanted)?.id;
      if (!place) {
        const made = newId();
        await store.update((workspace) => {
          const added = { id: made, name: '', createdAt: now().toISOString() };
          return renamePlace(
            { ...workspace, places: [...(workspace.places ?? []), added] },
            made,
            name,
          );
        });
        place = made;
      }
      if (!(await deps.places.points())[place])
        await deps.places.setPoint(place, {
          latitude: spot[0],
          longitude: spot[1],
          radius: spotRadius,
        });
      await edit((data) => {
        data.data = nameSpot(data.data, spot, place);
      });
      await tick();
    },
    async answerOffer(response: Response): Promise<void> {
      const { offer } = view;
      if (!offer || !run) return;
      const ask = run;
      await edit(async (data) => {
        const reply = await ask({
          op: 'answer',
          now: now().toISOString(),
          state: data.routine.state,
          offer,
          response,
        });
        data.routine = { ...data.routine, state: reply.state, offer: null };
      });
    },
    /** Before the pairing with a computer goes. */
    stopSending: (computer: string) => stop([computer]),
    /** While the sign-in still works. */
    leaving: () => stop('all'),
    /** Without a sign-in nothing can be dropped any more. The service ages the rows out. */
    async signedOut(): Promise<void> {
      await update((agreed) => {
        for (const [id, entry] of Object.entries(agreed.b))
          if (entry.on) agreed.b[id] = { ...consent(false), box: entry.box };
        agreed.drop = [];
        agreed.resend = [];
      });
      await tick();
    },
  };
}
export type Visits = ReturnType<typeof createVisits>;
