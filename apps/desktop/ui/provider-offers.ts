/** Model providers and local models an agent was asked to add, and what became of them. */
import { addedProviders, type OwnProvider, type OwnProviderList } from './added-providers.js';
import { setProvider, type Message, type MessageProvider, type Workspace } from '@maxelle/core';
import type { ModelOption } from '../bridge/platform.js';
import type { LocalState } from './views/local-models.js';

export interface OfferProgress {
  busy: boolean;
  /** Why it did not work, in words for the person. */
  problem: string;
  /** Size of a download, once the library told it. */
  bytes?: number;
  models?: ModelOption[];
}
interface Host {
  request(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object): Promise<unknown>;
  commit(reduce: (state: Workspace) => Workspace): Promise<void>;
  changed(): void;
  local: { readonly view: LocalState | undefined; read(): Promise<LocalState> };
}
const nothing: OfferProgress = { busy: false, problem: '' };
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/ \(\d+\)$/, '');
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The same model with and without the tag that is meant when none is given. */
export const isDownloaded = (local: LocalState | undefined, name: string): string | undefined =>
  local?.ollama.models.find((model) => model.name === name || model.name === name + ':latest')
    ?.name;

export class ProviderOffers {
  readonly #host: Host;
  readonly #progress = new Map<string, OfferProgress>();
  #following = false;
  constructor(host: Host) {
    this.#host = host;
  }

  get local(): LocalState | undefined {
    return this.#host.local.view;
  }
  of(messageId: string): OfferProgress {
    return this.#progress.get(messageId) ?? nothing;
  }
  #set(id: string, change: Partial<OfferProgress>): void {
    this.#progress.set(id, { ...this.of(id), ...change });
    this.#host.changed();
  }

  async load(): Promise<void> {
    addedProviders.set((await this.#host.request('GET', '/v1/providers')) as OwnProviderList);
  }
  async save(given: {
    name: string;
    url: string;
    key: string;
    models: string[];
  }): Promise<{ provider: OwnProvider; models: ModelOption[] }> {
    const answer = await this.#host.request('POST', '/v1/providers', given);
    await this.load();
    return answer as { provider: OwnProvider; models: ModelOption[] };
  }
  async remove(id: string): Promise<void> {
    await this.#host.request('DELETE', '/v1/providers/' + id);
    await this.load();
  }

  async #tried(id: string, work: () => Promise<Partial<OfferProgress>>): Promise<boolean> {
    if (this.of(id).busy) return false;
    this.#set(id, { busy: true, problem: '' });
    try {
      this.#set(id, { ...(await work()), busy: false });
      return true;
    } catch (error) {
      this.#set(id, { busy: false, problem: words(error) });
      return false;
    }
  }
  #mark(roomId: string, message: Message, state: MessageProvider['state']): Promise<void> {
    const { id, provider } = message;
    return this.#host.commit((s) => setProvider(s, roomId, id, { ...provider!, state }));
  }

  /** Looks how large a model is, so the person knows before saying yes. */
  look(id: string, name: string): Promise<boolean> {
    return this.#tried(id, async () => {
      await this.#host.local.read();
      if (isDownloaded(this.local, name)) return {};
      const answer = await this.#host.request('POST', '/v1/local/ollama', {
        action: 'size',
        model: name,
      });
      return { bytes: Number((answer as { bytes?: unknown }).bytes) || 0 };
    });
  }
  decline = (roomId: string, message: Message) => this.#mark(roomId, message, 'declined');

  async connect(roomId: string, message: Message, form: HTMLFormElement): Promise<void> {
    const offer = message.provider!;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const key = text('key');
    // The key does not stay in the page while the connection is tested.
    const field = form.querySelector<HTMLInputElement>('input[name="key"]');
    if (field) field.value = '';
    const model = text('model');
    const done = await this.#tried(message.id, async () => {
      const { models } = await this.save({
        name: offer.name,
        url: text('url'),
        key,
        models: model ? [model] : [],
      });
      return { models };
    });
    if (done) await this.#mark(roomId, { ...message, provider: { ...offer, model } }, 'added');
  }

  async pull(roomId: string, message: Message): Promise<void> {
    const { name } = message.provider!;
    const started = await this.#tried(message.id, async () => {
      await this.#host.request('POST', '/v1/local/ollama', { action: 'pull', model: name });
      await this.#host.local.read();
      return {};
    });
    if (!started) return;
    await this.#follow();
    if (isDownloaded(this.local, name)) await this.#mark(roomId, message, 'added');
  }
  async stop(): Promise<void> {
    await this.#host.request('POST', '/v1/local/ollama', { action: 'stop' });
    await this.#host.local.read();
    this.#host.changed();
  }
  /** Until the download is over, whatever is on the screen. */
  async #follow(): Promise<void> {
    if (this.#following) return;
    this.#following = true;
    try {
      while (this.local?.ollama.pull && !this.local.ollama.pull.error) {
        this.#host.changed();
        await pause(800);
        await this.#host.local.read();
      }
    } finally {
      this.#following = false;
      this.#host.changed();
    }
  }
}
