import assert from 'node:assert/strict';
import { assistantOf } from '../../../packages/core/index.js';
import { faults } from '../harness/app.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { newDocument } from './steps.js';

walk('auto-approve starts tasks of one chat, and a finished task goes on', async (open) => {
  const workspace = ready();
  const assistant = assistantOf(workspace);
  workspace.assistant = {
    ...assistant,
    consents: { ...assistant.consents, computerControl: true },
  };
  const app = await open({ workspace, screen: true });
  const { page } = app;
  const started: string[] = [];
  const { commands } = app.host;
  const through = commands.runtime_request!;
  commands.runtime_request = (args) => {
    const path = String(args.path);
    if (path === '/v1/control')
      return (started.push(JSON.stringify(args.body)), { id: 'task-' + started.length });
    if (path.startsWith('/v1/control/task-'))
      return { id: 'task', state: 'done', text: 'The price is 40.', steps: [], work: [] };
    return through(args);
  };
  const task = (then: string) =>
    '\n```maxelle-control\n' +
    JSON.stringify({ target: 'computer', task: 'Read it', then }) +
    '\n```';
  app.model.on(({ last, messages }) => {
    if (last.startsWith('Look up')) return { text: 'I will look.' + task('Write the offer') };
    if (last.includes('Write the offer')) {
      assert.match(JSON.stringify(messages), /The price is 40/);
      return { text: 'The offer: 40 a piece.' };
    }
    return undefined;
  });
  const box = page.getByRole('textbox', { name: 'Message' });
  const send = async (text: string) => {
    await box.fill(text);
    await box.press('Enter');
  };
  const menu = page.getByRole('button', { name: 'Add to message' });

  await send('Look up the price');
  await page.getByText('I will look.').waitFor();
  await new Promise((next) => setTimeout(next, 800));
  assert.equal(started.length, 0);

  // Turned on with a task that waits: it starts at once.
  await menu.click();
  await page.getByRole('menuitem', { name: /^Auto-approve in this chat/ }).click();
  await page.getByText('The offer: 40 a piece.').waitFor();
  assert.equal(started.length, 1);
  assert.deepEqual(await faults(page), []);
  await page.screenshot({ path: '.build/scratch/auto-approve.png' });

  await send('Look up the price again');
  await page.getByText('The offer: 40 a piece.').nth(1).waitFor();
  assert.equal(started.length, 2);

  await page.getByRole('button', { name: 'Turn off auto-approve in this chat' }).click();
  await send('Look up the price once more');
  await page.getByText('I will look.').nth(2).waitFor();
  await new Promise((next) => setTimeout(next, 800));
  assert.equal(started.length, 2);
});

walk('"!" picks a document, and a lone one ends a sentence', async (open) => {
  const app = await open({ workspace: ready() });
  const { page, model } = app;
  model.on(() => ({ text: 'Done.' }));
  await newDocument(page, 'Text');
  await waitFor(() => app.workspace().documents?.length === 1, 'No document.');
  const { title, id } = app.workspace().documents![0]!;
  await page.getByRole('button', { name: 'Dashboard' }).first().click();
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.pressSequentially('Bonjour !');
  await page.getByRole('option', { name: new RegExp(title) }).waitFor();
  assert.deepEqual(await faults(page), []);
  await box.press('Enter');
  await page.getByRole('log').getByText('Done.').waitFor();
  await box.pressSequentially('Sum up !');
  await box.press('ArrowDown');
  await box.press('Enter');
  await box.press('Enter');
  const last = () => app.workspace().rooms.flatMap(({ messages }) => messages);
  await waitFor(
    () => last().some(({ mentions }) => mentions?.some((named) => named.id === id)),
    'The document was not named.',
  );
  assert.ok(last().some(({ text }) => text === 'Bonjour !'));
});
