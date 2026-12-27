/** Model providers the person added. The list is a file they can read and edit, keys are not in it. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isLocalAddress, ownProviderId, providerAddress } from '../core/provider-offer.js';
import { isObject, type JsonObject } from '../integrations/contracts.js';
import { ApiError } from '../integrations/errors.js';
import { publicFetch } from '../integrations/mcp.js';
import type { Vault } from '../integrations/vault.js';
import { spoken, withTools } from '../providers/api.js';
import type { ModelOption } from '../providers/models.js';
import {
  picturesIn,
  withoutPictures,
  type ModelAdapter,
  type ModelMessage,
} from '../providers/registry.js';

interface Listed {
  id: string;
  name: string;
  url: string;
  /** Named by hand, for a server that does not list its models. */
  models: string[];
}
export interface OwnProvider extends Listed {
  /** The person agreed to this address. A line written into the file alone sends nothing. */
  ready: boolean;
}

const most = 40;
const modelName = /^[a-zA-Z0-9_.:/[\]-]{1,160}$/;
const notForChat = /embed|whisper|transcri|(?:^|[-/])tts|rerank|moderation|guard|diffusion/i;
const vaultId = (id: string) => 'provider:' + id;
const plainFetch: typeof fetch = (url, init) => fetch(url, { ...init, redirect: 'error' });

const names = (value: unknown): string[] => [
  ...new Set(
    (Array.isArray(value) ? (value as unknown[]) : [])
      .filter((name): name is string => typeof name === 'string' && modelName.test(name))
      .slice(0, 1000),
  ),
];
function listed(value: unknown): Listed | undefined {
  if (!isObject(value) || typeof value.name !== 'string') return undefined;
  const name = value.name.replace(/\s+/g, ' ').trim().slice(0, 40);
  const id = ownProviderId(name);
  const url = providerAddress(value.url);
  return id && url ? { id, name, url, models: names(value.models) } : undefined;
}

/** Some local models write their reasoning into the reply itself. */
export function withoutThinking(text: string): { text: string; thought: string } {
  const start = /^\s*<think>/.exec(text);
  if (!start) return { text, thought: '' };
  const end = text.indexOf('</think>');
  return end < 0
    ? { text: '', thought: text.slice(start[0].length) }
    : { text: text.slice(end + 8).trimStart(), thought: text.slice(start[0].length, end) };
}

export function createOwnProviders(
  { vault, path }: { vault: Vault; path: string },
  /** A cloud provider is reached by a checked public address only. */
  reach: (signal: AbortSignal) => typeof fetch = (signal) =>
    publicFetch(signal, () => {}) as typeof fetch,
) {
  function read(): { entries: Listed[]; broken: boolean } {
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return { entries: [], broken: false };
    }
    try {
      const value: unknown = JSON.parse(text);
      const given: unknown = isObject(value) ? value.providers : undefined;
      if (!Array.isArray(given)) return { entries: [], broken: true };
      const entries = new Map<string, Listed>();
      for (const entry of (given as unknown[]).slice(0, most)) {
        const found = listed(entry);
        if (found && !entries.has(found.id)) entries.set(found.id, found);
      }
      return { entries: [...entries.values()], broken: false };
    } catch {
      return { entries: [], broken: true };
    }
  }
  function write(entries: readonly Listed[]): void {
    mkdirSync(dirname(path), { recursive: true });
    const providers = entries.map(({ name, url, models }) => ({ name, url, models }));
    writeFileSync(path + '.new', JSON.stringify({ providers }, null, 2) + '\n', { mode: 0o600 });
    renameSync(path + '.new', path);
  }
  /** An empty key means the person agreed to an address that needs none. */
  const keyOf = ({ id, url }: Listed) => vault.get(vaultId(id), url)?.slice(1);
  const find = (id: string) => {
    const entry = read().entries.find((item) => item.id === id);
    if (!entry) throw new Error('Unknown provider.');
    const key = keyOf(entry);
    if (key === undefined) throw new Error(notAgreed);
    return { entry, key };
  };
  const sender = (url: string, signal: AbortSignal) =>
    isLocalAddress(url) ? plainFetch : reach(signal);

  async function client({ url }: Listed, key: string, signal: AbortSignal) {
    const { default: OpenAI } = await import('openai');
    return new OpenAI({
      apiKey: key || 'none',
      // Named here so that nothing from the environment goes along.
      organization: null,
      project: null,
      baseURL: url,
      fetch: sender(url, signal),
      maxRetries: 0,
    });
  }

  async function ask(entry: Listed, key: string, signal: AbortSignal): Promise<ModelOption[]> {
    const response = await sender(entry.url, signal)(entry.url + '/models', {
      signal,
      headers: { accept: 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error('refused'), { status: response.status });
    }
    const value: unknown = await response.json();
    const data: unknown = isObject(value) ? (value.data ?? value.models) : value;
    if (!Array.isArray(data)) throw Object.assign(new Error('refused'), { status: 404 });
    return names(data.map((model: unknown) => (isObject(model) ? (model.id ?? model.name) : model)))
      .filter((id) => !notForChat.test(id))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map(option);
  }
  const option = (id: string): ModelOption => ({
    id,
    name: id,
    description: '',
    isDefault: false,
    efforts: [],
  });
  const together = (found: readonly ModelOption[], named: readonly string[]) => [
    ...named.filter((id) => !found.some((model) => model.id === id)).map(option),
    ...found,
  ];

  /** Says in our own words what went wrong. What a server answers never leaves here. */
  async function check(entry: Listed, key: string): Promise<ModelOption[]> {
    const local = isLocalAddress(entry.url);
    const signal = AbortSignal.timeout(15_000);
    try {
      return together(await ask(entry, key, signal), entry.models);
    } catch (error) {
      const { status } = error as { status?: unknown };
      if (status === 401 || status === 403)
        throw new ApiError(
          403,
          key ? `${entry.name} did not accept this key.` : `${entry.name} asks for a key.`,
        );
      if (status === 404 || status === 405) {
        if (!entry.models.length)
          throw new ApiError(
            400,
            'This address does not list models. Check it, or name a model as well.',
          );
        return tried(entry, key, signal);
      }
      throw new ApiError(
        502,
        local
          ? 'Nothing answers at this address. Start the server on this computer and try again.'
          : 'Could not reach this address. Check it and your connection.',
      );
    }
  }
  /** Without a list, one short reply shows that the model is there. */
  async function tried(entry: Listed, key: string, signal: AbortSignal): Promise<ModelOption[]> {
    try {
      const api = await client(entry, key, signal);
      await api.chat.completions.create(
        { model: entry.models[0]!, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 },
        { signal },
      );
      return entry.models.map(option);
    } catch {
      throw new ApiError(400, `${entry.name} did not answer with this model and key.`);
    }
  }

  return {
    list(): { providers: OwnProvider[]; broken: boolean } {
      const { entries, broken } = read();
      return {
        broken,
        providers: entries.map((entry) => ({ ...entry, ready: keyOf(entry) !== undefined })),
      };
    },
    async save(input: JsonObject): Promise<{ provider: OwnProvider; models: ModelOption[] }> {
      const { key: given = '' } = input;
      const entry = listed(input);
      if (!entry)
        throw new ApiError(
          400,
          'Enter a name and an address that starts with https, or http for a server on this computer.',
        );
      if (typeof given !== 'string' || !/^[\x21-\x7e]{0,4096}$/.test(given))
        throw new ApiError(400, 'Enter the key, without spaces.');
      const { entries, broken } = read();
      if (broken)
        throw new ApiError(409, 'providers.json has a mistake in it. Correct or remove the file.');
      const before = entries.find(({ id }) => id === entry.id);
      if (!before && entries.length >= most)
        throw new ApiError(400, 'There are too many providers. Remove one first.');
      if (before) entry.models = [...new Set([...entry.models, ...before.models])];
      // A saved key goes on only to the address it was given for.
      const key = given || keyOf(entry) || '';
      const models = await check(entry, key);
      vault.set(vaultId(entry.id), entry.url, '=' + key);
      write(
        before ? entries.map((item) => (item.id === entry.id ? entry : item)) : [...entries, entry],
      );
      return { provider: { ...entry, ready: true }, models };
    },
    remove(id: string): void {
      const { entries, broken } = read();
      if (broken)
        throw new ApiError(409, 'providers.json has a mistake in it. Correct or remove the file.');
      vault.delete(vaultId(id));
      write(entries.filter((entry) => entry.id !== id));
    },
    async models(id: string, signal: AbortSignal): Promise<ModelOption[]> {
      const { entry, key } = find(id);
      try {
        return together(await ask(entry, key, signal), entry.models);
      } catch (error) {
        if (entry.models.length) return entry.models.map(option);
        throw error;
      }
    },
    adapter(id: string): ModelAdapter {
      return {
        id,
        async generate({ model, messages }, { signal, tools, onText, onThought }) {
          const { entry, key } = find(id);
          const api = await client(entry, key, signal);
          // A server on this computer has its own limits, and some refuse one above their context.
          const more = isLocalAddress(entry.url) ? {} : { max_tokens: 8192 };
          // A task that already did something must not start again.
          let acted = false;
          const watched = tools && {
            ...tools,
            call: (...call: Parameters<typeof tools.call>) => ((acted = true), tools.call(...call)),
          };
          const say = (said: readonly ModelMessage[]) =>
            watched
              ? withTools(api, model, said, more, watched, { signal, onThought })
              : spoken(api, model, said, more, {
                  signal,
                  onThought,
                  onText:
                    onText &&
                    ((grown) => {
                      const { text, thought } = withoutThinking(grown);
                      if (thought) onThought?.(thought);
                      if (text) onText(text);
                    }),
                });
          try {
            return withoutThinking(await say(messages)).text;
          } catch (error) {
            // Nobody says beforehand whether a model can see. Older pictures are left out then.
            const { status } = error as { status?: unknown };
            const refused = status === 400 || status === 422;
            if (!refused || acted || !picturesIn(messages).length) throw error;
            return withoutThinking(await say(withoutPictures(messages))).text;
          }
        },
      };
    },
  };
}
export const notAgreed = 'Connect this provider in Settings first.';
export type OwnProviders = ReturnType<typeof createOwnProviders>;
