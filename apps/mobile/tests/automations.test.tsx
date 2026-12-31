import { fireEvent, screen } from 'expo-router/testing-library';
import {
  addMessage,
  createRoom,
  proposeAutomation,
  proposePlan,
  saveAutomation,
  saveFlow,
  type Workspace,
} from '@maxelle/core';
import { controls, heightOf, nameOf, open, settle } from './app';
import { fakePlatform, used } from './fake';

jest.mock('expo-camera', () => ({
  CameraView: jest.requireActual('react-native').View,
  useCameraPermissions: () => [null, jest.fn()],
}));

const press = async (name: string | RegExp, role: 'button' | 'radio' | 'checkbox' = 'button') => {
  await fireEvent.press(screen.getByRole(role, { name }));
  await settle();
};
const news = (workspace: Workspace) =>
  saveAutomation(workspace, {
    id: 'news',
    title: 'News',
    agentId: 'maxelle',
    instruction: 'Read the news',
    days: [1, 2, 3, 4, 5],
    time: '08:00',
  });

test('an automation is made on the phone and waits for a computer', async () => {
  const phone = fakePlatform({ workspace: used() });
  await open(phone.services, '/automations');
  expect(screen.getByText('Nothing on a schedule')).toBeTruthy();
  expect(screen.getByText('Your computer runs them')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: 'New automation' })[0]!);
  await settle();
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Morning plan');
  await fireEvent.changeText(screen.getByLabelText('What should they do?'), 'Plan my day');
  await press('Time, 08:00');
  await press('Hour 07');
  await press('Minutes 15');
  await press('Saturday', 'checkbox');
  await press('Search', 'radio');
  await press('Save');
  expect(phone.services.store.view.workspace.automations).toMatchObject([
    { title: 'Morning plan', days: [1, 2, 3, 4, 5, 6], time: '07:15', web: true, enabled: true },
  ]);
  expect(screen.getByText(/waiting for your computer/)).toBeTruthy();
});

test('blocks are shown as a list and stay through a change', async () => {
  const workspace = saveFlow(news(used()), 'news', {
    flow: [{ id: 'a', type: 'task', title: 'Water the plants' }],
    days: [],
  });
  const phone = fakePlatform({ workspace });
  await open(phone.services, '/automation?id=news');
  expect(screen.getByText('1. Add the task “Water the plants”')).toBeTruthy();
  expect(screen.queryByLabelText('What should they do?')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Garden');
  await press('Save');
  expect(phone.services.store.view.workspace.automations).toMatchObject([
    { title: 'Garden', days: [], flow: [{ type: 'task', title: 'Water the plants' }] },
  ]);
});

test('one is changed, switched off and deleted after a question', async () => {
  const phone = fakePlatform({ workspace: news(used()) });
  const saved = () => phone.services.store.view.workspace.automations;
  await open(phone.services, '/automations');
  await fireEvent(screen.getByRole('switch', { name: 'News' }), 'valueChange', false);
  await settle();
  expect(saved()?.[0]?.enabled).toBe(false);
  await press(/^News, /);
  await press('Delete');
  expect(saved()).toHaveLength(1);
  await press('Delete automation');
  expect(saved()).toHaveLength(0);
});

test('everything on both screens has a name and room for a finger', async () => {
  for (const path of ['/automations', '/automation?id=news']) {
    await open(fakePlatform({ workspace: news(used()) }).services, path);
    for (const control of controls()) {
      expect(nameOf(control)).toBeTruthy();
      // The system sizes its own switch.
      if (control.props.accessibilityRole !== 'switch' && control.type !== 'RCTSwitch')
        expect(heightOf(control)).toBeGreaterThanOrEqual(44);
    }
  }
});

test('the account panel keeps the code and the deletion behind a panel of their own', async () => {
  const phone = fakePlatform({ workspace: used() });
  phone.platform.syncAvailable = true;
  phone.secrets.set(
    'account.session',
    JSON.stringify({
      user: 'u',
      label: 'someone.with.a.long.name@example.com',
      access: 'a',
      refresh: 'r',
      expires: 9e15,
    }),
  );
  phone.secrets.set('account.code', JSON.stringify('AAAAA-BBBBB'));
  const { createServices } = jest.requireActual('../src/services/services');
  await open(createServices(phone.platform), '/settings');
  expect(screen.getByText('someone.with.a.long.name@example.com').props.numberOfLines).toBe(1);
  expect(screen.queryByText('AAAAA-BBBBB')).toBeNull();
  await press('Show sync code');
  expect(screen.getByText('AAAAA-BBBBB')).toBeTruthy();
  await press('Done');
  expect(screen.queryByText(/API key/)).toBeNull();
  await press('Delete the synced copy');
  await press('Keep it');
  expect(screen.queryByText('Delete the synced copy?')).toBeNull();
  await press('Sign out');
  expect(phone.secrets.has('account.session')).toBe(false);
});

const answered = () =>
  addMessage(createRoom(used(), { id: 'r', agentIds: ['maxelle'] }), 'r', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'Here it is.',
  });

test('an automation from a reply is added, changed and undone in the chat', async () => {
  const workspace = proposeAutomation(answered(), 'r', 'm', {
    title: 'Morning news',
    instruction: 'Read the news',
    days: [1, 3, 5],
    time: '08:00',
    web: true,
  });
  const phone = fakePlatform({ workspace });
  const saved = () => phone.services.store.view.workspace.automations ?? [];
  await open(phone.services, '/chat/r');
  expect(screen.getByText('Mon, Wed, Fri at 08:00, uses the web')).toBeTruthy();
  await press('Add');
  expect(saved()).toMatchObject([{ title: 'Morning news', days: [1, 3, 5], enabled: true }]);
  expect(screen.getByText('Automation added')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
  await press('Undo');
  expect(saved()).toHaveLength(0);
  expect(screen.queryByText('Automation added')).toBeNull();
});

test('events that repeat wait for a tap when the computer only proposed them', async () => {
  const workspace = proposePlan(answered(), 'r', 'm', [
    {
      kind: 'event',
      title: 'Training',
      date: '2030-01-07',
      time: '18:00',
      end: '19:00',
      remindMinutes: null,
      repeat: { days: [1, 3, 5], until: '2030-01-18' },
    },
  ]);
  const phone = fakePlatform({ workspace });
  await open(phone.services, '/chat/r');
  expect(screen.getByText('Mon, Wed, Fri, 18:00, until Jan 18')).toBeTruthy();
  await press('Add');
  expect(phone.services.store.view.workspace.events).toHaveLength(6);
  await press('Undo');
  expect(phone.services.store.view.workspace.events).toHaveLength(0);
});
