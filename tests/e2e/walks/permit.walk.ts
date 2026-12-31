import assert from 'node:assert/strict';
import { assistantOf } from '../../../packages/core/index.js';
import { faults } from '../harness/app.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { openSettings } from './steps.js';

walk('the row of the default model keeps its words clear of the button', async (open) => {
  const { page } = await open({ workspace: ready() });
  await openSettings(page);
  await page
    .getByRole('button', { name: /^Models?/ })
    .first()
    .click();
  const button = page.getByRole('button', { name: /^Default model:/ });
  const copy = page.locator('.set-row', { has: button }).locator('.set-copy');
  await copy.waitFor();
  const [words, action] = [(await copy.boundingBox())!, (await button.boundingBox())!];
  assert.ok(words.x + words.width <= action.x || words.y + words.height <= action.y);
  assert.equal(await copy.evaluate((node) => getComputedStyle(node).textAlign), 'start');
  await page.screenshot({ path: '.build/scratch/default-model.png' });
});

walk('what is off is turned on in the chat, and the request goes on', async (open) => {
  const app = await open({ workspace: ready(), screen: true });
  const { page } = app;
  const system = { accessibility: 'ask', notifications: 'granted', microphone: 'ask' };
  const { commands } = app.host;
  commands.permission_status = () => ({
    platform: 'macos',
    permissions: Object.entries(system).map(([id, state]) => ({ id, state })),
  });
  const requested: string[] = [];
  commands.permission_request = ({ kind }) => (requested.push(String(kind)), null);
  const started: unknown[] = [];
  const through = commands.runtime_request!;
  commands.runtime_request = (args) => {
    const path = String(args.path);
    if (path === '/v1/control') return (started.push(args.body), { id: 'task-1' });
    if (path === '/v1/control/task-1')
      return { id: 'task-1', state: 'done', text: 'XYZ is in Notes.', steps: [], work: [] };
    return through(args);
  };
  let dictating = 0;
  app.model.on(({ last, system: told }) => {
    if (told.startsWith('You check the last reply')) return { text: '{}' };
    if (last.includes('write XYZ')) {
      assert.match(told, /Switched off now: "computer"/);
      return {
        text: 'I will write it.\n```maxelle-control\n{"target":"computer","task":"Open Notes and write XYZ"}\n```',
      };
    }
    if (last.includes('dictate')) {
      assert.match(told, /not allowed these on this computer: .*"microphone"/);
      dictating++;
      return { text: 'I need to hear you.\n```maxelle-permission\n{"need":"microphone"}\n```' };
    }
    if (last.includes('allowed now')) return { text: 'Now you can speak.' };
    return undefined;
  });
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Message' }).fill(text);
    await page.keyboard.press('Enter');
  };

  await send('Open Notes and write XYZ');
  const box = page.getByRole('region', { name: 'Permission: Use the apps on this computer' });
  await box.waitFor();
  assert.deepEqual(await faults(page), []);
  await page.screenshot({ path: '.build/scratch/permit-computer.png' });
  assert.equal(assistantOf(app.workspace()).consents.computerControl ?? false, false);
  await box.getByRole('button', { name: 'Turn on and start' }).click();
  await box.getByRole('button', { name: 'Open settings' }).waitFor();
  await page.screenshot({ path: '.build/scratch/permit-system.png' });
  assert.deepEqual([requested, started.length], [['accessibility'], 0]);
  system.accessibility = 'granted';
  await page.getByText('XYZ is in Notes.').first().waitFor({ timeout: 15_000 });
  assert.equal(started.length, 1);
  assert.equal(assistantOf(app.workspace()).consents.computerControl, true);

  await send('I want to dictate');
  const mic = page.getByRole('region', { name: 'Permission: Microphone' });
  await mic.getByRole('button', { name: 'Not now' }).click();
  await page.getByText('Microphone stays off.').waitFor();
  await send('I want to dictate after all');
  await waitFor(() => dictating === 2, 'The second request did not come.');
  await mic.getByRole('button', { name: 'Turn on' }).click();
  system.microphone = 'granted';
  await page.getByText('Now you can speak.').first().waitFor({ timeout: 15_000 });
});
