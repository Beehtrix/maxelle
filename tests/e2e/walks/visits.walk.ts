import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { approvalKey } from '../../../packages/core/decisions.js';
import { visitKeys } from '../../../packages/sync/visits.js';
import { faults } from '../harness/app.js';
import { fakeCloud } from '../harness/cloud.js';
import { planning } from '../harness/model.js';
import { ready } from '../harness/seed.js';
import { shown, waitFor, walk } from '../harness/walk.js';
import { addPhone, go, openSettings, say, signIn, synced } from './steps.js';

/** Set to a folder to keep pictures of the states. */
const pictures = process.env.VISIT_PICTURES;

const today = new Date().toLocaleDateString('sv');
const visits = [{ place: 'Cafe Zorza', from: today + 'T00:05', to: today + 'T00:45' }];

walk('visits of a phone are read here, shared once by a click, and stopped', async (open) => {
  const cloud = await fakeCloud();
  try {
    const app = await open({ workspace: ready(), cloud });
    const { page, model, workspace } = app;
    const picture = async (name: string) => {
      if (!pictures) return;
      await mkdir(pictures, { recursive: true });
      await page.screenshot({ path: `${pictures}/desktop-${name}.png` });
    };
    model.on((asked) => {
      if (planning(asked)) return undefined;
      if (asked.last.includes('agreed to share')) return { text: 'You were at a cafe today.' };
      if (asked.system.includes('maxelle-visits') && asked.last.includes('Where was I'))
        return {
          text: `I have to look.\n\`\`\`maxelle-visits\n{"from":"${today}","to":"${today}"}\n\`\`\``,
        };
      return undefined;
    });
    await signIn(app, 'ann');
    await synced(page);
    const { approval } = await addPhone(page);
    const row = page.locator('.visit-row');
    await row.getByText('To turn this on, use Settings on your phone.').waitFor();

    const key = approvalKey(approval)!;
    const keys = await visitKeys(key.secret, key.computer.id);
    const sealed = await keys.seal({ at: new Date().toISOString(), visits });
    await cloud.visits('ann', { step: 'put', box: keys.box, sealed });
    await go(page, 'Dashboard');
    await openSettings(page);
    await row.getByText('On, from My phone.').waitFor();
    await row.scrollIntoViewIfNeeded();
    assert.deepEqual(await faults(page), []);
    await picture('visits-row');

    await row.getByRole('button', { name: 'Show log' }).click();
    const dialog = page.getByRole('dialog');
    await shown(dialog.getByText('Cafe Zorza'));
    await dialog.getByText('00:05 to 00:45').waitFor();
    assert.deepEqual(await faults(page), []);
    await picture('visits-log');
    await dialog.getByRole('button', { name: 'Close' }).click();

    await go(page, 'Dashboard');
    await say(page, 'Where was I today?');
    const card = page.getByRole('region', { name: 'Permission to share visits' });
    await card.getByText('gets the names of 1 place', { exact: false }).waitFor();
    assert.ok(!model.asked.some(({ messages }) => JSON.stringify(messages).includes('Zorza')));
    assert.deepEqual(await faults(page), []);
    await picture('visits-card');
    await card.getByRole('button', { name: 'Share once' }).click();
    await page.getByText('You were at a cafe today.').waitFor();
    await card.waitFor({ state: 'detached' });
    assert.ok(model.asked.some(({ last }) => last.includes('Zorza')));
    assert.ok(!JSON.stringify(workspace()).includes('Zorza'));

    await openSettings(page);
    await row.getByRole('button', { name: 'Stop and delete them here' }).click();
    await row.getByText('Stopped on this computer', { exact: false }).waitFor();
    assert.deepEqual(await faults(page), []);
    await waitFor(
      async () => 'gone' in (await cloud.visits('ann', { step: 'take', box: keys.box })),
      'The row is still at the service.',
    );
  } finally {
    await cloud.close();
  }
});
