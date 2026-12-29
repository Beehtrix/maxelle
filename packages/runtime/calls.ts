import { randomUUID } from 'node:crypto';
import type { JsonObject } from '../integrations/contracts.js';
import { ApiError } from '../integrations/server.js';
import {
  geminiLive,
  ownCallMinutes,
  ownConnectionMinutes,
  renewSeconds,
  voiceSays,
  type VoiceEvent,
  type VoiceSession,
} from '../sync/voice.js';

/** Ask for the next token this long before the running one ends, when the service gives more time. */
const renewMs = (renewSeconds - 1) * 1000;
/** With no quiet moment the next connection takes over this long before the running one ends. */
const forceMs = 2000;

interface Granted {
  id: string;
  token: string;
  ms: number;
  left: number;
}

export interface LiveCallParts {
  /** The service of our account, which holds the minutes and gives the tokens. */
  service(body: object): Promise<unknown>;
  session?: (emit: (event: VoiceEvent) => void) => VoiceSession;
  /** The same for a call on the person's own key. */
  ownSession?: (emit: (event: VoiceEvent) => void) => VoiceSession;
  now?: () => number;
  /** A call the window stopped asking about is ended after this long. */
  idleMs?: number;
}

const word = (value: unknown, most: number): string => {
  if (typeof value !== 'string' || !value || value.length > most)
    throw new ApiError(400, 'This request is not valid.');
  return value;
};

/** What a call runs on: who gives it time, what it connects with and how it fails. */
interface Source {
  service(body: object): Promise<unknown>;
  session: (emit: (event: VoiceEvent) => void) => VoiceSession;
  offline: string;
}

/** Stands in for the service of our account: the time of a call on an own key is counted here. */
function ownTime(key: string, now: () => number): Source['service'] {
  const over = now() + ownCallMinutes * 60_000;
  const id = randomUUID();
  return async (body) => {
    const at = now();
    const ends = Math.min(over, at + ownConnectionMinutes * 60_000);
    const left = (over - ends) / 60_000;
    return (body as { do: string }).do === 'end'
      ? {}
      : ({ id, token: key, ms: Math.max(0, ends - at), left } satisfies Granted);
  };
}

/** The cloud voice of a call, held here so that the window never sees a token or a key. */
export function createLiveCalls({
  service,
  session = geminiLive,
  ownSession = (emit) => geminiLive(emit, { own: true }),
  now = Date.now,
  idleMs = 15_000,
}: LiveCallParts) {
  /** The next connection of a call, opened while the running one still serves. */
  interface Next {
    voice?: VoiceSession;
    events: VoiceEvent[];
    ends: number;
    left: number;
    say?: string;
    /** Asked for more time, not only for another voice. */
    late: boolean;
    /** Sound heard while no connection could take it. */
    buffer: string[];
    failed?: string;
  }
  let call:
    | {
        id: string;
        source: Source;
        voice: VoiceSession;
        events: VoiceEvent[];
        ends: number;
        left: number;
        /** No further time is to be had. */
        last: boolean;
        seen: number;
        watch: ReturnType<typeof setInterval>;
        next?: Next | undefined;
      }
    | undefined;

  async function close(): Promise<{ left?: number }> {
    const mine = call;
    if (!mine) return {};
    call = undefined;
    clearInterval(mine.watch);
    mine.voice.end();
    mine.next?.voice?.end();
    // Without an answer the service charges what it held.
    const answer = (await mine.source
      .service({ do: 'end', id: mine.id })
      .catch(() => undefined)) as { left?: number } | undefined;
    return answer?.left === undefined ? {} : { left: answer.left };
  }

  const sourceOf = (body: JsonObject): Source => {
    if (body.source === undefined || body.source === 'maxelle')
      return { service, session, offline: voiceSays.offline };
    if (body.source !== 'gemini') throw new ApiError(400, 'This request is not valid.');
    return {
      service: ownTime(word(body.apiKey, 500), now),
      session: ownSession,
      offline: voiceSays.ownOffline,
    };
  };
  /** Our own sentence about an own key is kept. Anything else is only a missing connection. */
  const failure = (error: unknown, { offline }: Source) => {
    const said = error instanceof Error ? error.message : '';
    const known: string[] = [voiceSays.ownKey, voiceSays.ownQuota];
    return new ApiError(502, known.includes(said) ? said : offline);
  };

  async function connect(
    source: Source,
    granted: Granted,
    body: JsonObject,
    events: VoiceEvent[],
  ): Promise<VoiceSession> {
    const voice = source.session((event) => void events.push(event));
    await voice.start(granted.token, {
      instruction: word(body.instruction, 60_000),
      voice: word(body.voice, 40),
    });
    return voice;
  }

  const own = (body: JsonObject) => {
    if (!call || body.id !== call.id) throw new ApiError(409, 'This call has ended.');
    call.seen = now();
    return call;
  };
  const state = (mine: NonNullable<typeof call>) => ({
    ms: Math.max(0, mine.ends - now()),
    left: mine.left,
  });

  function take(mine: NonNullable<typeof call>, next: Next & { voice: VoiceSession }): void {
    mine.voice.end();
    mine.voice = next.voice;
    mine.events = next.events;
    mine.last = next.late && next.ends <= mine.ends + 1000;
    mine.ends = next.ends;
    mine.left = next.left;
    mine.next = undefined;
    next.buffer.forEach((chunk) => mine.voice.audio(chunk));
    if (next.say) mine.voice.say(next.say);
  }

  const steps: Record<string, (body: JsonObject) => Promise<unknown>> = {
    async open(body) {
      word(body.instruction, 60_000);
      word(body.voice, 40);
      const source = sourceOf(body);
      await close();
      const granted = (await source.service({ do: 'start' })) as Granted;
      const events: VoiceEvent[] = [];
      let voice: VoiceSession;
      try {
        voice = await connect(source, granted, body, events);
      } catch (error) {
        await source.service({ do: 'end', id: granted.id }).catch(() => {});
        throw failure(error, source);
      }
      const watch = setInterval(() => {
        if (call && now() - call.seen > idleMs) void close();
      }, 2000);
      watch.unref();
      call = {
        id: granted.id,
        source,
        voice,
        events,
        ends: now() + granted.ms,
        left: granted.left,
        last: false,
        seen: now(),
        watch,
      };
      return { id: granted.id, ...state(call) };
    },
    async step(body) {
      const mine = own(body);
      const audio = typeof body.audio === 'string' && body.audio ? word(body.audio, 100_000) : '';
      if (audio && mine.next && mine.ends <= now()) {
        if (mine.next.buffer.length < 100) mine.next.buffer.push(audio);
      } else if (audio) mine.voice.audio(audio);
      if (body.pause === true) mine.voice.pause();
      if (body.say !== undefined) mine.voice.say(word(body.say, 4000));
      const answer = body.answer as JsonObject | undefined;
      if (answer)
        mine.voice.answer(word(answer.id, 200), word(answer.name, 64), word(answer.result, 8000));
      const events = mine.events.splice(0);
      const lost = events.some((event) => event.type === 'lost');
      let swapped = false;
      let failed: string | undefined;
      const next = mine.next;
      if (next?.failed) {
        failed = next.failed;
        if (next.late) mine.last = true;
        mine.next = undefined;
      } else if (next?.voice && (body.swap === true || lost || mine.ends - now() < forceMs)) {
        take(mine, { ...next, voice: next.voice });
        swapped = true;
      }
      const at = { ...state(mine), ...(swapped ? { swapped } : {}), ...(failed ? { failed } : {}) };
      const over = !mine.next && mine.ends <= now();
      // A connection that Google closed is no news while the next one is on its way.
      if (!over && (!lost || swapped || mine.next))
        return { events, ...at, renew: !mine.last && !mine.next && at.ms < renewMs };
      const closed = await close();
      return { events, ...at, ...closed, ended: over ? 'minutes' : 'lost' };
    },
    /** Opens the next connection: more time, or another agent and its voice. */
    async prepare(body) {
      const mine = own(body);
      word(body.instruction, 60_000);
      word(body.voice, 40);
      // A newer wish replaces the one on its way, as when another agent is addressed.
      mine.next?.voice?.end();
      const next: Next = {
        events: [],
        buffer: [],
        ends: 0,
        left: 0,
        late: mine.ends - now() < renewMs,
        ...(body.say === undefined ? {} : { say: word(body.say, 4000) }),
      };
      mine.next = next;
      void (async () => {
        const granted = (await mine.source.service({ do: 'token', id: mine.id })) as Granted;
        const ends = now() + granted.ms;
        const voice = await connect(mine.source, granted, body, next.events).catch((error) => {
          throw failure(error, mine.source);
        });
        if (call !== mine || mine.next !== next) return voice.end();
        next.ends = ends;
        next.left = granted.left;
        next.voice = voice;
      })().catch((error: unknown) => {
        next.failed = error instanceof ApiError ? error.message : mine.source.offline;
      });
      return state(mine);
    },
    async close(body) {
      return body.id === call?.id ? close() : {};
    },
  };

  return {
    act(body: JsonObject): Promise<unknown> {
      const step = String(body.do);
      if (!Object.hasOwn(steps, step)) throw new ApiError(404, 'Unknown local endpoint.');
      return steps[step]!(body);
    },
    close,
  };
}
