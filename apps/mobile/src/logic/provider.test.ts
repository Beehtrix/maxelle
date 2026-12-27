import test from 'node:test';
import assert from 'node:assert/strict';
import { maxelleSays } from '../../../../packages/sync/models.js';
import { planReply } from './provider.js';

const data = (value: unknown) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const send =
  (...chunks: string[]) =>
  async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          controller.close();
        },
      }),
    );
const ask = {
  model: 'auto',
  system: 'Be brief.',
  messages: [{ role: 'user', content: 'Hi' }],
} as const;
const request = { ...ask, messages: [...ask.messages] };
const end = data({ end: { charged: 1 } });

test('a reply grows as it arrives, across chunk borders', async () => {
  const whole = data({ part: { text: 'Cześć' } }) + data({ part: { text: ' Ola' } }) + end;
  const seen: string[] = [];
  const text = await planReply(
    request,
    send(whole.slice(0, 17), whole.slice(17, 40), whole.slice(40)),
    { onText: (value) => seen.push(value) },
  );
  assert.equal(text, 'Cześć Ola');
  assert.deepEqual(seen, ['Cześć', 'Cześć Ola']);
});

test('a reply that stops early, is empty or fails is not taken for a whole one', async () => {
  const fails = (message: string | RegExp, ...chunks: string[]) =>
    assert.rejects(
      planReply(request, send(...chunks), {}),
      typeof message === 'string' ? { message } : message,
    );
  await fails(/was cut off/, data({ part: { text: 'Half' } }));
  await fails(maxelleSays.failed, end);
  await fails(maxelleSays.busy, data({ error: maxelleSays.busy }));
  // Words of a server that are not ours never reach the person.
  await fails(maxelleSays.failed, data({ error: 'internal detail' }));
  const stop = new AbortController();
  stop.abort();
  const lost = async () => {
    throw new TypeError('lost');
  };
  await assert.rejects(planReply(request, lost, { signal: stop.signal }), /Stopped/);
  await assert.rejects(planReply(request, lost, {}), /could not be reached/);
});
