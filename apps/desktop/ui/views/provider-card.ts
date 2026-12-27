import {
  isLocalAddress,
  modelFor,
  ownProviderId,
  type Message,
  type Workspace,
} from '@maxelle/core';
import { button as control, field, icon, input } from '@maxelle/design-system';
import { hostOf } from '../added-providers.js';
import { isDownloaded, type ProviderOffers } from '../provider-offers.js';
import { action as btn, escapeText as e } from '../view-helpers.js';
import { sizeText } from './local-models.js';

const row = (title: string, about: string, here = true) =>
  `<ul><li><span class="plan-icon">${icon(here ? 'computer' : 'cloud')}</span><span class="plan-copy"><strong>${e(title)}</strong><small>${e(about)}</small></span></li></ul>`;
const foot = (text: string, actions: string) =>
  `<div class="plan-foot"><span>${e(text)}</span>${actions}</div>`;
const trouble = (text: string) =>
  text ? `<p class="connect-problem" role="alert">${e(text)}</p>` : '';

/** Name, address, key and model. The key skips the conversation and every model. */
export function providerFields(
  { name, url, model, page }: { name: string; url: string; model: string; page: string },
  named = true,
): string {
  const local = !!url && isLocalAddress(url);
  return (
    (named
      ? field(
          'Name',
          input({
            name: 'name',
            value: name,
            attrs: { required: true, maxlength: 40, autocomplete: 'off' },
          }),
        )
      : '') +
    field(
      'Address of the API',
      input({
        name: 'url',
        value: url,
        attrs: {
          required: true,
          maxlength: 512,
          autocomplete: 'off',
          spellcheck: 'false',
          placeholder: 'https://api.example.com/v1',
        },
      }),
    ) +
    field(
      local ? 'API key (optional)' : 'API key',
      input({
        type: 'password',
        name: 'key',
        attrs: { maxlength: 4096, autocomplete: 'off', spellcheck: 'false' },
      }),
    ) +
    field(
      'Model (optional)',
      input({
        name: 'model',
        value: model,
        attrs: { maxlength: 160, autocomplete: 'off', spellcheck: 'false' },
      }),
    ) +
    (page
      ? `<p class="connect-hint"><a class="md-link" href="${e(page)}" rel="noreferrer">Get a key at ${e(hostOf(page))}</a></p>`
      : '') +
    `<p class="connect-safe">${icon('key')}<span>The key is stored encrypted on this computer, goes only to this address and never reaches the conversation or a model. Messages to this provider go to the same address.</span></p>`
  );
}

function service(message: Message, state: Workspace, offers: ProviderOffers): string {
  const { id } = message;
  const offer = message.provider!;
  const { busy, problem } = offers.of(id);
  const here = isLocalAddress(offer.url);
  const where = here ? `${hostOf(offer.url)}, on this computer` : hostOf(offer.url);
  if (offer.state === 'added') {
    const now = modelFor(state, message.agentId ?? '');
    const uses = now.provider === ownProviderId(offer.name);
    const count = offers.of(id).models?.length;
    return (
      row(
        offer.name,
        count ? `${count} ${count === 1 ? 'model' : 'models'} ready` : 'Added',
        here,
      ) +
      foot(
        uses ? `Replies come from ${now.model}` : '',
        btn('panel-open', 'Choose a model', { id: '' }) +
          (offer.model && !uses
            ? btn('own-use', 'Use ' + offer.model, { id, className: 'primary' })
            : ''),
      )
    );
  }
  if (busy) return row(offer.name, where, here) + foot('Checking the connection…', '');
  return (
    row(offer.name, where, here) +
    trouble(problem) +
    `<form id="own-card-form" class="connect-form" data-key="own:${e(id)}" data-id="${e(id)}">${providerFields(offer, false)}` +
    `<div class="connect-actions">${btn('own-decline', 'Not now', { id })}${control({ type: 'submit', variant: 'primary', label: 'Add provider' })}</div></form>`
  );
}

function download(message: Message, state: Workspace, offers: ProviderOffers): string {
  const { id } = message;
  const { name } = message.provider!;
  const { busy, problem, bytes } = offers.of(id);
  const { local } = offers;
  const ready = isDownloaded(local, name);
  const agent = state.agents.find((entry) => entry.id === message.agentId);
  if (ready || message.provider!.state === 'added') {
    const { provider, model } = modelFor(state, message.agentId ?? '');
    const uses = provider === 'ollama' && model === (ready ?? name);
    return (
      row(name, 'On this computer. Its replies are written here.') +
      foot(
        uses ? `${agent?.name ?? 'This agent'} uses it` : '',
        uses
          ? ''
          : btn('own-use', `Use for ${agent?.name ?? 'this agent'}`, { id, className: 'primary' }),
      )
    );
  }
  const pull = local?.ollama.pull?.model === name ? local.ollama.pull : undefined;
  if (pull && !pull.error)
    return (
      row(
        name,
        pull.total ? `${sizeText(pull.received)} of ${sizeText(pull.total)}` : 'Starting…',
      ) +
      `<div class="own-progress"><progress class="lm-progress" aria-label="${e(name)}" max="${pull.total || 1}"${pull.total ? ` value="${pull.received}"` : ''}></progress></div>` +
      foot('Downloading', btn('own-stop', 'Stop', { id }))
    );
  if (busy) return row(name, 'From the Ollama library') + foot('Looking at it…', '');
  const memory = local?.memory ?? 0;
  const about = [
    bytes ? `${sizeText(bytes)} download` : 'From the Ollama library',
    memory ? `this computer has ${Math.round(memory / 1024 ** 3)} GB of memory` : '',
  ];
  const large = !!bytes && !!memory && bytes > memory * 0.7;
  if (local && !local.ollama.running)
    return (
      row(name, 'Runs on this computer through Ollama') +
      `<p class="plan-note own-note">Ollama is not running. Install it from ollama.com or open it, then check again.</p>` +
      foot(
        '',
        btn('own-decline', 'Not now', { id }) +
          btn('local-site', 'Get Ollama') +
          btn('own-size', 'Check again', { id, className: 'primary' }),
      )
    );
  return (
    row(name, about.filter(Boolean).join(', ')) +
    (large
      ? '<p class="plan-note own-note">This model is large for the memory here, so it may be slow or not start.</p>'
      : '') +
    trouble(problem || pull?.error || '') +
    foot(
      '',
      btn('own-decline', 'Not now', { id }) +
        (bytes === undefined
          ? btn('own-size', 'Check the size', { id, className: 'primary' })
          : btn('own-pull', pull ? 'Try again' : 'Download', { id, className: 'primary' })),
    )
  );
}

/** Adds a provider or a local model right where it was asked for. Only the person does it. */
export function providerCard(
  state: Workspace,
  message: Message,
  offers: ProviderOffers | undefined,
): string {
  const { provider } = message;
  if (!provider || !offers) return '';
  if (provider.state === 'declined')
    return `<p class="recall-done">${e(provider.name)} was not added.</p>`;
  return `<section class="plan-card connect-card" data-drafts data-state="${provider.state === 'added' ? 'connected' : 'offered'}" aria-label="Add ${e(provider.name)}">${(provider.kind === 'download' ? download : service)(message, state, offers)}</section>`;
}
