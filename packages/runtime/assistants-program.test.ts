import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createAssistants } from './assistants.js';
import type { Programs } from './programs.js';

// Stands in for `agy acp`: what it is told goes to a file, the message says what to do.
const agy = `
const fs = require('node:fs');
const [log, state, ...args] = process.argv.slice(2);
const note = (value) => fs.appendFileSync(log, JSON.stringify(value) + '\\n');
const send = (value) => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
const say = (text) => send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
note({ args, cwd: process.cwd(), files: fs.readdirSync('.'), pid: process.pid });
let turns = 0;
let asking;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result, error } = JSON.parse(line);
  if (method === undefined) {
    note({ answer: result ?? error });
    if (id === 'p') { say('done'); send({ id: asking, result: { stopReason: 'end_turn' } }); }
    return;
  }
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
  if (method === 'session/new') {
    note({ session: params });
    return fs.existsSync(state) ? send({ id, result: { sessionId: 's' } }) : send({ id, error: { code: -32000, message: 'auth' } });
  }
  if (method === 'session/resume') {
    note({ resumed: params.sessionId });
    return send(fs.existsSync(state + '-lost') ? { id, error: { code: -32002, message: 'gone' } } : { id, result: {} });
  }
  const text = params.prompt[0].text;
  turns++;
  if (text === 'hang') return say('Started');
  if (text === 'garbage') return process.stdout.write('not JSON\\n{"id":\\n', () => process.exit(0));
  if (text === 'flood') return process.stdout.write('x'.repeat(5 * 1024 * 1024));
  if (text === 'permission') {
    asking = id;
    send({ id: 'f', method: 'fs/read_text_file', params: {} });
    return send({ id: 'p', method: 'session/request_permission', params: {} });
  }
  say('Turn ' + turns + ': ');
  say(text);
  send({ id, result: { stopReason: 'end_turn' } });
});`;

async function setup(t: TestContext, limits: { replyMs?: number; startMs?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'maxelle-agy-'));
  const script = join(root, 'agy.cjs');
  const log = join(root, 'log');
  const state = join(root, 'signed-in');
  await writeFile(script, agy);
  await writeFile(state, '');
  const programs: Programs = {
    find: (name) =>
      name === 'agy'
        ? { file: script, command: process.execPath, args: [script, log, state], env: {} }
        : undefined,
    inspect: () => assert.fail('Settings does not start it to look.'),
  };
  const vault = { get: () => undefined, set: () => assert.fail('No key.'), delete: () => {} };
  const assistants = createAssistants(
    { vault: vault as never, dataDir: root },
    { programs, ...limits },
  );
  t.after(async () => {
    assistants.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const noted = async () =>
    (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, never>);
  const row = async () => (await assistants.list()).find(({ id }) => id === 'antigravity');
  const ask = (text: string, stop = new AbortController().signal, conversation = 'room-1') =>
    assistants.reply('antigravity', { conversation, messages: [text] }, stop, () => {});
  return { assistants, noted, row, ask, state };
}

const gone = async (pid: number) => {
  for (let tries = 0; tries < 100; tries++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};
const pids = (noted: Record<string, unknown>[]) =>
  noted.flatMap(({ pid }) => (typeof pid === 'number' ? [pid] : []));

test('connecting asks nothing of the model and fails without a sign-in', async (t) => {
  const { assistants, noted, row, state, ask } = await setup(t);
  assert.deepEqual(await row(), { id: 'antigravity', address: '', connected: false, found: true });
  await assert.rejects(ask('Hello'), /Connect this assistant/);
  await rm(state);
  await assert.rejects(assistants.connect('antigravity', {}), {
    status: 403,
    message: 'Sign in to Antigravity first: run agy in a terminal.',
  });
  assert.equal((await row())?.connected, false);
  await writeFile(state, '');
  await assistants.connect('antigravity', {});
  assert.equal((await row())?.connected, true);
  const log = await noted();
  for (const pid of pids(log)) assert.ok(await gone(pid), 'It is still running.');
  const [first] = log as unknown as { args: string[]; cwd: string; files: string[] }[];
  assert.deepEqual(first!.args, [
    'acp',
    '--sandbox',
    '--disable-telemetry',
    '--include-default-customizations=false',
  ]);
  assert.deepEqual(first!.files, []);
  assert.ok(!existsSync(first!.cwd), 'Its folder is removed.');
});

test('one conversation keeps one session, and nothing it asks for is granted', async (t) => {
  const { assistants, noted, ask } = await setup(t);
  await assistants.connect('antigravity', {});
  assert.deepEqual(await ask('one'), { text: 'Turn 1: one' });
  assert.deepEqual(await ask('two'), { text: 'Turn 2: two' });
  assert.deepEqual(await ask('other', undefined, 'room-2'), { text: 'Turn 1: other' });
  assert.deepEqual(await ask('permission'), { text: 'done' });
  const log = await noted();
  assert.deepEqual(
    log.flatMap(({ answer }) => (answer ? [answer] : [])),
    [{ code: -32601, message: 'Not offered.' }, { outcome: { outcome: 'cancelled' } }],
  );
  assert.deepEqual(log.find(({ session }) => session)!.session as object, {
    cwd: (log[0] as unknown as { cwd: string }).cwd.replace(/^\/private/, ''),
    mcpServers: [],
  });
});

test('stopping ends the program and keeps what had arrived', async (t) => {
  const { assistants, noted, ask, state } = await setup(t);
  await assistants.connect('antigravity', {});
  const stop = new AbortController();
  const reply = assistants.reply(
    'antigravity',
    { conversation: 'room-1', messages: ['hang'] },
    stop.signal,
    () => stop.abort(),
  );
  assert.deepEqual(await reply, { text: 'Started', stopped: true });
  assert.ok(await gone(pids(await noted()).at(-1)!), 'It is still running.');
  assert.deepEqual(await ask('again'), { text: 'Turn 1: again' });
  const resumed = async () => (await noted()).flatMap(({ resumed }) => (resumed ? [resumed] : []));
  assert.deepEqual(await resumed(), ['s'], 'It goes on in the same session.');
  await writeFile(state + '-lost', '');
  assert.equal((await ask('hang', AbortSignal.timeout(500))).stopped, true);
  assert.deepEqual(await ask('anew'), { text: 'Turn 1: anew' });
  assert.deepEqual(await resumed(), ['s', 's'], 'A lost session is followed by a new one.');
  assistants.disconnect('antigravity');
  assert.ok(await gone(pids(await noted()).at(-1)!), 'Disconnecting leaves nothing running.');
});

test('one that hangs, ends early or never stops talking gives an error', async (t) => {
  const { assistants, noted, ask } = await setup(t, { replyMs: 1000 });
  await assistants.connect('antigravity', {});
  await assert.rejects(ask('hang'), { status: 504 });
  await assert.rejects(ask('garbage'), /stopped before it replied/);
  await assert.rejects(ask('flood'), /stopped before it replied/);
  for (const pid of pids(await noted())) assert.ok(await gone(pid), 'It is still running.');
});
