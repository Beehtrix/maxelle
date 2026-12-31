import { act, fireEvent, screen } from 'expo-router/testing-library';
import {
  addMessage,
  createRoom,
  createRoomGroup,
  moveRoom,
  setRoomPinned,
  type Workspace,
} from '@maxelle/core';
import { open, settle } from './app';
import { fakePlatform, used } from './fake';

function grouped(): Workspace {
  let state = used();
  for (const [id, title] of [
    ['a', 'Offer'],
    ['b', 'Flights'],
    ['c', 'Garden'],
  ] as const)
    state = createRoom(state, { id, title, agentIds: ['maxelle'] });
  state = addMessage(state, 'b', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'Booked.',
    createdAt: new Date(Date.now() + 60_000),
  });
  state = createRoomGroup(state, { id: 'w', name: 'Work' });
  state = createRoomGroup(state, { id: 'e', name: 'Empty' });
  state = moveRoom(state, 'b', 'w');
  return setRoomPinned(state, 'c', true);
}

const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const hold = async (name: string | RegExp) => {
  await fireEvent(screen.getByRole('button', { name }), 'longPress');
  await settle();
};
const app = async (byGroup = true) => {
  const phone = fakePlatform({ workspace: grouped() });
  phone.stored.set('prefs', JSON.stringify({ chatsByGroup: byGroup }));
  await open(phone.services, '/chats');
  return { ...phone, state: () => phone.services.store.view.workspace };
};
const shown = () =>
  screen
    .getAllByRole('button')
    .map((node) => String(node.props.accessibilityLabel).split(',')[0])
    .filter((name) => ['Offer', 'Flights', 'Garden', 'Work', 'Empty'].includes(name!));

test('the newest conversation is on top until the person chooses groups', async () => {
  const phone = await app(false);
  expect(shown()).toEqual(['Garden', 'Flights', 'Offer']);
  expect(screen.getByRole('button', { name: /^Flights, Work, / })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: 'By group' }));
  await settle();
  expect(shown()).toEqual(['Garden', 'Work', 'Flights', 'Empty', 'Offer']);
  expect(JSON.parse(phone.stored.get('prefs')!).chatsByGroup).toBe(true);
});

test('shows pinned, then the groups, then the rest', async () => {
  await app();
  expect(shown()).toEqual(['Garden', 'Work', 'Flights', 'Empty', 'Offer']);
  expect(screen.getByRole('button', { name: 'Empty, 0 chats' })).toBeTruthy();
});

test('closes a group, keeps the unread dot and remembers it on this phone', async () => {
  const phone = await app();
  const header = () => screen.getByRole('button', { name: /^Work,/ });
  expect(header().props.accessibilityState).toMatchObject({ expanded: true });
  expect(screen.queryByTestId('unread')).toBeNull();
  await press(/^Work,/);
  expect(header().props.accessibilityState).toMatchObject({ expanded: false });
  expect(screen.queryByRole('button', { name: /^Flights,/ })).toBeNull();
  expect(screen.getByTestId('unread')).toBeTruthy();
  expect(JSON.parse(phone.stored.get('prefs')!).foldedGroups).toEqual(['w']);

  await fireEvent.changeText(screen.getByLabelText('Search'), 'booked');
  await settle();
  expect(shown()).toEqual(['Flights']);
});

test('moves a chat to a group, out of it and into a new one', async () => {
  const phone = await app();
  const groupOf = () => phone.state().rooms.find((room) => room.id === 'a')!.groupId;
  await hold(/^Offer,/);
  await press('Move to group');
  await press('Work');
  expect(groupOf()).toBe('w');
  await hold(/^Offer,/);
  await press('Move to group');
  await press('No group');
  expect(groupOf()).toBeUndefined();
  await act(async () =>
    fireEvent(screen.getByRole('button', { name: /^Offer,/ }), 'accessibilityAction', {
      nativeEvent: { actionName: 'group' },
    }),
  );
  await settle();
  await press('New group');
  await fireEvent.changeText(screen.getByLabelText('Group name'), 'Home');
  await press('Create and move');
  const home = phone.state().roomGroups!.find((group) => group.name === 'Home')!;
  expect(groupOf()).toBe(home.id);
});

test('renames a group and deletes it after asking, keeping its chats', async () => {
  const phone = await app();
  await hold(/^Work,/);
  await press('Rename group');
  await fireEvent.changeText(screen.getByLabelText('Group name'), 'Trips');
  await press('Save');
  expect(phone.state().roomGroups![0]!.name).toBe('Trips');

  await act(async () =>
    fireEvent(screen.getByRole('button', { name: /^Trips,/ }), 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    }),
  );
  await settle();
  expect(screen.getByText('Its chats are kept.')).toBeTruthy();
  expect(phone.state().roomGroups).toHaveLength(2);
  await press('Delete group');
  expect(phone.state().roomGroups!.map((group) => group.name)).toEqual(['Empty']);
  expect(phone.state().rooms).toHaveLength(3);
  expect(screen.getByRole('button', { name: /^Flights,/ })).toBeTruthy();
});
