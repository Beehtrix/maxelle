import { spawn } from 'node:child_process';
import { otherAssistant } from '../catalog.js';
import { AssistantError, maxReply, type ProgramDriver } from './contract.js';

const maxLine = 4 * 1024 * 1024;
const signedOutCode = -32000;

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
}
export interface AcpSession {
  readonly id: string;
  readonly alive: boolean;
  /** Resolves with the whole reply. Stopping ends the program, so nothing of it goes on. */
  prompt(text: string, signal: AbortSignal, onText: (text: string) => void): Promise<string>;
  close(): void;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/**
 * One program speaking the Agent Client Protocol over its pipes, with one session in it. Maxelle
 * gives it no files, terminal or tools, and grants nothing it asks for.
 */
export async function openAcp(
  driver: ProgramDriver,
  launch: Launch,
  cwd: string,
  signal: AbortSignal,
  earlier?: string,
): Promise<AcpSession> {
  const { name } = otherAssistant(driver.id)!;
  const group = process.platform !== 'win32';
  const child = spawn(launch.command, [...launch.args, ...driver.args], {
    cwd,
    env: launch.env,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    // Its own process group, so that what it started ends with it.
    detached: group,
  });
  type Waiter = { done(value: unknown): void; fail(error: Error): void };
  const waiting = new Map<number, Waiter>();
  let sequence = 0;
  let buffer = '';
  let over = false;
  let grow: ((chunk: string) => void) | undefined;

  const stopped = () => new AssistantError(503, `${name} stopped before it replied.`);
  const close = (reason: Error = stopped()) => {
    if (over) return;
    over = true;
    try {
      if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      /* It is gone already. */
    }
    child.stdout.destroy();
    child.stdin.destroy();
    for (const waiter of waiting.values()) waiter.fail(reason);
    waiting.clear();
  };
  const send = (message: Record<string, unknown>) => {
    if (child.stdin.writableLength > maxLine) return close();
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };

  function hear(message: Record<string, unknown>) {
    const { id, method } = message;
    if (typeof method === 'string') {
      if (id !== undefined) {
        if (method === 'session/request_permission')
          send({ id, result: { outcome: { outcome: 'cancelled' } } });
        else send({ id, error: { code: -32601, message: 'Not offered.' } });
        return;
      }
      const update = record(record(message.params).update);
      const content = record(update.content);
      if (update.sessionUpdate === 'agent_message_chunk' && typeof content.text === 'string')
        grow?.(content.text);
      return;
    }
    const waiter = typeof id === 'number' ? waiting.get(id) : undefined;
    if (!waiter) return;
    waiting.delete(id as number);
    if (!message.error) return waiter.done(message.result);
    waiter.fail(
      record(message.error).code === signedOutCode
        ? new AssistantError(403, `Sign in to ${name} first: run agy in a terminal.`)
        : new AssistantError(503, `${name} could not do that.`),
    );
  }

  child.on('error', () => close()).on('close', () => close());
  child.stdin.on('error', () => {});
  child.stdout.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > maxLine) return close();
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (over) return;
      try {
        hear(record(JSON.parse(line)));
      } catch {
        /* Not a message of the protocol. */
      }
    }
  });

  async function request(method: string, params: Record<string, unknown>, stop: AbortSignal) {
    const abort = () => close(stop.reason as Error);
    stop.addEventListener('abort', abort, { once: true });
    try {
      stop.throwIfAborted();
      if (over) throw stopped();
      return await new Promise<unknown>((done, fail) => {
        const id = ++sequence;
        waiting.set(id, { done, fail });
        send({ id, method, params });
      });
    } finally {
      stop.removeEventListener('abort', abort);
    }
  }

  let session: string;
  try {
    await request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      },
      signal,
    );
    const place = { cwd, mcpServers: [] };
    const resumed =
      earlier !== undefined &&
      (await request('session/resume', { sessionId: earlier, ...place }, signal).then(
        () => true,
        (error: unknown) => {
          if (over || (error instanceof AssistantError && error.status === 403)) throw error;
          return false;
        },
      ));
    const sessionId = resumed
      ? earlier
      : record(await request('session/new', place, signal)).sessionId;
    if (typeof sessionId !== 'string')
      throw new AssistantError(503, `${name} did not start a conversation.`);
    session = sessionId;
  } catch (error) {
    close();
    signal.throwIfAborted();
    throw error;
  }

  return {
    id: session,
    get alive() {
      return !over;
    },
    async prompt(text, stop, onText) {
      let reply = '';
      grow = (chunk) => {
        if (reply.length >= maxReply) return;
        reply = (reply + chunk).slice(0, maxReply);
        onText(reply);
      };
      try {
        await request(
          'session/prompt',
          { sessionId: session, prompt: [{ type: 'text', text }] },
          stop,
        );
      } finally {
        grow = undefined;
      }
      if (!reply.trim()) throw new AssistantError(502, `${name} returned an empty reply.`);
      return reply;
    },
    close: () => close(),
  };
}
