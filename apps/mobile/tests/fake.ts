import { createWorkspace, type Workspace } from '@maxelle/core';
import type { SpeechEvent } from '../src/logic/dictation';
import type { Access } from '../src/logic/permissions';
import type { PlaceAlarm, PlacesPlatform } from '../src/logic/places';
import { finishIntro } from '../src/logic/onboarding';
import type { VisitAccess, VisitsPlatform } from '../src/logic/visit-keeper';
import type { RawVisit } from '../src/logic/visits';
import { createServices, type Platform } from '../src/services/services';
import type { Alarm } from '../src/logic/reminders';

export function fakePlatform({
  workspace,
  plan = false,
  consent = plan,
  secrets: held = {},
  reply = 'Done.',
  calendar,
  visits: notices = true,
}: {
  workspace?: Workspace;
  /** The account has the models of a plan. */
  plan?: boolean;
  /** The person already agreed that the phone sends to OpenAI or Anthropic. */
  consent?: boolean;
  secrets?: Record<string, string>;
  reply?: string;
  calendar?: Platform['calendar'];
  /** False on a phone that cannot notice visits. */
  visits?: boolean;
} = {}) {
  const stored = new Map<string, string>();
  if (workspace) stored.set('workspace', JSON.stringify(workspace));
  if (consent) stored.set('prefs', JSON.stringify({ aiAllowed: true }));
  const secrets = new Map(Object.entries(held));
  const alarms: Alarm[][] = [];
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
  const fetch = jest.fn(async () => {
    const bytes = new TextEncoder().encode(
      event({ part: { text: reply } }) + event({ end: { charged: 1 } }),
    );
    let sent = false;
    return {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: async () =>
            sent ? { done: true } : ((sent = true), { done: false, value: bytes }),
          cancel: async () => {},
          releaseLock: () => {},
        }),
      },
    };
  });
  const bytes = new Map<string, string>();
  const names = new Map<string, { id: string; name: string; size: number }>();
  let ids = 0;
  /** What a test says into the phone, and what the app asked of it. */
  const mic = {
    hear: (_event: SpeechEvent) => {},
    allow: jest.fn(async (_language: string) => ''),
    start: jest.fn(),
    stop: jest.fn(),
    cancel: jest.fn(),
  };
  /** Where the pretend phone is, far from anyone, and what it was asked to do. */
  const system = {
    location: 'ask' as Access,
    notifications: 'ask' as Access,
    microphone: 'ask' as Access,
    accuracy: 30,
    vault: null as string | null,
    watched: new Map<string, PlaceAlarm>(),
    delivered: new Set<string>(),
  };
  const places = {
    system: 'ios' as PlacesPlatform['system'],
    reminds: true,
    vault: {
      read: async () => system.vault,
      write: async (value: string) => void (system.vault = value),
      erase: jest.fn(async () => void (system.vault = null)),
    },
    permission: async () => system.location,
    ask: jest.fn(async () => {
      system.location = 'on';
      return true;
    }),
    around: jest.fn(async () => ({ latitude: -48.876667, longitude: -123.393333 })),
    here: jest.fn(async () => ({
      latitude: -48.876667,
      longitude: -123.393333,
      accuracy: system.accuracy,
    })),
    find: jest.fn(async (address: string) =>
      address.includes('nowhere')
        ? undefined
        : { latitude: -48.876667, longitude: -123.393333, label: '1 Ocean Way, Point Nemo' },
    ),
    pending: async () => [...system.watched.keys()],
    add: jest.fn(async (alarm: PlaceAlarm) => void system.watched.set(alarm.id, alarm)),
    cancel: jest.fn(async (ids: string[]) => {
      for (const id of ids) system.watched.delete(id);
    }),
    open: jest.fn(async (_url: string) => {}),
  };
  /** What iOS holds for visits. */
  const noted = {
    access: 'notDetermined' as VisitAccess,
    precise: true,
    /** What the person answers to the question of iOS. */
    answer: 'always' as VisitAccess,
    recording: false,
    inbox: [] as RawVisit[],
    vault: null as string | null,
  };
  const visits = {
    vault: {
      read: async () => noted.vault,
      write: async (value: string) => void (noted.vault = value),
      erase: async () => void (noted.vault = null),
    },
    recorder: {
      start: jest.fn(async () => ((noted.recording = true), 'private-key')),
      resume: async () => {},
      stop: jest.fn(async () => {
        noted.recording = false;
        noted.inbox = [];
      }),
      status: async () => ({ access: noted.access, precise: noted.precise }),
      requestAlways: jest.fn(async () => void (noted.access = noted.answer)),
      read: async () => ({ visits: [...noted.inbox], count: noted.inbox.length }),
      consume: async (count: number) => void noted.inbox.splice(0, count),
    },
  } satisfies VisitsPlatform;
  const platform: Platform = {
    places,
    ...(notices ? { visits } : {}),
    access: {
      notifications: async () => system.notifications,
      microphone: async () => system.microphone,
    },
    files: {
      id: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
      keep: async (file, uri) => void bytes.set(file.id, uri),
      base64: async (file) =>
        bytes.get(file.id)?.split('#')[1] ?? (bytes.has(file.id) ? 'QUJD' : null),
      text: async (file) => (bytes.has(file.id) ? 'the text' : null),
      uri: (file) => bytes.get(file.id) ?? null,
      find: (id) => names.get(id) ?? null,
      write: async (file, data) => {
        names.set(file.id, file);
        bytes.set(file.id, `file:///kept/${file.name}#${data}`);
      },
      share: jest.fn(async () => {}),
      remove: (gone) => gone.forEach((id) => bytes.delete(id)),
    },
    speech: {
      available: true,
      allow: mic.allow,
      start: (language, on) => {
        mic.start(language);
        mic.hear = on;
        return { stop: mic.stop, cancel: mic.cancel };
      },
    },
    storage: {
      read: async (key) => stored.get(key) ?? null,
      write: async (entries) => {
        for (const [key, value] of Object.entries(entries))
          if (value === null) stored.delete(key);
          else stored.set(key, value);
      },
    },
    encrypted: () => true,
    calendar,
    secrets: {
      get: async (name) => secrets.get(name) ?? null,
      set: async (name, value) => void secrets.set(name, value),
      delete: async (name) => void secrets.delete(name),
    },
    notifier: {
      available: true,
      allow: async () => true,
      replace: async (next) => void alarms.push(next),
      pushToken: jest.fn(async () => undefined),
      stopPushes: jest.fn(async () => {}),
      onPushToken: () => {},
      show: jest.fn(async () => {}),
    },
    glance: {
      available: false,
      live: false,
      canTick: false,
      art: async () => '',
      ticked: async () => [],
      show: () => {},
      activities: {
        start: () => undefined,
        update: async () => false,
        end: async () => {},
        ids: () => [],
      },
    },
    authorize: async () => undefined,
    random: (length) => new Uint8Array(length).fill(1),
    fetch: fetch as unknown as Platform['fetch'],
    syncAvailable: false,
    redirectUri: 'maxelle://sign-in',
    visible: () => true,
  };
  const services = createServices(platform);
  if (plan) {
    const { account } = services;
    const billing = { open: true, subscribed: true, credits: 0, models: true };
    const has = {
      state: 'on',
      label: '',
      error: '',
      keys: false,
      plan: 'premium',
      billing,
    } as const;
    jest.spyOn(account, 'status').mockResolvedValue(has);
    jest.spyOn(account, 'sync').mockResolvedValue({ ticket: 't', plan: 'premium' });
    jest.spyOn(account, 'keep').mockResolvedValue(undefined as never);
    jest
      .spyOn(account, 'models')
      .mockImplementation((body) =>
        platform.fetch('plan', { method: 'POST', body: JSON.stringify(body) }),
      );
  }
  return {
    platform,
    services,
    stored,
    secrets,
    alarms,
    fetch,
    bytes,
    mic,
    system,
    places,
    noted,
    visits,
  };
}

const two = (value: number) => String(value).padStart(2, '0');
export const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

/** A phone that has been through the introduction and holds nothing. */
export const used = () => finishIntro(createWorkspace());

export function sample(): Workspace {
  const now = new Date().toISOString();
  return {
    ...createWorkspace(),
    rooms: [
      {
        id: 'r1',
        title: 'This week',
        agentIds: ['maxelle'],
        createdAt: now,
        messages: [
          { id: 'm1', role: 'user', agentId: '', text: 'Bread today', createdAt: now },
          {
            id: 'm2',
            role: 'assistant',
            agentId: 'maxelle',
            text: 'On your list.',
            createdAt: now,
          },
        ],
      },
    ],
    tasks: [
      {
        id: 't1',
        title: 'Water the plants',
        agentId: '',
        date: day(0),
        time: '',
        reminderAt: '',
        done: false,
        source: null,
      },
    ],
    events: [
      { id: 'e1', title: 'Vet', date: day(1), start: '17:00', end: '17:45', reminderAt: '' },
      {
        id: 'e2',
        title: 'Landlord call',
        date: day(1),
        start: '17:00',
        end: '17:30',
        reminderAt: '',
      },
    ],
  };
}
