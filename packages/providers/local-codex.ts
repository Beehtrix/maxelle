import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ThreadEvent } from '@openai/codex-sdk';

import type { LocalProgram } from './agents.js';

export const codexTooOld = 'Update Codex on this computer, then try again.';

export interface LocalTurn {
  model: string;
  effort?: string | undefined;
  prompt: string;
  pictures: string[];
  /** A folder of this turn only, where Codex keeps its records. */
  root: string;
  work: string;
  signal: AbortSignal;
  search: boolean;
  tools?: { url: string; token: string; toolSeconds: number };
}

const maxLine = 4_000_000;
/** An older Codex may not know these. Without them it has nothing there to switch off. */
const optional = new Set([
  'features.view_image',
  'features.image_generation',
  'features.multi_agent',
  'features.goals',
  'features.memories',
  'features.hooks',
  'features.shell_snapshot',
]);

/** The SDK cannot leave the person's settings out, so the program is started here. */
function settings(program: LocalProgram, turn: LocalTurn): Map<string, unknown> {
  const home = program.env.CODEX_HOME ?? join(homedir(), '.codex');
  const all: [string, unknown][] = [
    ['approval_policy', 'never'],
    ['history.persistence', 'none'],
    ['sqlite_home', turn.root],
    ['log_dir', join(turn.root, 'log')],
    ['project_doc_max_bytes', 0],
    ['skills.include_instructions', false],
    ['features.shell_tool', false],
    ['features.unified_exec', false],
    ['features.apps', false],
    ['features.plugins', false],
    ...[...optional].map((name): [string, unknown] => [name, false]),
    ['web_search', turn.search ? 'live' : 'disabled'],
  ];
  if (turn.effort) all.push(['model_reasoning_effort', turn.effort]);
  // Without its own file Codex keeps the sign-in in the credential store, which its settings name.
  if (!existsSync(join(home, 'auth.json'))) all.push(['cli_auth_credentials_store', 'keyring']);
  if (turn.tools)
    all.push(
      ['mcp_servers.maxelle.url', turn.tools.url],
      ['mcp_servers.maxelle.bearer_token_env_var', 'MAXELLE_TOOLS_TOKEN'],
      ['mcp_servers.maxelle.tool_timeout_sec', turn.tools.toolSeconds],
      ['mcp_servers.maxelle.default_tools_approval_mode', 'approve'],
      ['mcp_servers.maxelle.required', true],
    );
  return new Map(all);
}

async function* run(
  program: LocalProgram,
  turn: LocalTurn,
  config: ReadonlyMap<string, unknown>,
): AsyncGenerator<ThreadEvent> {
  const args = [
    ...program.args,
    'exec',
    '--json',
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--cd',
    turn.work,
    '--model',
    turn.model,
    // A JSON string, number or boolean reads the same in TOML.
    ...[...config].flatMap(([key, value]) => ['-c', `${key}=${JSON.stringify(value)}`]),
    ...turn.pictures.map((path) => '--image=' + path),
    '-',
  ];
  turn.signal.throwIfAborted();
  const child = spawn(program.command, args, {
    env: { ...program.env, ...(turn.tools ? { MAXELLE_TOOLS_TOKEN: turn.tools.token } : {}) },
    stdio: 'pipe',
    windowsHide: true,
  });
  let kill: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    child.kill();
    kill ??= setTimeout(() => (child.kill('SIGKILL'), child.stdout.destroy()), 2000);
  };
  turn.signal.addEventListener('abort', stop, { once: true });
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    said = (said + chunk).slice(-8000);
  });
  const exit = new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(null)).on('exit', resolve);
  });
  child.stdin.on('error', () => {});
  child.stdin.end(turn.prompt);
  try {
    let rest = '';
    for await (const chunk of child.stdout.setEncoding('utf8')) {
      rest += chunk;
      if (rest.length > maxLine) throw new Error('Codex said more than can be read.');
      const lines = rest.split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof event === 'object' && event !== null && 'type' in event)
          yield event as ThreadEvent;
      }
    }
    const code = await exit;
    turn.signal.throwIfAborted();
    if (code !== 0) throw new Error('Codex did not finish this turn. ' + said);
  } catch (error) {
    turn.signal.throwIfAborted();
    throw error;
  } finally {
    turn.signal.removeEventListener('abort', stop);
    stop();
    void exit.then(() => clearTimeout(kill));
  }
}

/** The events of one turn of the person's own Codex, without their settings, rules and servers. */
export async function* localCodex(
  program: LocalProgram,
  turn: LocalTurn,
): AsyncGenerator<ThreadEvent> {
  const config = settings(program, turn);
  for (;;) {
    try {
      yield* run(program, turn, config);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const unknown = /unknown configuration field `([\w.]+)`/.exec(message)?.[1];
      if (!unknown) throw error;
      if (!optional.has(unknown) || !config.delete(unknown)) throw new Error(codexTooOld);
    }
  }
}
