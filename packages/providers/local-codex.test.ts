import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { claudeAdapter, codexAdapter, type SignedInProfiles } from './agents.js';

// Stands in for `codex exec`: what it was started with goes to a file, the prompt says what to do.
const script = `
const fs = require('node:fs');
const [log, ...args] = process.argv.slice(2);
let prompt = '';
process.stdin.on('data', (chunk) => (prompt += chunk)).on('end', () => {
  fs.appendFileSync(log, JSON.stringify({ args, prompt, token: process.env.MAXELLE_TOOLS_TOKEN, pid: process.pid }) + '\\n');
  const say = (value) => console.log(JSON.stringify(value));
  if (prompt.includes('hang')) return setInterval(() => {}, 1000);
  if (prompt.includes('garbage')) return console.log('not JSON\\n{"half":');
  if (prompt.includes('limit')) return say({ type: 'turn.failed', error: { message: 'usage limit, try again at 5 PM.' } });
  const unknown = prompt.includes('older') ? 'features.view_image' : prompt.includes('ancient') ? 'features.shell_tool' : '';
  if (unknown && args.some((arg) => arg.startsWith(unknown + '=')))
    return process.stderr.write('unknown configuration field \`' + unknown + '\` for -c/--config', () => process.exit(1));
  say({ type: 'item.completed', item: { type: 'agent_message', text: 'From your Codex' } });
});`;

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'maxelle-codex-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'codex.cjs');
  const log = join(root, 'log');
  await writeFile(file, script);
  const never = () => assert.fail('The profile of Maxelle was used.');
  const profiles: SignedInProfiles = {
    profile: never,
    withCodex: never,
    environment: never,
    codexStore: 'keyring',
    program: async () => ({
      file,
      command: process.execPath,
      args: [file, log],
      env: { CODEX_HOME: root },
    }),
  };
  const adapter = codexAdapter(never, profiles);
  const ask = (content: string, signal = AbortSignal.timeout(20_000), tools = false) =>
    adapter.generate(
      { provider: 'codex-sdk', model: 'small', messages: [{ role: 'user', content }] },
      {
        apiKey: 'sk-saved-key',
        signal,
        ...(tools
          ? {
              tools: {
                url: 'http://127.0.0.1:1/mcp',
                token: 'turn-token',
                list: [{ name: 'a', description: '', inputSchema: {} }],
                call: never,
              },
            }
          : {}),
      },
    );
  const started = async () =>
    (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as { args: string[]; prompt: string; token?: string; pid: number },
      );
  return { ask, started };
}

test('a turn of the own Codex leaves out the settings, rules and servers of the person', async (t) => {
  const { ask, started } = await setup(t);
  assert.equal(await ask('Hello', undefined, true), 'From your Codex');
  const { args, prompt, token } = (await started())[0]!;
  for (const flag of ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', 'read-only'])
    assert.ok(args.includes(flag), flag);
  for (const setting of [
    'features.shell_tool=false',
    'features.plugins=false',
    'features.apps=false',
    'history.persistence="none"',
    'mcp_servers.maxelle.url="http://127.0.0.1:1/mcp"',
    'cli_auth_credentials_store="keyring"',
  ])
    assert.ok(args.includes(setting), setting);
  assert.match(prompt, /Hello/);
  assert.equal(token, 'turn-token');
  assert.ok(!args.join(' ').includes('turn-token'), 'The token is not on the command line.');
  assert.ok(!args.join(' ').includes('sk-saved-key'));
});

test('an older Codex that lacks an optional setting still answers', async (t) => {
  const { ask, started } = await setup(t);
  assert.equal(await ask('older'), 'From your Codex');
  assert.equal((await started()).length, 2);
  await assert.rejects(ask('ancient'), /Update Codex on this computer/);
});

test('a Codex that hangs is stopped, and nonsense or a spent limit gives no reply', async (t) => {
  const { ask, started } = await setup(t);
  await assert.rejects(ask('hang', AbortSignal.timeout(1000)), { name: 'TimeoutError' });
  const { pid } = (await started())[0]!;
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.throws(() => process.kill(pid, 0), 'It is still running.');
  assert.equal(await ask('garbage'), '');
  await assert.rejects(ask('limit'), { status: 429 });
});

test('a turn of the own Claude Code loads nothing of the person and saves nothing', async () => {
  let options: Record<string, unknown> = {};
  const never = () => assert.fail('The profile of Maxelle was used.');
  const adapter = claudeAdapter(
    async () => ({
      query: (request) => {
        options = request.options as Record<string, unknown>;
        return (async function* () {
          yield {
            type: 'result' as const,
            subtype: 'success' as const,
            is_error: false,
            result: 'ok',
          };
        })();
      },
    }),
    {
      profile: never,
      withCodex: never,
      environment: never,
      codexStore: 'keyring',
      program: async () => ({
        file: '/own/claude',
        command: '/own/claude',
        args: [],
        env: { PATH: '/own' },
      }),
    },
  );
  const reply = await adapter.generate(
    { provider: 'claude-sdk', model: 'sonnet', messages: [{ role: 'user', content: 'Hi' }] },
    { apiKey: 'sk-saved', signal: AbortSignal.timeout(5000) },
  );
  assert.equal(reply, 'ok');
  assert.equal(options.pathToClaudeCodeExecutable, '/own/claude');
  assert.deepEqual(
    [options.settingSources, options.skills, options.strictMcpConfig, options.persistSession],
    [[], [], true, false],
  );
  assert.equal(options.extraArgs, undefined, 'Never --bare, which drops the sign-in.');
  assert.deepEqual(options.env, {
    PATH: '/own',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  });
});
