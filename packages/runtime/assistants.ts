import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '../integrations/errors.js';
import { isObject, type JsonObject } from '../integrations/contracts.js';
import type { Vault } from '../integrations/vault.js';
import {
  askAssistant,
  assistantAnswers,
  checkAssistant,
  localAddress,
} from '../providers/assistants/chat.js';
import { openAcp, type AcpSession } from '../providers/assistants/acp.js';
import {
  AssistantError,
  type AssistantDriver,
  type ProgramDriver,
} from '../providers/assistants/contract.js';
import { assistantDrivers } from '../providers/assistants/index.js';
import { otherAssistant } from '../providers/catalog.js';
import type { Programs } from './programs.js';

export interface AssistantStatus {
  id: string;
  /** Empty until the person connects it. */
  address: string;
  connected: boolean;
  reachable?: boolean;
  /** For one that runs as a program: whether it is on this computer. */
  found?: boolean;
}

const maxBytes = 160_000;
const vaultId = (id: string) => 'assistant:' + id;
/** Kept in place of an address for one that runs as a program. */
const asProgram = 'program';
const maxSessions = 4;
const maxThreads = 200;
interface Running {
  session: AcpSession;
  id: string;
  busy: boolean;
  timer?: ReturnType<typeof setTimeout>;
  drop(): void;
}

/** Connections to assistants on this computer. Keys live in the vault only. */
export function createAssistants(
  { vault, dataDir }: { vault: Vault; dataDir: string },
  {
    connectMs = 10_000,
    startMs = 60_000,
    replyMs = 180_000,
    idleMs = 15 * 60_000,
    programs,
  }: {
    connectMs?: number;
    startMs?: number;
    replyMs?: number;
    idleMs?: number;
    programs?: Programs;
  } = {},
) {
  const path = join(dataDir, 'assistants.json');
  function addresses(): Record<string, string> {
    try {
      const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
      return isObject(value) ? (value as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
  const keep = (value: Record<string, string>) =>
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  const driverOf = (id: string): AssistantDriver => {
    const driver = assistantDrivers.find((entry) => entry.id === id);
    if (!driver) throw new ApiError(404, 'Unknown assistant.');
    return driver;
  };
  const keyOf = (id: string, address: string) =>
    address ? vault.get(vaultId(id), address) : undefined;
  /** One running program for each conversation, the least recently used first. */
  const running = new Map<string, Running>();
  /** The last session of each conversation, so that a pause or a stop does not lose its thread. */
  const sessions = new Map<string, { id: string; session: string }>();
  function launchOf(driver: ProgramDriver) {
    const launch = programs?.find(driver.program);
    if (launch) return launch;
    throw new ApiError(424, `${otherAssistant(driver.id)!.name} was not found on this computer.`);
  }
  async function open(driver: ProgramDriver, signal: AbortSignal, earlier?: string) {
    const launch = launchOf(driver);
    // Empty, so nothing of the person's is in the folder it works in.
    const folder = await mkdtemp(join(tmpdir(), 'maxelle-assistant-'));
    const remove = () =>
      rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    try {
      const session = await openAcp(driver, launch, folder, signal, earlier);
      return { session, drop: () => (session.close(), void remove()) };
    } catch (error) {
      await remove();
      throw error;
    }
  }
  function forget(conversation: string) {
    const entry = running.get(conversation);
    if (!entry) return;
    running.delete(conversation);
    clearTimeout(entry.timer);
    entry.drop();
  }
  async function ask(
    driver: ProgramDriver,
    conversation: string,
    message: string,
    stop: AbortSignal,
    onText: (text: string) => void,
  ): Promise<string> {
    let entry = running.get(conversation);
    if (entry?.busy) throw new ApiError(409, 'It is still writing in this conversation.');
    if (entry && (!entry.session.alive || entry.id !== driver.id)) {
      forget(conversation);
      entry = undefined;
    }
    if (!entry) {
      const idle = [...running].find(([, other]) => !other.busy)?.[0];
      if (running.size >= maxSessions && idle !== undefined) forget(idle);
      if (running.size >= maxSessions)
        throw new ApiError(429, 'Too many conversations are running. Try again soon.');
      // Held before the program starts, so a second message cannot start a second one.
      const holder: Running = {
        session: { alive: true } as AcpSession,
        id: driver.id,
        busy: true,
        drop() {},
      };
      running.set(conversation, holder);
      try {
        const last = sessions.get(conversation);
        const opened = await open(
          driver,
          AbortSignal.any([stop, AbortSignal.timeout(startMs)]),
          last?.id === driver.id ? last.session : undefined,
        );
        if (running.get(conversation) !== holder) {
          opened.drop();
          throw new ApiError(409, 'This assistant was disconnected.');
        }
        Object.assign(holder, opened);
        sessions.delete(conversation);
        sessions.set(conversation, { id: driver.id, session: opened.session.id });
        if (sessions.size > maxThreads) sessions.delete(sessions.keys().next().value!);
      } catch (error) {
        if (running.get(conversation) === holder) running.delete(conversation);
        throw error;
      }
      entry = holder;
    }
    clearTimeout(entry.timer);
    entry.busy = true;
    running.delete(conversation);
    running.set(conversation, entry);
    try {
      return await entry.session.prompt(
        message,
        AbortSignal.any([stop, AbortSignal.timeout(replyMs)]),
        onText,
      );
    } finally {
      entry.busy = false;
      // Disconnecting may have dropped it, and another may hold its place.
      if (running.get(conversation) !== entry) entry.drop();
      else if (!entry.session.alive) forget(conversation);
      else {
        entry.timer = setTimeout(() => forget(conversation), idleMs);
        entry.timer.unref();
      }
    }
  }
  async function guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AssistantError) throw new ApiError(error.status, error.message);
      if (error instanceof Error && error.name === 'TimeoutError')
        throw new ApiError(504, 'The assistant took too long.');
      throw error;
    }
  }
  return {
    list(): Promise<AssistantStatus[]> {
      const known = addresses();
      return Promise.all(
        assistantDrivers.map(async ({ id, program }) => {
          if (program) {
            const found = !!programs?.find(program);
            const connected = known[id] === asProgram;
            return {
              id,
              address: '',
              connected,
              found,
              ...(connected ? { reachable: found } : {}),
            };
          }
          const address = known[id] ?? '';
          const connected = keyOf(id, address) !== undefined;
          return {
            id,
            address,
            connected,
            ...(connected ? { reachable: await assistantAnswers(address) } : {}),
          };
        }),
      );
    },
    connect(id: string, input: JsonObject): Promise<void> {
      const driver = driverOf(id);
      return guard(async () => {
        if (driver.program) {
          // Starting a conversation asks nothing of the model and fails without a sign-in.
          (await open(driver, AbortSignal.timeout(startMs))).drop();
          keep({ ...addresses(), [id]: asProgram });
          return;
        }
        const address = localAddress(input.address);
        const key = input.key === '' ? keyOf(id, address) : input.key;
        // A header value: printable characters only.
        if (typeof key !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(key))
          throw new ApiError(400, 'Enter the key, without spaces.');
        await checkAssistant({ driver, address, key, signal: AbortSignal.timeout(connectMs) });
        vault.set(vaultId(id), address, key);
        keep({ ...addresses(), [id]: address });
      });
    },
    disconnect(id: string): void {
      driverOf(id);
      for (const [conversation, entry] of running) if (entry.id === id) forget(conversation);
      for (const [conversation, last] of sessions)
        if (last.id === id) sessions.delete(conversation);
      vault.delete(vaultId(id));
      const known = addresses();
      delete known[id];
      keep(known);
    },
    /** A reply the person stops keeps what had arrived. */
    async reply(
      id: string,
      input: JsonObject,
      stop: AbortSignal,
      onText: (text: string) => void,
    ): Promise<{ text: string; stopped?: true }> {
      const driver = driverOf(id);
      const { conversation, messages } = input;
      if (typeof conversation !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(conversation))
        throw new ApiError(400, 'Invalid conversation.');
      const said: unknown[] = Array.isArray(messages) ? messages : [];
      if (
        !said.length ||
        said.length > 32 ||
        !said.every((entry): entry is string => typeof entry === 'string' && !!entry.trim())
      )
        throw new ApiError(400, 'There is nothing to send.');
      const message = said.join('\n\n');
      if (Buffer.byteLength(message) > maxBytes)
        throw new ApiError(400, 'Conversation exceeds the context limit.');
      const address = addresses()[id] ?? '';
      const key = driver.program ? undefined : keyOf(id, address);
      if (driver.program ? address !== asProgram : key === undefined)
        throw new ApiError(400, 'Connect this assistant in Settings first.');
      let text = '';
      const grown = (next: string) => onText((text = next));
      return guard(async () => {
        try {
          const whole = driver.program
            ? await ask(driver, conversation, message, stop, grown)
            : await askAssistant(
                {
                  driver,
                  address,
                  key: key!,
                  signal: AbortSignal.any([stop, AbortSignal.timeout(replyMs)]),
                },
                'maxelle-' + conversation,
                message,
                grown,
              );
          return { text: whole };
        } catch (error) {
          if (stop.aborted) return { text, stopped: true as const };
          throw error;
        }
      });
    },
    close(): void {
      for (const conversation of [...running.keys()]) forget(conversation);
    },
  };
}
export type Assistants = ReturnType<typeof createAssistants>;
