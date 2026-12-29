import assert from 'node:assert/strict';
import { faults } from '../harness/app.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { go, openSettings, say } from './steps.js';

const quiet = Buffer.alloc(4800).toString('base64');

walk('a live call on an own Gemini key is agreed to first and shows its time', async (open) => {
  const app = await open({ workspace: ready() });
  const { page, host, model } = app;
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { value: undefined }),
  );
  await page.reload();

  const events: object[] = [];
  const opened: Record<string, unknown>[] = [];
  let answer = '';
  let lost = false;
  const through = host.commands.runtime_request!;
  Object.assign(host.commands, {
    voice_on_device: () => true,
    voice_stream_take: () => ({ audio: quiet, level: 0 }),
    voice_level: () => ({ level: 0.001, seconds: 1 }),
    runtime_request: (args: Record<string, unknown>) => {
      if (args.path !== '/v1/voice/live') return through(args);
      const body = args.body as Record<string, unknown> & { answer?: { result: string } };
      if (body.do === 'open') return (opened.push(body), { id: 'call-1' });
      if (body.do !== 'step') return {};
      if (body.answer) answer = body.answer.result;
      return {
        events: events.splice(0),
        ms: 400_000,
        left: 50,
        ...(lost ? { ended: 'lost' } : {}),
      };
    },
  });
  model.on((asked) => (asked.last.includes('Lisbon') ? { text: 'It is 18 degrees.' } : undefined));

  await openSettings(page);
  const choice = page.getByRole('combobox', { name: 'Voice in calls' });
  const consent = page.getByRole('dialog', { name: 'Talk live with Gemini' });
  await choice.selectOption('gemini');
  await consent.getByText('your voice goes to Google').waitFor();
  assert.deepEqual(await faults(page), []);
  await consent.getByRole('button', { name: 'Not now' }).click();
  assert.equal(await choice.inputValue(), 'local');

  await choice.selectOption('gemini');
  await consent.getByRole('button', { name: 'Continue and add a key' }).click();
  const form = page.getByRole('dialog', { name: 'Add your Gemini API key' });
  await form.getByLabel('API key').fill('walk-gemini-key');
  await form.getByRole('button', { name: 'Save key' }).click();
  await form.waitFor({ state: 'hidden' });
  assert.equal(await choice.inputValue(), 'gemini');

  await go(page, 'Dashboard');
  await say(page, 'Hello');
  await page.getByRole('button', { name: /call/i }).click();
  const call = page.getByRole('dialog', { name: 'Voice call' });
  await call.getByText('Gemini Live, on your key').waitFor();
  await call.getByText('Listening').waitFor();
  await call.getByText('0:01').waitFor();
  assert.equal(opened[0]!.source, 'gemini');
  assert.doesNotMatch(JSON.stringify(opened), /walk-gemini-key/);
  assert.deepEqual(await faults(page), []);

  events.push(
    { type: 'heard', text: 'How warm is it in Lisbon?' },
    { type: 'tool', id: 'c1', name: 'ask_to_do', args: {} },
  );
  await waitFor(() => answer === 'It is 18 degrees.', 'The chat did not answer the voice.');

  lost = true;
  await call.getByText('There is no connection to Gemini Live.').waitFor();
  assert.equal(await call.getByText('Gemini Live, on your key').count(), 0);
  await call.getByRole('button', { name: 'End call' }).click();
  await call.waitFor({ state: 'hidden' });
});
