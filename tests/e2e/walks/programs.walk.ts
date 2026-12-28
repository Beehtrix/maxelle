import assert from 'node:assert/strict';
import { faults } from '../harness/app.js';
import { ready } from '../harness/seed.js';
import { walk } from '../harness/walk.js';
import { go, openSettings, say } from './steps.js';

const codex = `
const args = process.argv.slice(2);
const send = (value) => console.log(JSON.stringify(value));
if (args[0] === '--version') console.log('codex-cli 0.178.0');
else if (args[0] === 'login') console.error('Logged in using ChatGPT');
else if (args.at(-1) === 'app-server')
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (id === undefined) return;
    send({ id, result: method === 'model/list' ? { data: [{ model: 'gpt-own', displayName: 'GPT Own', isDefault: true }] } : {} });
  });
else if (args[0] === 'exec')
  process.stdin.resume().on('end', () =>
    send({ type: 'item.completed', item: { type: 'agent_message', text: 'Hello from your own Codex.' } }));
`;

const agy = `
const send = (value) => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
if (process.argv[2] === '--version') console.log('1.6.4');
else require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1 } });
  if (method === 'session/new') send({ id, result: { sessionId: 's' } });
  if (method !== 'session/prompt') return;
  send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Antigravity at your service.' } } } });
  send({ id, result: { stopReason: 'end_turn' } });
});
`;

walk(
  'a signed-in Codex on this computer is offered at the start, and one click uses it',
  async (open) => {
    const app = await open({ installed: { codex } });
    const { page } = app;
    await page.getByRole('textbox', { name: 'Name' }).fill('Sam');
    await page.getByRole('button', { name: 'Continue' }).click();
    const use = page.getByRole('button', { name: 'Use Codex on this computer' });
    await use.waitFor();
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/programs-offer.png' });
    await use.click();
    await page.getByText('ChatGPT on this computer').waitFor();
    await page.getByRole('combobox', { name: 'Model' }).waitFor();
    await page.screenshot({ path: '.build/scratch/programs-used.png' });
    await page.getByRole('button', { name: 'Continue' }).click();
    const skip = page.getByRole('button', { name: /^(Skip|Later)$/ });
    while (await skip.count()) await skip.click();
    await page.getByRole('button', { name: 'Finish' }).click();
    await page.getByRole('heading', { name: 'What can we do today?' }).waitFor();
    await say(page, 'Hello there');
    await page.getByRole('log').getByText('Hello from your own Codex.').waitFor();
    assert.equal(app.workspace().settings.provider, 'codex-sdk');
    assert.equal(app.model.asked.length, 0, 'Nothing went to another provider.');

    await openSettings(page);
    await page
      .getByRole('button', { name: /^Models?/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Stop using ChatGPT' }).click();
    await page.getByRole('button', { name: 'Use Codex on this computer' }).waitFor();
  },
  process.platform === 'win32' && 'The fake programs are scripts.',
);

walk(
  'Antigravity is connected with one button and replies as its own teammate',
  async (open) => {
    const app = await open({ workspace: ready(), installed: { agy } });
    const { page } = app;
    await openSettings(page);
    await page
      .getByRole('button', { name: /^Other assistants/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Connect Antigravity' }).click();
    await page.getByRole('button', { name: 'Disconnect Antigravity' }).waitFor();
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/programs-antigravity.png' });
    await go(page, 'Dashboard');
    await say(page, '@Antigravity who are you?');
    await page.getByRole('log').getByText('Antigravity at your service.').waitFor();
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/programs-reply.png' });
    assert.equal(app.model.asked.length, 0, 'Nothing went to another provider.');
  },
  process.platform === 'win32' && 'The fake programs are scripts.',
);
