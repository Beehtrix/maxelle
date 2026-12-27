import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createRegistry } from '../providers/registry.js';
import { createOwnProviders, withoutThinking } from './own-providers.js';

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: { model?: string; messages?: { content: unknown }[]; [field: string]: unknown };
}
type Answer = (seen: Seen) => { status?: number; json?: unknown; stream?: object[] };

async function fake(t: TestContext, answer: Answer) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const asked = {
      path: req.url!,
      headers: req.headers,
      body: raw ? JSON.parse(raw) : {},
    } as Seen;
    seen.push(asked);
    const { status = 200, json, stream } = answer(asked);
    res.writeHead(status, { 'content-type': stream ? 'text/event-stream' : 'application/json' });
    if (!stream) return res.end(JSON.stringify(json ?? {}));
    for (const delta of stream)
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

async function setup(t: TestContext, reach?: () => typeof fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'maxelle-providers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const held = new Map<string, { url: string; value: string }>();
  const vault = {
    get: (id: string, url: string) => (held.get(id)?.url === url ? held.get(id)?.value : undefined),
    set: (id: string, url: string, value: string) => void held.set(id, { url, value }),
    delete: (id: string) => void held.delete(id),
  };
  const path = join(dir, 'providers.json');
  const own = createOwnProviders({ vault, path }, reach);
  const registry = createRegistry([], (id) => own.adapter(id));
  const ask = (provider: string, extra: object = {}, context: object = {}) =>
    registry.reply(
      { provider, model: 'small', messages: [{ role: 'user', content: 'Hi' }], ...extra },
      context,
    );
  return { path, own, ask };
}
const models = { json: { data: [{ id: 'small' }, { id: 'big' }, { id: 'text-embedding-x' }] } };

test('a provider is checked, kept in a readable file without its key, and answers', async (t) => {
  const server = await fake(t, ({ path, headers }) =>
    headers.authorization !== 'Bearer good-key'
      ? { status: 401 }
      : path === '/v1/models'
        ? models
        : { stream: [{ reasoning_content: 'Hm.' }, { content: 'Hel' }, { content: 'lo' }] },
  );
  const { path, own, ask } = await setup(t);
  const given = { name: 'LM Studio', url: server.url + '/' };
  await assert.rejects(own.save(given), /LM Studio asks for a key/);
  await assert.rejects(own.save({ ...given, key: 'bad-key' }), /did not accept this key/);
  assert.deepEqual(own.list(), { providers: [], broken: false });

  const saved = await own.save({ ...given, key: 'good-key' });
  assert.deepEqual(
    saved.models.map(({ id }) => id),
    ['big', 'small'],
  );
  const file = await readFile(path, 'utf8');
  assert.deepEqual(JSON.parse(file), {
    providers: [{ name: 'LM Studio', url: server.url, models: [] }],
  });
  assert.ok(!JSON.stringify([saved, own.list()]).includes('good-key'));

  const shown: string[] = [];
  const thought: string[] = [];
  const reply = await ask(
    'own-lm-studio',
    {},
    { onText: (text: string) => shown.push(text), onThought: (text: string) => thought.push(text) },
  );
  assert.deepEqual([reply.text, shown, thought], ['Hello', ['Hel', 'Hello'], ['Hm.']]);
  // Fields only OpenAI knows make other servers refuse.
  assert.deepEqual(Object.keys(server.seen.at(-1)!.body).sort(), ['messages', 'model', 'stream']);

  own.remove('own-lm-studio');
  await assert.rejects(ask('own-lm-studio'), /Unknown provider/);
});

test('an address changed in the file gets neither the key nor a message', async (t) => {
  const first = await fake(t, () => models);
  const second = await fake(t, () => models);
  const { path, own, ask } = await setup(t);
  await own.save({ name: 'Mine', url: first.url, key: 'secret-1' });
  await writeFile(
    path,
    JSON.stringify({
      providers: [{ name: 'Mine', url: second.url }, { name: 'By hand', url: first.url }, 'junk'],
    }),
  );
  assert.deepEqual(
    own.list().providers.map(({ id, ready }) => [id, ready]),
    [
      ['own-mine', false],
      ['own-by-hand', false],
    ],
  );
  await assert.rejects(ask('own-mine'), /Connect this provider in Settings first/);
  await assert.rejects(own.models('own-mine', AbortSignal.timeout(1000)), /Connect this provider/);
  assert.equal(second.seen.length, 0);
  await own.save({ name: 'Mine', url: second.url });
  assert.equal(second.seen[0]!.headers.authorization, undefined);
});

test('a broken file is left as it is', async (t) => {
  const server = await fake(t, () => models);
  const { path, own } = await setup(t);
  await writeFile(path, '{"providers":[');
  assert.deepEqual(own.list(), { providers: [], broken: true });
  await assert.rejects(own.save({ name: 'Mine', url: server.url }), /has a mistake in it/);
  assert.equal(await readFile(path, 'utf8'), '{"providers":[');
});

test('a server without a list of models is tried with the one that was named', async (t) => {
  const server = await fake(t, ({ path }) =>
    path === '/v1/models'
      ? { status: 404 }
      : { json: { choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' } }] } },
  );
  const { own } = await setup(t);
  await assert.rejects(own.save({ name: 'Bare', url: server.url }), /does not list models/);
  const { provider } = await own.save({ name: 'Bare', url: server.url, models: ['small'] });
  assert.deepEqual(provider.models, ['small']);
  const listed = await own.models('own-bare', AbortSignal.timeout(1000));
  assert.deepEqual(
    listed.map(({ id }) => id),
    ['small'],
  );
});

test('older pictures are left out for a model that refuses them, tools are called', async (t) => {
  let calls = 0;
  const server = await fake(t, ({ path, body }) => {
    if (path === '/v1/models') return models;
    if (JSON.stringify(body.messages).includes('image_url')) return { status: 400 };
    const say = (message: object) => ({
      json: { choices: [{ index: 0, message: { role: 'assistant', ...message } }] },
    });
    return body.tools && !calls++
      ? say({
          content: null,
          tool_calls: [
            { id: 'c', type: 'function', function: { name: 'look', arguments: '{"a":1}' } },
          ],
        })
      : say({ content: '<think>Easy.</think>\nDone' });
  });
  const { own, ask } = await setup(t);
  await own.save({ name: 'Mine', url: server.url });
  const images = [{ name: 'a.jpg', data: 'AAAA' }];
  const messages = [
    { role: 'user', content: 'Look', images },
    { role: 'assistant', content: 'Nice' },
    { role: 'user', content: 'And now?' },
  ];
  assert.equal((await ask('own-mine', { messages })).text, 'Done');
  await assert.rejects(ask('own-mine', { messages: messages.slice(0, 1) }), /cannot see pictures/);
  const used: unknown[] = [];
  const tools = {
    url: '',
    token: '',
    list: [{ name: 'look', description: '', inputSchema: {} }],
    call: async (...call: unknown[]) => (used.push(call), { text: 'seen' }),
  };
  assert.equal((await ask('own-mine', {}, { tools })).text, 'Done');
  assert.deepEqual(used, [['look', { a: 1 }]]);

  // A refusal in the middle of a task does not start the task again.
  const { own: seeing, ask: askSeeing } = await setup(t);
  let rounds = 0;
  const strict = await fake(t, ({ path }) => {
    if (path === '/v1/models') return models;
    if (rounds++) return { status: 400 };
    const call = { id: 'c', type: 'function', function: { name: 'look', arguments: '{}' } };
    const message = { role: 'assistant', content: null, tool_calls: [call] };
    return { json: { choices: [{ index: 0, message }] } };
  });
  await seeing.save({ name: 'Mine', url: strict.url });
  await assert.rejects(askSeeing('own-mine', { messages }, { tools }));
  assert.deepEqual([rounds, used.length], [2, 2]);
});

test('a cloud provider goes through the checked way out, and what it says stays inside', async (t) => {
  const asked: string[] = [];
  const { own } = await setup(t, () => async (url) => {
    asked.push(url as string);
    return new Response('{"error":"your key sk-123"}', { status: 500 });
  });
  await assert.rejects(own.save({ name: 'Far', url: 'https://api.example.com/v1', key: 'k-1' }), {
    message: 'Could not reach this address. Check it and your connection.',
  });
  assert.deepEqual(asked, ['https://api.example.com/v1/models']);
  await assert.rejects(own.save({ name: 'Near', url: 'http://10.0.0.2/v1' }), /starts with https/);
});

test('reasoning written into a reply is taken out', () => {
  assert.deepEqual(withoutThinking('<think>a'), { text: '', thought: 'a' });
  assert.deepEqual(withoutThinking('<think>a</think>\n\nb'), { text: 'b', thought: 'a' });
  assert.deepEqual(withoutThinking('b <think>'), { text: 'b <think>', thought: '' });
});
