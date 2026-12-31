import assert from 'node:assert/strict';
import { assistantOf } from '../../../packages/core/index.js';
import { fakeCloud } from '../harness/cloud.js';
import { openPhoneWeb } from '../harness/phone-web.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { addPhone, approveFromPhone, openSettings, signIn, synced, syncNow } from './steps.js';

walk('what a phone with control asks for starts on the computer by itself', async (open) => {
  const cloud = await fakeCloud();
  try {
    const workspace = ready();
    const assistant = assistantOf(workspace);
    workspace.assistant = {
      ...assistant,
      consents: { ...assistant.consents, computerControl: true },
    };
    const app = await open({ workspace, cloud, screen: true });
    // The phone answers with the plan, so its own agent hears the wish first and passes it on.
    const onPhone: string[] = [];
    cloud.state.gateway = {
      key: 'e2e',
      request: async (_url, init) => {
        const body = String(init!.body);
        const routing = body.includes('You route requests');
        if (!routing) onPhone.push(body);
        const content = routing
          ? '{"work":"light"}'
          : '```maxelle-computer\n{"continue":true}\n```';
        const last = {
          choices: [{ delta: { content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 50, completion_tokens: 5, gateway_cost: 0.5 },
        };
        return new Response(`data: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`);
      },
    };
    app.model.on((asked) => {
      if (!asked.last.includes('write XYZ')) return undefined;
      return asked.system.includes('maxelle-control')
        ? {
            text: 'I will write it in Notes.\n```maxelle-control\n{"target":"computer","task":"Open Notes and write XYZ"}\n```',
          }
        : undefined;
    });
    // The apps of a real computer are not here: only what the window starts.
    const started: unknown[] = [];
    const through = app.host.commands.runtime_request!;
    app.host.commands.runtime_request = (args) => {
      const path = String(args.path);
      if (path === '/v1/control') return (started.push(args.body), { id: 'task-1' });
      if (path === '/v1/control/task-1')
        return { id: 'task-1', state: 'done', text: 'XYZ is in Notes.', steps: [], work: [] };
      return through(args);
    };
    await signIn(app, 'ann');
    await synced(app.page);
    const { code, approval } = await addPhone(app.page);
    const mobile = await openPhoneWeb(cloud, 'ann', code);
    try {
      const { page } = mobile;
      const visit = async (path: string) => {
        await page.waitForLoadState('networkidle');
        await page.goto(new URL(path, page.url()).href);
      };
      const send = async (text: string) => {
        await visit('/');
        await page.getByRole('textbox', { name: 'Message' }).fill(text);
        await page.getByRole('button', { name: 'Send' }).click();
      };
      const controls = () =>
        app
          .workspace()
          .rooms.flatMap(({ messages }) => messages)
          .flatMap(({ control }) => control ?? []);
      await page.getByRole('button', { name: 'Close' }).click();
      await visit('/settings');
      await approveFromPhone(page, approval);

      await send('Open Notes and write XYZ');
      await page.getByRole('button', { name: 'Allow' }).click();
      await waitFor(() => controls().length === 1, 'The computer did not offer to do it.');
      await new Promise((next) => setTimeout(next, 1500));
      assert.deepEqual([started.length, controls()[0]!.state], [0, 'asked']);

      await openSettings(app.page);
      await app.page
        .getByRole('switch', { name: /^Control of this computer/ })
        .click({ force: true });
      await syncNow(app.page);
      await send('Open Notes again and write XYZ');
      await waitFor(() => started.length === 1, 'The computer did not start.');
      await page.getByText('XYZ is in Notes.').first().waitFor({ timeout: 25_000 });
      assert.match(JSON.stringify(started), /Open Notes and write XYZ/);
      assert.equal(started.length, 1);
      assert.equal(onPhone.length, 2);
      assert.match(onPhone[0]!, /answering on the phone/);
    } finally {
      await mobile.close();
    }
  } finally {
    await cloud.close();
  }
});
