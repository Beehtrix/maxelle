import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import type { LocalProgram } from '../providers/agents.js';
import { accountEnvironment } from './accounts.js';

export type ProgramName = 'codex' | 'agy' | 'claude';
export interface ProgramState {
  found: boolean;
  version: string;
  /** Antigravity only says so when it is asked to work. */
  signedIn: boolean;
  /** Signed in with a ChatGPT or Claude plan. */
  plan: boolean;
  /** Claude Code signed in with a key billed to the API account. */
  billed: boolean;
}
export interface Programs {
  find(name: ProgramName): LocalProgram | undefined;
  inspect(name: ProgramName, fresh?: boolean): Promise<ProgramState>;
}

const npmScripts: Partial<Record<ProgramName, string[]>> = {
  codex: ['@openai/codex/bin/codex.js'],
  claude: ['@anthropic-ai/claude-code/bin/claude.exe', '@anthropic-ai/claude-code/cli.js'],
};
/** The person's own choice of profile folder, which their terminal would use too. */
const homes: Partial<Record<ProgramName, string>> = {
  codex: 'CODEX_HOME',
  claude: 'CLAUDE_CONFIG_DIR',
};

/** An app started from the Finder or the Start menu gets a PATH with little in it. */
function usualFolders(): string[] {
  const home = homedir();
  const shared = [join(home, '.local', 'bin'), join(home, '.codex', 'bin')];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
    return [
      ...shared,
      join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'),
      join(local, 'agy', 'bin'),
      ...['codex', 'agy', 'claude'].map((name) => join(local, 'Programs', name)),
    ];
  }
  return [
    ...shared,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.npm-global', 'bin'),
    join(home, '.npm-packages', 'bin'),
    join(home, '.claude', 'local'),
  ];
}

function usable(path: string): string | undefined {
  try {
    const file = realpathSync(path);
    if (!statSync(file).isFile()) return undefined;
    if (process.platform !== 'win32' && !/\.[cm]?js$/.test(file)) accessSync(file, constants.X_OK);
    return file;
  } catch {
    return undefined;
  }
}

interface Answer {
  ok: boolean;
  text: string;
}
function ask(program: LocalProgram, args: string[], limit: number): Promise<Answer> {
  return new Promise((resolve) => {
    const child = spawn(program.command, [...program.args, ...args], {
      env: program.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let text = '';
    const add = (chunk: string) => {
      if (text.length < 20_000) text += chunk;
    };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      // A child of its own could keep the pipes open long after the program is gone.
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ ok, text });
    };
    const timer = setTimeout(() => (child.kill('SIGKILL'), done(false)), limit);
    child.on('error', () => done(false)).on('close', (code) => done(code === 0));
  });
}

/** Looks for fixed names only. Nothing a program says leaves this file, only what is read from it. */
export function createPrograms({
  folders,
  limit = 10_000,
}: { folders?: readonly string[]; limit?: number } = {}): Programs {
  const only = folders ?? process.env.MAXELLE_PROGRAMS_DIR?.split(delimiter);
  const known = new Map<ProgramName, { at: number; state: Promise<ProgramState> }>();

  function find(name: ProgramName): LocalProgram | undefined {
    const places = only ?? [
      ...(process.env.PATH ?? process.env.Path ?? '').split(delimiter),
      ...usualFolders(),
    ];
    for (const folder of places) {
      if (!isAbsolute(folder)) continue;
      const candidates =
        process.platform === 'win32'
          ? [
              join(folder, name + '.exe'),
              ...(npmScripts[name] ?? []).map((script) => join(folder, 'node_modules', script)),
            ]
          : [join(folder, name)];
      for (const path of candidates) {
        const file = usable(path);
        if (!file) continue;
        const script = /\.[cm]?js$/.test(file);
        const home = homes[name] && process.env[homes[name]];
        return {
          file,
          command: script ? process.execPath : file,
          args: script ? [file] : [],
          env: accountEnvironment({
            PATH: [dirname(path), dirname(process.execPath), process.env.PATH ?? ''].join(
              delimiter,
            ),
            ...(home ? { [homes[name]!]: home } : {}),
          }),
        };
      }
    }
    return undefined;
  }

  async function read(name: ProgramName): Promise<ProgramState> {
    const state = { found: false, version: '', signedIn: false, plan: false, billed: false };
    const program = find(name);
    if (!program) return state;
    state.found = true;
    const version = await ask(program, ['--version'], limit);
    state.version = /\d{1,5}(\.\d{1,5}){1,3}/.exec(version.text)?.[0] ?? '';
    if (name === 'codex') {
      const status = await ask(program, ['login', 'status'], limit);
      state.signedIn = status.ok && /logged in/i.test(status.text);
      state.plan = state.signedIn && /chatgpt/i.test(status.text);
    }
    if (name === 'claude') {
      const status = await ask(program, ['auth', 'status', '--json'], limit);
      let value: Record<string, unknown> = {};
      try {
        value = (JSON.parse(status.text) ?? {}) as Record<string, unknown>;
      } catch {
        /* Not signed in, as far as Maxelle can tell. */
      }
      state.signedIn = value.loggedIn === true;
      const own = state.signedIn && value.apiProvider === 'firstParty';
      state.plan = own && value.authMethod === 'claude.ai';
      // Only a key from signing in to the Console counts: a key from settings or the environment
      // would not reach a turn.
      state.billed =
        own && value.authMethod === 'api_key' && value.apiKeySource === '/login managed key';
    }
    return state;
  }

  return {
    find,
    inspect(name, fresh = false) {
      const last = known.get(name);
      if (!fresh && last && Date.now() - last.at < 30_000) return last.state;
      const state = read(name).catch(() => ({
        found: false,
        version: '',
        signedIn: false,
        plan: false,
        billed: false,
      }));
      known.set(name, { at: Date.now(), state });
      return state;
    },
  };
}
