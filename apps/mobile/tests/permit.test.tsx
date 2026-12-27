import { addMessage, createRoom, setPermit, type MessagePermit } from '@maxelle/core';
import { fireEvent, screen } from 'expo-router/testing-library';
import { AppState, Linking } from 'react-native';
import type { Platform } from '../src/services/services';
import { open, settle } from './app';
import { fakePlatform, used } from './fake';

jest.mock('expo-camera', () => ({
  CameraView: jest.requireActual('react-native').View,
  useCameraPermissions: () => [null, async () => ({ granted: true })],
}));

const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const chat = (
  permit: MessagePermit,
  reply = 'Bistro is the nearest.',
  calendar?: Platform['calendar'],
) => {
  let workspace = used();
  workspace = { ...workspace, settings: { ...workspace.settings, provider: 'anthropic' } };
  workspace = createRoom(workspace, { id: 'r', agentIds: ['maxelle'] });
  workspace = addMessage(workspace, 'r', { role: 'user', text: 'Find a cafe near me' });
  workspace = addMessage(workspace, 'r', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'I need to know where you are for this.',
  });
  workspace = setPermit(workspace, 'r', 'm', permit);
  return fakePlatform({ workspace, keys: { 'key.anthropic': 'sk-test' }, reply, calendar });
};
const location = { state: 'asked', kind: 'location', device: 'phone' } as const;
const permitOf = (phone: ReturnType<typeof chat>) =>
  phone.services.store.view.workspace.rooms
    .find(({ id }) => id === 'r')!
    .messages.find(({ id }) => id === 'm')!.permit!.state;

test('turning it on in the chat goes on with the request', async () => {
  const phone = chat(location);
  await open(phone.services, '/chat/r');
  expect(phone.places.ask).not.toHaveBeenCalled();
  await press('Turn on');
  expect(phone.places.ask).toHaveBeenCalledTimes(1);
  expect(permitOf(phone)).toBe('on');
  expect(screen.getByText('Bistro is the nearest.')).toBeTruthy();
  expect(JSON.stringify(phone.fetch.mock.calls)).toContain('It is allowed now');
});

test('after a refusal the settings are one tap away, and coming back goes on', async () => {
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  const listen = jest.spyOn(AppState, 'addEventListener');
  const phone = chat(location);
  phone.system.location = 'off';
  await open(phone.services, '/chat/r');
  await press('Open settings');
  expect(settings).toHaveBeenCalledTimes(1);
  expect(permitOf(phone)).toBe('asked');
  phone.system.location = 'on';
  for (const [, change] of listen.mock.calls) change('active');
  await settle();
  await settle();
  expect(permitOf(phone)).toBe('on');
  expect(screen.getByText('Bistro is the nearest.')).toBeTruthy();
});

test('it can stay off, and the computer is allowed only at the computer', async () => {
  const phone = chat(location);
  await open(phone.services, '/chat/r');
  await press('Not now');
  expect(screen.getByText('Location stays off.')).toBeTruthy();
  expect(phone.fetch).not.toHaveBeenCalled();
});

test('a permission of the computer has no button here', async () => {
  await open(chat({ state: 'asked', kind: 'computer', device: 'computer' }).services, '/chat/r');
  expect(screen.getByText(/Turn it on in this chat on your computer/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
});

test('an agent that looks around without permission leaves the box', async () => {
  const phone = chat(
    { ...location, state: 'declined' },
    '```maxelle-nearby\n{"query":"cafe"}\n```',
  );
  phone.system.location = 'off';
  Object.assign(phone.places, { nearby: jest.fn(async () => []) });
  await open(phone.services, '/chat/r');
  await phone.services.replier.answer('r', ['maxelle']);
  await settle();
  const last = phone.services.store.view.workspace.rooms.find(({ id }) => id === 'r')!.messages;
  expect(last.at(-1)!.permit).toEqual(location);
  expect(last.at(-1)!.nearby).toBeUndefined();
  expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
});

test('an event asked for goes to the calendar of the phone once that is on', async () => {
  let state: 'granted' | 'undetermined' = 'undetermined';
  const create = jest.fn(async () => 'copy');
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const plan = [{ kind: 'event', title: 'Dentist', date, time: '15:00' }];
  const phone = chat(
    { ...location, kind: 'calendar' },
    'Added.\n```maxelle-plan\n' + JSON.stringify(plan) + '\n```',
    {
      possible: ['apple'],
      permission: async () => state,
      request: async () => (state = 'granted'),
      targets: async () => (state === 'granted' ? { apple: { id: 'home', all: ['home'] } } : {}),
      list: async () => [],
      get: async () => undefined,
      create,
      update: async () => {},
      remove: async () => {},
      openSettings: async () => {},
    },
  );
  await open(phone.services, '/chat/r');
  await press('Turn on');
  await settle();
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith('home', expect.objectContaining({ title: 'Dentist' }));
});
