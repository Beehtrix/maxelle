import {
  maxelleSays,
  routeOf,
  routeRequest,
  type ChatPart,
  type ChatRequest,
  type Strength,
} from '../../../../packages/sync/models.js';

/** The models of the Maxelle plan, the only ones a phone answers with. */
export const planQuota = { id: 'maxelle', label: 'Plan quota', model: 'auto' } as const;
export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: string; data: string }
  | { type: 'pdf'; name: string; data: string };
export interface Turn {
  role: 'user' | 'assistant';
  content: string | Part[];
}
export interface Request {
  model: string;
  system: string;
  messages: Turn[];
}
export interface Options {
  signal?: AbortSignal;
  /** The whole reply so far, each time it grows. */
  onText?: (text: string) => void;
}

/** Splits a server-sent event stream into the JSON of its data lines, across chunk borders. */
export function eventReader(onData: (data: string) => void) {
  let rest = '';
  return (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines)
      if (line.startsWith('data:')) onData(line.slice(5).replace(/\r$/, '').trim());
  };
}

/** What the plan can read. The text goes along even when a file cannot. */
function planParts(content: Turn['content']): ChatPart[] {
  if (typeof content === 'string') return [{ text: content }];
  return content.map((part) =>
    part.type === 'text'
      ? { text: part.text }
      : part.type === 'image' && part.mediaType === 'image/jpeg'
        ? { image: part.data }
        : { text: '(A file that cannot be read on the phone. It can be on the computer.)' },
  );
}

/** Some shared texts point to credits or keys, which the phone does not offer. */
const onPhone: Record<string, string> = {
  [maxelleSays.plan]: 'This account has no models of a Maxelle plan.',
  [maxelleSays.credits]: 'Your Maxelle plan has too little left for this.',
  [maxelleSays.dayEach]: 'You reached today’s limit of your Maxelle plan. Try again tomorrow.',
  [maxelleSays.dayAll]: 'Maxelle models reached today’s limit. Try again tomorrow.',
};

/** A reply from the models of the plan, through the person's Maxelle account. */
export async function planReply(
  { model, system, messages }: Request,
  send: (body: ChatRequest, signal?: AbortSignal) => Promise<Response>,
  { signal, onText }: Options,
): Promise<string> {
  const known = new Set<unknown>(Object.values(maxelleSays));
  const said = (error: unknown) =>
    new Error(known.has(error) ? (onPhone[String(error)] ?? String(error)) : maxelleSays.failed);
  let response: Response;
  try {
    response = await send(
      {
        model,
        ...(system ? { system } : {}),
        thread: messages.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: planParts(content),
        })),
      },
      signal,
    );
  } catch {
    throw new Error(
      signal?.aborted ? 'Stopped.' : 'Maxelle could not be reached. Check your connection.',
    );
  }
  if (response.status === 401) throw new Error(maxelleSays.signIn);
  if (!response.ok || !response.body) {
    const answer = (await response.json().catch(() => undefined)) as
      | { error?: unknown }
      | undefined;
    throw said(answer?.error);
  }
  let text = '';
  let done = false;
  let trouble: unknown;
  const feed = eventReader((data) => {
    let event: { part?: ChatPart; end?: unknown; error?: unknown };
    try {
      event = JSON.parse(data) as typeof event;
    } catch {
      return;
    }
    if (event.error) trouble = event.error;
    if (event.end) done = true;
    if (!event.part?.text || event.part.thought) return;
    text += event.part.text;
    onText?.(text);
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      feed(decoder.decode(next.value, { stream: true }));
    }
    feed(decoder.decode() + '\n');
  } catch {
    throw new Error(signal?.aborted ? 'Stopped.' : 'The reply was cut off. Try again.');
  } finally {
    reader.releaseLock();
  }
  if (trouble) throw said(trouble);
  if (!done) throw new Error('The reply was cut off. Try again.');
  if (!text.trim()) throw new Error(maxelleSays.failed);
  return text;
}

/** Which model of the plan suits this conversation now. A check that fails stops nothing. */
export async function planStrength(
  messages: readonly Turn[],
  send: (body: ChatRequest, signal?: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
): Promise<Strength> {
  const { system, text } = routeRequest(
    messages.map(({ role, content }) => ({
      role,
      text:
        typeof content === 'string'
          ? content
          : content.map((part) => (part.type === 'text' ? part.text : `(${part.type})`)).join('\n'),
    })),
  );
  try {
    const request = { model: 'fast', system, messages: [{ role: 'user' as const, content: text }] };
    return routeOf(await planReply(request, send, { signal }));
  } catch (error) {
    if (signal.aborted) throw error;
    return 'fast';
  }
}
