import { fireEvent, screen } from 'expo-router/testing-library';
import { approvalText } from '@maxelle/core';
import { createServices } from '../src/services/services';
import { open, settle } from './app';
import { fakePlatform, used } from './fake';

const mockAllowed = jest.fn(async () => ({ granted: true }));
jest.mock('expo-camera', () => ({
  CameraView: jest.requireActual('react-native').View,
  useCameraPermissions: () => [null, mockAllowed],
}));

const computer = { id: 'mac', name: 'Studio Mac' };
const code = approvalText({ computer, secret: 'a'.repeat(64) });

const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const typeIn = async (value: string) => {
  await fireEvent.changeText(screen.getByLabelText('Code from your computer'), value);
  await press('Use this code');
};
const app = async () => {
  const { platform, secrets } = fakePlatform({ workspace: used() });
  const services = createServices({ ...platform, syncAvailable: true });
  const session = { user: 'u', label: '', access: 'a', refresh: 'r', expires: Date.now() + 9e6 };
  secrets.set('account.session', JSON.stringify(session));
  jest.spyOn(services.account, 'status').mockResolvedValue({
    state: 'on',
    label: '',
    error: '',
    keys: false,
    plan: 'basic',
  });
  await open(services, '/settings');
  await settle();
  return services;
};
const approvers = (services: Awaited<ReturnType<typeof app>>) =>
  services.phone.snapshot().approvers;

test('the card offers only scanning, and the code is typed inside the camera', async () => {
  const services = await app();
  expect(screen.getByText('No computers yet.')).toBeTruthy();
  expect(screen.queryByLabelText('Code from your computer')).toBeNull();
  await press('Scan to approve');
  expect(screen.getByTestId('camera')).toBeTruthy();
  await press('Type it instead');
  expect(screen.queryByTestId('camera')).toBeNull();
  expect(screen.getByLabelText('Code from your computer').props.secureTextEntry).toBe(true);
  await press('Use the camera');
  expect(screen.getByTestId('camera')).toBeTruthy();

  await press('Type it instead');
  await typeIn('nonsense');
  expect(screen.getByText(/not the code your computer shows/)).toBeTruthy();
  expect(screen.getByLabelText('Code from your computer')).toBeTruthy();
  await typeIn(code);
  expect(screen.queryByLabelText('Code from your computer')).toBeNull();
  expect(approvers(services)).toEqual([computer]);
  expect(screen.getByText('Studio Mac')).toBeTruthy();
});

test('a scanned code is taken, and a computer is removed only after asking', async () => {
  const services = await app();
  await press('Scan to approve');
  await fireEvent(screen.getByTestId('camera'), 'barcodeScanned', { data: code });
  await settle();
  expect(approvers(services)).toEqual([computer]);

  await press('Remove Studio Mac');
  await press('Keep it');
  expect(approvers(services)).toEqual([computer]);
  await press('Remove Studio Mac');
  await press('Remove computer');
  expect(approvers(services)).toEqual([]);
  expect(screen.getByText('No computers yet.')).toBeTruthy();
});

test('a refused camera opens the typing at once', async () => {
  mockAllowed.mockResolvedValueOnce({ granted: false });
  await app();
  await press('Scan to approve');
  expect(screen.queryByTestId('camera')).toBeNull();
  expect(screen.getByText('Maxelle may not use the camera.')).toBeTruthy();
  expect(screen.getByLabelText('Code from your computer')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Use the camera' })).toBeNull();
  await press('Cancel');
  expect(screen.queryByLabelText('Code from your computer')).toBeNull();
});

test('a camera that does not start opens the typing', async () => {
  await app();
  await press('Scan to approve');
  await fireEvent(screen.getByTestId('camera'), 'mountError', { message: 'busy' });
  await settle();
  expect(screen.getByText('The camera did not start.')).toBeTruthy();
  expect(screen.getByLabelText('Code from your computer')).toBeTruthy();
});
