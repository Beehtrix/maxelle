import { screen, fireEvent } from 'expo-router/testing-library';
import {
  addMessage,
  askComputer,
  claimAsks,
  createRoom,
  endAsk,
  setAgentModel,
  type Workspace,
} from '@maxelle/core';
import { open, settle } from './app';
import { fakePlatform, used } from './fake';

jest.mock('expo-camera', () => ({
  CameraView: jest.requireActual('react-native').View,
  useCameraPermissions: () => [null, jest.fn()],
}));

const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const said = (workspace = used()) =>
  addMessage(createRoom(workspace, { id: 'r', title: 'Trip', agentIds: ['maxelle'] }), 'r', {
    id: 'm',
    role: 'user',
    text: 'Plan it.',
  });
const asked = (ago = 0) => askComputer(said(), 'r', ['maxelle'], new Date(Date.now() - ago));
const show = async (workspace: Workspace, plan = false) => {
  const phone = fakePlatform({ workspace, plan });
  await open(phone.services, '/chat/r');
  return { phone, ask: () => phone.services.store.view.workspace.rooms[0]?.messages[0]?.ask };
};

test('says which computer works on the answer', async () => {
  await show(claimAsks(asked(), { id: 'mac', name: 'MacBook' }));
  expect(screen.getByText('Working on MacBook…')).toBeTruthy();
});

test('a computer that stays silent can be given up on', async () => {
  const { ask } = await show(asked(120_000));
  expect(screen.getByText(/has not answered yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Answer on this phone' })).toBeNull();
  await press('Stop waiting');
  expect(ask()).toBeUndefined();
});

test('the phone takes over with its own key after a failure', async () => {
  const failed = endAsk(askComputer(said(), 'r', ['maxelle']), 'm', 'Sign in to Claude again.');
  const { phone, ask } = await show(failed, true);
  expect(screen.getByText('Sign in to Claude again.')).toBeTruthy();
  await press('Answer on this phone');
  expect(ask()).toBeUndefined();
  // Which model suits it, then the reply.
  expect(phone.fetch).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Done.')).toBeTruthy();
});

test.each(['ollama', 'own-groq', 'openai', 'claude-sdk'])(
  'an agent on %s never answers through the cloud',
  async (id) => {
    const local = setAgentModel(said(), 'maxelle', { provider: id, model: 'llama3.2' });
    const { phone } = await show(local, true);
    await phone.services.answer('r', ['maxelle'], true);
    await settle();
    expect(phone.fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/only the computer can answer/)).toBeTruthy();
  },
);

test('a key an earlier version kept on the phone is deleted and nothing is sent with it', async () => {
  const phone = fakePlatform({
    workspace: said(),
    secrets: { 'key.openai': 'sk-old', other: 'x' },
  });
  await open(phone.services, '/chat/r');
  expect([...phone.secrets.keys()]).toEqual(['other']);
  await phone.services.answer('r', ['maxelle']);
  await settle();
  expect(phone.fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Turn on syncing in Settings/)).toBeTruthy();
});
