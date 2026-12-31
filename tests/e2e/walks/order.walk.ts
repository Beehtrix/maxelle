import assert from 'node:assert/strict';
import type { Workspace } from '../../../packages/core/index.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { go, say } from './steps.js';

function chats(): Workspace {
  const workspace = ready();
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  workspace.roomGroups = [
    { id: 'home', name: 'Home', createdAt: at(900) },
    { id: 'work', name: 'Work', createdAt: at(800) },
  ];
  for (const [id, title, minutes, groupId] of [
    ['garden', 'Garden', 300, 'home'],
    ['offer', 'Offer', 20, 'work'],
    ['idea', 'Idea', 5, ''],
  ] as const)
    workspace.rooms.push({
      id,
      title,
      agentIds: ['maxelle'],
      createdAt: at(minutes),
      ...(groupId ? { groupId } : {}),
      messages: [{ id: 'm-' + id, role: 'user', agentId: '', text: 'Hi', createdAt: at(minutes) }],
    });
  return workspace;
}

walk('conversations stand newest first, and a new one lifts its group', async (open) => {
  const { page, model } = await open({ workspace: chats() });
  model.on(() => ({ text: 'Done.' }));
  const titles = () => page.locator('.log-entry strong').allInnerTexts();
  await go(page, 'Conversations');
  assert.deepEqual(await titles(), ['Idea', 'Offer', 'Garden']);
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Show by group' }).click();
  const groups = () => page.locator('.thread-group-toggle > span').allInnerTexts();
  await waitFor(
    async () => (await groups()).join() === 'Work,Home',
    'The newest group is not first.',
  );

  await page
    .getByRole('button', { name: /Garden/ })
    .first()
    .click();
  await say(page, 'Water it');
  await page.getByRole('log').getByText('Done.').waitFor();
  await go(page, 'Conversations');
  await waitFor(async () => (await groups()).join() === 'Home,Work', 'The group did not move up.');
  await page.reload();
  await go(page, 'Conversations');
  await waitFor(async () => (await groups()).length === 2, 'The choice was not kept.');
});

walk('a training on three days of the week fills the calendar', async (open) => {
  const app = await open({ workspace: ready() });
  const { page, model } = app;
  model.on(() => ({
    text:
      'It is in for 12 weeks.\n```maxelle-plan\n' +
      '[{"kind":"event","title":"Training","date":"2030-01-07","time":"18:00","end":"19:00","repeat":{"days":[1,3,5]}}]\n```',
  }));
  await say(page, 'Training every Monday, Wednesday and Friday at 18');
  await page.getByText(/^Mon, Wed, Fri, 18:00 to 19:00, until Mar 31$/).waitFor();
  await waitFor(() => app.workspace().events.length === 36, 'Not every day was added.');
  await page.getByRole('button', { name: 'Undo' }).click();
  await waitFor(() => app.workspace().events.length === 0, 'Undo left some days.');
});
