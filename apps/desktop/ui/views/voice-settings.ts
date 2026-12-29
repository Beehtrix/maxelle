import { escapeText as e, field, select } from '@maxelle/design-system';
import {
  callsOpen,
  minutesTopUp,
  type Billing,
  type Plan,
} from '../../../../packages/sync/plan.js';
import type { LiveSource } from '../../../../packages/sync/voice.js';
import { act } from './activity.js';

export type VoiceChoice = 'local' | LiveSource;

export interface VoiceSetting {
  choice: VoiceChoice;
  /** Whether a Gemini key is saved. */
  geminiKey: boolean;
  signedIn: boolean;
  plan: Plan;
  billing: Billing | undefined;
}

/** Minutes of the plan renew with the calendar month, in UTC. */
const renews = (now: Date): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1)).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** Asked once, before the first call that sends sound to Google on the person's own key. */
export const geminiVoiceConsent = (hasKey: boolean): string =>
  '<div class="set-form"><p>You talk and the agent answers at once, and you can cut in. For work that needs tools it still uses its usual model, and anything that sends, buys or deletes still waits for your yes.</p>' +
  '<p>While a call lasts, your voice goes to Google, with the last messages of the conversation and your profile. Memory notes go along only if you let cloud models see them in Permissions. Maxelle does not record or keep the sound. Google bills your key for the time you talk.</p>' +
  '<p>Google asks that you are 18 or older. In the European Economic Area, Switzerland and the United Kingdom, use a key from a Google project with billing turned on.</p>' +
  '<div class="set-save">' +
  act('close', 'Not now', { variant: 'ghost' }) +
  act('live-gemini', hasKey ? 'Use Gemini Live' : 'Continue and add a key', {
    variant: 'primary',
  }) +
  '</div></div>';

const geminiHint = (key: boolean) =>
  key
    ? 'Your voice goes to Google while a call lasts, and Google bills your key. A call lasts an hour at most. When the connection fails, the call goes on with the local voice.'
    : 'Gemini Live needs a Gemini API key. Until you add one, calls use the local voice.';

/** Minutes of a plan are not mentioned while calls on them are closed. */
export function voiceSection(
  { choice, geminiKey, signedIn, plan, billing }: VoiceSetting,
  now = new Date(),
  calls = callsOpen,
): string {
  // Minutes are also counted for meetings, which is no reason to offer a voice.
  const minutes = calls && signedIn ? billing?.minutes : undefined;
  const chosen = choice === 'maxelle' && !minutes ? 'local' : choice;
  const left = minutes ? Math.max(0, minutes.included - minutes.used) : 0;
  const about = minutes
    ? `${left} of ${minutes.included} minutes of Maxelle voice left. Your plan’s minutes renew on ${renews(now)}.`
    : signedIn && plan !== 'basic'
      ? 'Your minutes of Maxelle voice could not be read yet.'
      : 'Maxelle voice comes with Premium and Ultimate.';
  return (
    '<div class="set-panel"><div class="set-form">' +
    field(
      'Voice in calls',
      select({
        options: [
          { value: 'local', label: 'Local: free, on this computer' },
          { value: 'gemini', label: 'Gemini Live: on your Google key' },
          ...(minutes ? [{ value: 'maxelle', label: 'Maxelle voice (minutes)' }] : []),
        ],
        value: chosen,
        attrs: { id: 'call-voice' },
      }),
    ) +
    (chosen === 'gemini' ? `<p class="set-hint">${e(geminiHint(geminiKey))}</p>` : '') +
    (chosen === 'gemini' && !geminiKey
      ? act('provider-key', 'Add a Gemini key', { id: 'gemini' })
      : '') +
    (calls ? `<p class="set-hint">${e(about)}</p>` : '') +
    (minutes
      ? '<p class="set-hint">With Maxelle voice the sound goes to Google while the call lasts. Maxelle does not record or keep it. When minutes or the connection run out, the call goes on with the local voice.</p>'
      : '') +
    (minutes && billing?.open
      ? act('billing-minutes', `Add ${minutesTopUp.minutes} minutes ($${minutesTopUp.usd})`)
      : '') +
    '</div></div>'
  );
}
