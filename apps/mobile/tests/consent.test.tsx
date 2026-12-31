import { act, fireEvent, screen } from 'expo-router/testing-library';
import { open, settle } from './app';
import { fakePlatform, used } from './fake';

const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const card = () => screen.queryByRole('header', { name: 'Send to OpenAI or Anthropic?' });

async function asked(syncing = true) {
  const phone = fakePlatform({ workspace: used(), plan: true, consent: false, reply: 'Hello.' });
  if (!syncing)
    jest.spyOn(phone.services.account, 'status').mockResolvedValue({
      ...(await phone.services.account.status()),
      state: 'off',
    });
  await open(phone.services, '/chat/new');
  await fireEvent.changeText(screen.getByLabelText('Message'), 'Good morning');
  await press('Send');
  const room = () => phone.services.store.view.workspace.rooms[0]!;
  return { ...phone, room, sent: () => phone.services.account.models };
}

test('nothing goes to the plan before Allow, and the reply starts after it', async () => {
  const { sent, room, stored } = await asked();
  expect(card()).toBeTruthy();
  expect(sent()).not.toHaveBeenCalled();
  expect(room().messages.map(({ text }) => text)).toEqual(['Good morning']);
  expect(room().messages[0]!.ask).toBeUndefined();
  await press('Allow');
  expect(card()).toBeNull();
  // Which model suits it, then the reply.
  expect(sent()).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Hello.')).toBeTruthy();
  expect(JSON.parse(stored.get('prefs')!).aiAllowed).toBe(true);
});

test('after Not now the computer is asked, and the plan gets nothing', async () => {
  const { sent, room } = await asked();
  await press('Not now');
  expect(card()).toBeNull();
  expect(sent()).not.toHaveBeenCalled();
  expect(room().messages[0]!.ask).toBeTruthy();
});

test('without syncing the card stays within reach after Not now', async () => {
  const { sent, room, services } = await asked(false);
  expect(services.cloud.snapshot().state).toBe('off');
  await press('Not now');
  expect(card()).toBeNull();
  expect(screen.getByText(/Nothing was sent to OpenAI or Anthropic/)).toBeTruthy();
  expect(room().messages[0]!.ask).toBeUndefined();
  await press('Answer on this phone');
  expect(card()).toBeTruthy();
  expect(sent()).not.toHaveBeenCalled();
});

test('the switch in Settings takes the yes back, and nothing more is sent', async () => {
  const { sent, services, stored } = await asked();
  await press('Allow');
  await act(async () => void (await services.allowAi(false)));
  await open(services, '/settings');
  const toggle = screen.getByRole('switch', { name: 'Send to OpenAI or Anthropic' });
  expect(toggle.props.value).toBe(false);
  await act(async () => void fireEvent(toggle, 'valueChange', true));
  await settle();
  await act(async () => void fireEvent(toggle, 'valueChange', false));
  await settle();
  expect(JSON.parse(stored.get('prefs')!).aiAllowed).toBe(false);
  await open(services, `/chat/${services.store.view.workspace.rooms[0]!.id}`);
  await fireEvent.changeText(screen.getByLabelText('Message'), 'And now?');
  await press('Send');
  expect(card()).toBeTruthy();
  expect(sent()).toHaveBeenCalledTimes(2);
});

test('someone who used the app before is asked too', async () => {
  const phone = fakePlatform({ workspace: used(), plan: true, consent: false });
  await phone.platform.storage.write({ prefs: JSON.stringify({ works: 'phone' }) });
  await phone.services.start();
  expect(phone.services.phone.snapshot().aiAllowed).toBe(false);
});
