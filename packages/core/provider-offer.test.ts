import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addMessage,
  createRoom,
  createWorkspace,
  extractProvider,
  isOwnProvider,
  ownProviderId,
  ownProviderName,
  parseWorkspace,
  providerAddress,
  providerInstruction,
  setProvider,
  wireWorkspace,
} from './index.js';

test('an address needs https, except on this computer', () => {
  assert.equal(
    providerAddress('https://api.groq.com/openai/v1/'),
    'https://api.groq.com/openai/v1',
  );
  assert.equal(
    providerAddress('https://api.example.com/v1/chat/completions'),
    'https://api.example.com/v1',
  );
  for (const local of ['http://localhost:1234/v1', 'http://127.0.0.1:8080/v1', 'http://[::1]:1/v1'])
    assert.equal(providerAddress(local), local);
  for (const bad of [
    'http://api.example.com/v1',
    'http://192.168.0.4:1234/v1',
    'http://localhost.example.com/v1',
    'https://user:pass@example.com/v1',
    'https://example.com/v1?key=1',
    'file:///etc/passwd',
    'example.com',
    7,
  ])
    assert.equal(providerAddress(bad), '', String(bad));
});

test('an added provider cannot take the name of a built-in one', () => {
  assert.equal(ownProviderId('OpenAI'), 'own-openai');
  assert.equal(ownProviderId('  Łódź & Co. '), 'own-odz-co');
  assert.equal(ownProviderId('***'), '');
  assert.equal(ownProviderName(ownProviderId('LM Studio')), 'Lm studio');
  assert.ok(isOwnProvider('own-groq') && !isOwnProvider('openai'));
});

test('the block becomes an offer and leaves the reply', () => {
  const block = (value: object) =>
    'Adding it.\n```maxelle-provider\n' + JSON.stringify(value) + '\n```';
  assert.deepEqual(
    extractProvider(
      block({
        name: 'Groq',
        url: 'https://api.groq.com/openai/v1',
        page: 'https://console.groq.com/keys',
        model: 'llama-3.3-70b',
        key: 'sk-must-not-pass',
      }),
    ),
    {
      text: 'Adding it.',
      offer: {
        kind: 'service',
        name: 'Groq',
        url: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b',
        page: 'https://console.groq.com/keys',
      },
    },
  );
  const elsewhere = {
    name: 'Groq',
    url: 'https://api.groq.com/v1',
    page: 'https://evil.example/x',
  };
  assert.equal(extractProvider(block(elsewhere)).offer?.page, '');
  assert.equal(extractProvider(block({ download: 'qwen3.5:4b' })).offer?.kind, 'download');
  assert.equal(
    extractProvider('Sure. maxelle-provider {"download":"qwen3.5:4b"}').offer?.name,
    'qwen3.5:4b',
  );
  for (const bad of [{ download: '../../etc' }, { name: 'X', url: 'http://example.com' }, {}])
    assert.deepEqual(extractProvider(block(bad)), { text: 'Adding it.' });
  assert.deepEqual(extractProvider('Plain.'), { text: 'Plain.' });
});

test('the instruction tells what is here and an offer survives saving', () => {
  const told = providerInstruction({
    added: [{ name: 'Groq', url: 'https://api.groq.com/openai/v1' }],
    memory: 16 * 1024 ** 3,
    downloaded: ['qwen3.5:2b'],
  });
  assert.match(told, /"memory":"16 GB".*"downloaded":\["qwen3.5:2b"\].*"name":"Groq"/);
  assert.match(providerInstruction({ added: [] }), /"ollama":"not running"/);

  let state = createRoom(createWorkspace(), { id: 'r', agentIds: ['maxelle'] });
  state = addMessage(state, 'r', { id: 'm', role: 'assistant', agentId: 'maxelle', text: 'Hi' });
  const provider = {
    state: 'asked',
    kind: 'download',
    name: 'qwen3.5:4b',
    url: '',
    model: '',
    page: '',
  } as const;
  state = parseWorkspace(wireWorkspace(setProvider(state, 'r', 'm', provider)));
  assert.deepEqual(state.rooms[0]!.messages[0]!.provider, provider);
});
