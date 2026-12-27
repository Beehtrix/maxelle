import assert from 'node:assert/strict';
import { faults } from '../harness/app.js';
import { fakeModel } from '../harness/model.js';
import { answer, serve } from '../harness/serve.js';
import { ready } from '../harness/seed.js';
import { waitFor, walk } from '../harness/walk.js';
import { openSettings } from './steps.js';

const secret = 'gsk-e2e-not-a-real-key';

walk('a provider asked for in the chat is added there and answers', async (open) => {
  const keys: (string | undefined)[] = [];
  const groq = await serve((request, body, response) => {
    keys.push(request.headers.authorization);
    if (request.headers.authorization !== 'Bearer ' + secret) return answer(response, 401, {});
    if (request.url === '/openai/v1/models')
      return answer(response, 200, { data: [{ id: 'llama-fast' }, { id: 'whisper-large' }] });
    const { messages } = JSON.parse(body.toString()) as { messages: { content: string }[] };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const content = 'Groq heard: ' + messages.at(-1)!.content.split('\n')[0];
    response.end(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  try {
    const app = await open({ workspace: ready(), routes: { 'https://api.groq.com': groq.url } });
    const { page } = app;
    app.model.on(({ last, system }) => {
      if (!last.startsWith('Add Groq')) return undefined;
      assert.match(system, /You can add model providers and local models/);
      return {
        text: 'I am adding Groq.\n```maxelle-provider\n{"name":"Groq","url":"https://api.groq.com/openai/v1","page":"https://console.groq.com/keys","model":"llama-fast"}\n```',
      };
    });
    const send = async (text: string) => {
      await page.getByRole('textbox', { name: 'Message' }).fill(text);
      await page.keyboard.press('Enter');
    };
    await send('Add Groq');
    const card = page.getByRole('region', { name: 'Add Groq' });
    await card.getByRole('link', { name: 'Get a key at console.groq.com' }).waitFor();
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/provider-card.png' });
    assert.equal(keys.length, 0, 'Nothing goes there before the person agrees.');

    await card.getByLabel('API key').fill('gsk-wrong-key');
    await card.getByRole('button', { name: 'Add provider' }).click();
    await card.getByText('Groq did not accept this key.').waitFor();
    await card.getByLabel('API key').fill(secret);
    await card.getByRole('button', { name: 'Add provider' }).click();
    await card.getByRole('button', { name: 'Use llama-fast' }).click();
    await card.getByText('Replies come from llama-fast').waitFor();
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/provider-added.png' });

    await send('Hello there');
    await page.getByText('Groq heard: Hello there').first().waitFor();
    const saved = JSON.stringify([app.workspace(), app.model.asked]);
    assert.ok(!saved.includes(secret), 'The key reached the workspace or a model.');

    await openSettings(page);
    await page
      .getByRole('button', { name: /^Models?/ })
      .first()
      .click();
    await page.getByText('api.groq.com').waitFor();
    await page.screenshot({ path: '.build/scratch/provider-settings.png' });
    await page.getByRole('button', { name: 'Remove Groq' }).click();
    await waitFor(
      async () => !(await page.getByRole('button', { name: 'Remove Groq' }).count()),
      'Groq is still listed.',
    );
  } finally {
    await groq.close();
  }
});

walk('a server on this computer is added in Settings without a key', async (open) => {
  const local = await fakeModel();
  try {
    const app = await open({ workspace: ready() });
    const { page } = app;
    await openSettings(page);
    await page
      .getByRole('button', { name: /^Models?/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Add provider' }).click();
    await page.getByRole('button', { name: 'Add another provider' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('LM Studio');
    await dialog.getByLabel('Address of the API').fill('http://192.168.0.7:1234/v1');
    assert.deepEqual(await faults(page), []);
    await page.screenshot({ path: '.build/scratch/provider-form.png' });
    await dialog.getByRole('button', { name: 'Add provider' }).click();
    await dialog.getByText(/an address that starts with https/).waitFor();
    await dialog.getByLabel('Address of the API').fill(local.url + '/v1');
    await dialog.getByRole('button', { name: 'Add provider' }).click();
    await page.getByRole('button', { name: 'Remove LM Studio' }).waitFor();
    await page.getByRole('button', { name: /^Default model:/ }).click();
    await page.getByRole('group', { name: 'LM Studio' }).getByRole('button').first().click();
    await waitFor(
      () => app.workspace().settings.provider === 'own-lm-studio',
      'The default did not change.',
    );
  } finally {
    await local.close();
  }
});

walk('a local model shows its size, downloads after a yes and is used', async (open) => {
  const app = await open({ workspace: ready() });
  const { page } = app;
  const name = 'qwen3.5:4b';
  const did: string[] = [];
  let ollama: object = { running: true, models: [] };
  const through = app.host.commands.runtime_request!;
  app.host.commands.runtime_request = (args) => {
    if (args.path === '/v1/local/models') return { models: [], ollama, memory: 16 * 1024 ** 3 };
    if (args.path !== '/v1/local/ollama') return through(args);
    const { action } = args.body as { action: string };
    did.push(action);
    if (action === 'size') return { bytes: 3.3e9 };
    if (action === 'pull')
      ollama = { running: true, models: [], pull: { model: name, received: 1e9, total: 3.3e9 } };
    return {};
  };
  app.model.on(({ last, system }) => {
    if (!last.startsWith('Download')) return undefined;
    assert.match(system, /"memory":"16 GB","ollama":\{"downloaded":\[\]\}/);
    return { text: 'This one fits.\n```maxelle-provider\n{"download":"qwen3.5:4b"}\n```' };
  });
  await page.getByRole('textbox', { name: 'Message' }).fill('Download a small model');
  await page.keyboard.press('Enter');
  const card = page.getByRole('region', { name: 'Add ' + name });
  await card.getByText('3.3 GB download, this computer has 16 GB of memory').waitFor();
  assert.deepEqual(did, ['size']);
  await card.getByRole('button', { name: 'Download' }).click();
  await card.getByText('1.0 GB of 3.3 GB').waitFor();
  assert.deepEqual(await faults(page), []);
  await page.screenshot({ path: '.build/scratch/provider-download.png' });
  ollama = { running: true, models: [{ name, bytes: 3.3e9 }] };
  await card.getByRole('button', { name: /^Use for / }).click();
  await card.getByText(/uses it$/).waitFor();
  const [agent] = app.workspace().agents;
  assert.deepEqual(agent!.model, { provider: 'ollama', model: name });
});
