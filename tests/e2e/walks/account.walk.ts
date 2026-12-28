import assert from 'node:assert/strict';
import { faults } from '../harness/app.js';
import { fakeCloud } from '../harness/cloud.js';
import { waitFor, walk } from '../harness/walk.js';
import { ready } from '../harness/seed.js';
import { newDocument, openSettings, signIn } from './steps.js';

walk('sign in with a document already here, sync, stay signed in, sign out', async (open) => {
  const cloud = await fakeCloud();
  try {
    const app = await open({ workspace: ready(), cloud });
    const { page } = app;
    // A document that exists before the first sync once signed the person out (4562b42).
    await newDocument(page, 'Text');
    await signIn(app, 'ann');
    await page.getByText(/^Synced (just )?now\./).waitFor();
    await waitFor(() => cloud.files.size > 0, 'The document never reached the storage.');
    await page.getByRole('button', { name: 'Sync now' }).click();
    await page.getByText(/^Synced (just )?now\./).waitFor();
    assert.ok(await page.getByRole('button', { name: 'Show code' }).isVisible());

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Continue with Google' }).waitFor();
    assert.equal(cloud.auth.sessionsOf('ann'), 0);
    await openSettings(page);
    assert.equal(app.workspace().documents?.length, 1, 'Signing out keeps what is here.');
  } finally {
    await cloud.close();
  }
});

walk('make an account with an email, sign out, sign in with the password', async (open) => {
  const cloud = await fakeCloud();
  try {
    const app = await open({ workspace: ready(), cloud });
    const { page } = app;
    await openSettings(page);
    const email = page.getByLabel('Email', { exact: true });
    await email.fill('ann@example.com');
    await page.getByRole('button', { name: 'New here, or forgot the password?' }).click();
    await page.getByLabel('Code', { exact: true }).pressSequentially(await sent(cloud, 'ann'));
    const chosen = page.getByLabel(/^New password/);
    await waitFor(
      () => chosen.evaluate((field) => field === document.activeElement),
      'The password does not follow the code.',
    );
    assert.deepEqual(await faults(page), []);
    await page.keyboard.type('password12');
    await page.keyboard.press('Enter');
    await page.getByText(/easy to guess/).waitFor();
    await chosen.fill('river-lamp-42');
    await page.keyboard.press('Enter');
    await page.getByText(/^Synced (just )?now\./).waitFor();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await email.fill('ann@example.com');
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('not-this-one');
    assert.deepEqual(await faults(page), []);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('The email or the password is wrong.').waitFor();
    await password.fill('river-lamp-42');
    await page.keyboard.press('Enter');
    // Signing out forgot the sync code, so the password alone opens the account and not its copy.
    await page.getByLabel('Sync code').waitFor();
  } finally {
    await cloud.close();
  }
});

async function sent(cloud: Awaited<ReturnType<typeof fakeCloud>>, person: string): Promise<string> {
  const code = () => cloud.auth.codeFor(person + '@example.com');
  await waitFor(() => !!code(), 'No code was sent.');
  return code();
}
