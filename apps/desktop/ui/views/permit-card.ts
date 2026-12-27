import {
  controlNames,
  modelStaysHere,
  permitNames,
  type Message,
  type PermitKind,
  type Workspace,
} from '@maxelle/core';
import { icon, type IconName } from '@maxelle/design-system';
import { action as btn, escapeText as e } from '../view-helpers.js';

export interface PermitState {
  /** `system`: Maxelle may, and the operating system still has to agree. */
  of(kind: PermitKind): 'on' | 'off' | 'system';
  /** The person was sent to system settings from this message. */
  sent(messageId: string): boolean;
}

const uses: Record<PermitKind, readonly [IconName, string]> = {
  browser: [
    'browser',
    'You can watch and stop it at any time. It asks before it buys, sends or deletes.',
  ],
  computer: [
    'computer',
    'Press Escape at any time to stop. It asks before it buys, sends or deletes. Password managers and terminals stay off limits.',
  ],
  cloud: [
    'cloud',
    'A browser in the cloud that you can watch, stop or take over. It asks before it buys, sends or deletes.',
  ],
  notifications: ['bell', 'For replies, reminders and suggestions.'],
  microphone: ['mic', 'For dictating messages and notes of meetings.'],
  location: ['pin', ''],
  calendar: ['calendar', ''],
};
const systemNames: Partial<Record<PermitKind, string>> = {
  computer: 'Accessibility',
  microphone: 'Microphone',
  notifications: 'Notifications',
};

/** The permission a waiting message lacks on this computer. */
export function lackingPermit(message: Message, permits: PermitState): PermitKind | undefined {
  const { control, permit } = message;
  if (control)
    return control.state === 'asked' && permits.of(control.target) !== 'on'
      ? control.target
      : undefined;
  return permit?.state === 'asked' && permit.device === 'computer' ? permit.kind : undefined;
}

/** Turns on what a request needs, right where it was asked for. */
export function permitCard(
  state: Workspace,
  message: Message,
  permits: PermitState | undefined,
): string {
  const { permit, control } = message;
  if (permit?.device === 'phone')
    return permit.state === 'asked'
      ? `<p class="msg-from">Open this chat on your phone to turn on ${e(permitNames[permit.kind].toLowerCase())}.</p>`
      : '';
  if (permit?.state === 'declined' && !control)
    return `<p class="recall-done">${e(permitNames[permit.kind])} stays off.</p>`;
  const kind = permits && lackingPermit(message, permits);
  if (!kind) return '';
  const now = permits.of(kind);
  const [pictogram, use] = uses[kind];
  const name = permitNames[kind];
  const agent = state.agents.find((entry) => entry.id === message.agentId)?.name ?? 'This agent';
  const system = systemNames[kind];
  const sent = now !== 'on' && !!system && permits.sent(message.id);
  const goal = control ? `wants to use ${controlNames[control.target]}` : 'needs your permission';
  const provider =
    control && !modelStaysHere(state, message.agentId)
      ? ' What it sees there goes to your model provider.'
      : '';
  const go = control ? 'Turn on and start' : now === 'on' ? 'Continue' : 'Turn on';
  const buttons = sent
    ? (kind === 'computer' ? btn('access-reopen', 'Reopen Maxelle') : '') +
      btn('permit-open', 'Open settings', { id: message.id, className: 'primary' })
    : btn('permit-allow', go, { id: message.id, className: 'primary' });
  return `<section class="plan-card permit-card" data-state="proposed" aria-label="Permission: ${e(name)}">
    <p class="recall-ask"><strong>${e(agent)} ${goal}</strong>
    <small>${use}${provider}</small></p>
    <ul><li><span class="plan-icon">${icon(pictogram)}</span><span class="plan-copy"><strong>${e(name)}</strong><small>${e(control ? control.task : now === 'on' ? 'On' : 'Off')}</small></span></li></ul>
    ${sent ? `<p class="set-hint" role="status">Allow Maxelle under ${system} in system settings. ${control ? 'The task starts' : 'This goes on'} by itself then.${kind === 'computer' ? ' If nothing happens, reopen Maxelle.' : ''}</p>` : ''}
    <div class="plan-foot">${btn('permit-decline', 'Not now', { id: message.id })}${buttons}</div></section>`;
}
