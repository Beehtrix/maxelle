import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createPrograms } from './programs.js';

const posix = process.platform !== 'win32';

/** A folder with a fake program in it, named as the real one. Never the real one. */
async function fake(t: TestContext, name: string, script: string, mode = 0o755) {
  const root = await mkdtemp(join(tmpdir(), 'maxelle-programs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = await realpath(root);
  await writeFile(join(folder, name), `#!${process.execPath}\n${script}`);
  await chmod(join(folder, name), mode);
  return folder;
}
const answers = (says: Record<string, [number, string]>) => `
const says = ${JSON.stringify(says)};
const [code, text] = says[process.argv.slice(2).join(' ')] ?? [1, ''];
process.stderr.write(text, () => process.exit(code));`;
const nothing = { found: false, version: '', signedIn: false, plan: false, billed: false };

test(
  'only the fixed names are found, in folders written out in full',
  { skip: !posix },
  async (t) => {
    const folder = await fake(t, 'codex', '');
    assert.equal(createPrograms({ folders: [folder] }).find('codex')?.file, join(folder, 'codex'));
    assert.equal(createPrograms({ folders: ['.', 'bin'] }).find('codex'), undefined);
    assert.equal(createPrograms({ folders: [folder] }).find('agy'), undefined);
    const plain = await fake(t, 'agy', '', 0o644);
    assert.equal(createPrograms({ folders: [plain] }).find('agy'), undefined);
    await mkdir(join(plain, 'claude'));
    assert.equal(createPrograms({ folders: [plain] }).find('claude'), undefined);
    assert.deepEqual(await createPrograms({ folders: [] }).inspect('codex'), nothing);
  },
);

test(
  'Codex says whether it is signed in, and nothing it prints is kept',
  { skip: !posix },
  async (t) => {
    for (const [says, plan, signedIn] of [
      [[0, 'Logged in using ChatGPT'], true, true],
      [[0, 'Logged in using an API key - sk-proj-secret'], false, true],
      [[1, 'Not logged in'], false, false],
    ] as const) {
      const folder = await fake(
        t,
        'codex',
        answers({ '--version': [0, 'codex-cli 0.178.0'], 'login status': [...says] }),
      );
      const state = await createPrograms({ folders: [folder] }).inspect('codex');
      assert.deepEqual(state, { found: true, version: '0.178.0', signedIn, plan, billed: false });
    }
  },
);

test('only a Claude Code key of the API account counts', { skip: !posix }, async (t) => {
  const status = (value: object) =>
    JSON.stringify({ loggedIn: true, apiProvider: 'firstParty', ...value });
  const console = { authMethod: 'api_key', apiKeySource: '/login managed key' };
  for (const [text, billed, plan = false] of [
    [status(console), true],
    [status({ authMethod: 'claude.ai', email: 'secret@example.com' }), false, true],
    [status({ authMethod: 'oauth_token' }), false],
    [status({ authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' }), false],
    [status({ authMethod: 'api_key_helper', apiKeySource: 'apiKeyHelper' }), false],
    [status({ ...console, apiProvider: 'bedrock' }), false],
    ['not JSON', false],
    ['null', false],
  ] as const) {
    const folder = await fake(
      t,
      'claude',
      `process.argv[2] === 'auth' && process.stdout.write(${JSON.stringify(text)});`,
    );
    const state = await createPrograms({ folders: [folder] }).inspect('claude');
    assert.deepEqual([state.billed, state.plan], [billed, plan], text);
  }
});

test('a program that hangs is stopped and counts as signed out', { skip: !posix }, async (t) => {
  const folder = await fake(t, 'codex', 'setInterval(() => {}, 1000);');
  const state = await createPrograms({ folders: [folder], limit: 300 }).inspect('codex');
  assert.deepEqual(state, { ...nothing, found: true });
});
