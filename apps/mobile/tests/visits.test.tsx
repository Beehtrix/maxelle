import { addTask, setPlaceOf } from '@maxelle/core';
import { fireEvent, screen } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import { controls, heightOf, nameOf, open, settle } from './app';
import { fakePlatform, used } from './fake';
import { randomFillSync, randomUUID } from 'node:crypto';
import { subtle } from '../src/logic/webcrypto';

// The Web Crypto the phone itself uses, so what is sent is made as on a phone.
Object.defineProperty(globalThis, 'crypto', {
  configurable: true,
  value: { subtle, getRandomValues: randomFillSync, randomUUID },
});

const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
const flip = async (name: string, value: boolean) => {
  await fireEvent(screen.getByRole('switch', { name }), 'valueChange', value);
  await settle();
};
const nemo = { latitude: -48.876667, longitude: -123.393333 };
const computer = { id: 'laptop', name: 'Laptop' };
const paired = { approve: JSON.stringify([{ computer, secret: 'pairing-secret' }]) };

/** A phone with one named place, whose point it knows. */
function phone(secrets: Record<string, string> = {}) {
  const workspace = setPlaceOf(addTask(used(), { id: 't1', title: 'Stretch' }), 'task', 't1', {
    name: 'Gym',
  });
  const made = fakePlatform({ workspace, secrets });
  made.system.vault = JSON.stringify({
    points: { [workspace.places![0]!.id]: { ...nemo, radius: 200 } },
    planned: {},
    fired: {},
  });
  return made;
}

async function turnOn() {
  await flip('Places I visit', true);
  await fireEvent.press(screen.getByRole('checkbox', { name: 'I am 16 or older.' }));
  await press('Turn on Places I visit');
}

/** Two visits iOS noticed after the switch was turned on, one at no known place. */
function visited(made: ReturnType<typeof phone>) {
  const at = Date.now() + 1000;
  const offset = -new Date().getTimezoneOffset();
  made.noted.inbox.push(
    { arrival: at, departure: null, ...nemo, accuracy: 30, offset },
    {
      arrival: at + 600_000,
      departure: null,
      latitude: -48.854321,
      longitude: -123.393333,
      accuracy: 30,
      offset,
    },
  );
}

describe('places I visit', () => {
  test('is off until the person agrees, and iOS is asked on a screen of its own', async () => {
    const made = phone();
    await open(made.services, '/settings');
    expect(
      screen.getByText('Off. Your phone can note where you go and suggest routines.'),
    ).toBeTruthy();
    await flip('Places I visit', true);
    expect(screen.getByText('Notice the places you visit')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn on Places I visit' })).toBeDisabled();
    await press('Not now');
    expect(made.visits.recorder.start).not.toHaveBeenCalled();
    expect(screen.queryByTestId('routines')).toBeNull();

    await turnOn();
    expect(made.visits.recorder.requestAlways).not.toHaveBeenCalled();
    expect(screen.getByText(/iPhone will now ask about your location/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /not now|cancel/i })).toBeNull();
    await press('Continue');
    expect(made.visits.recorder.requestAlways).toHaveBeenCalledTimes(1);
    expect(screen.getByText('On. Your phone notes where you go.')).toBeTruthy();
    expect(screen.queryByText(/keeps no record of where you go/)).toBeNull();
    expect(JSON.parse(made.stored.get('visits.consent')!).a).toMatchObject({
      on: true,
      textVersion: '2026-12-25',
    });
  });

  test.each([
    ['whenInUse', /only while you use it, so visits are not noticed/],
    ['denied', /Location is off for Maxelle, so visits are not noticed/],
  ] as const)(
    'says it plainly when the answer is %s, and leads to Settings',
    async (answer, said) => {
      const made = phone();
      made.noted.answer = answer;
      const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
      await open(made.services, '/settings');
      await turnOn();
      await press('Continue');
      expect(screen.getByText(said)).toBeTruthy();
      await press('Open settings for Places I visit');
      expect(settings).toHaveBeenCalled();
    },
  );

  test('has a log, a sign in Your places, naming, leaving out and deleting', async () => {
    const made = phone();
    await open(made.services, '/places');
    expect(screen.getByText(/nothing about where you go/)).toBeTruthy();
    await made.services.visits.turnOn();
    await made.services.visits.allow();
    visited(made);
    await made.services.visits.tick();
    await settle();
    expect(screen.queryByText(/nothing about where you go/)).toBeNull();
    await press('Places I visit, On. Your phone notes where you go.');
    expect(screen.getByText('Recording is on')).toBeTruthy();

    await press(/^Unnamed place/);
    await fireEvent.changeText(screen.getByLabelText('Name of the place'), 'Clinic');
    await press('Save name');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await settle();
    expect(screen.getByRole('button', { name: /^Clinic/ })).toBeTruthy();

    await press(/^Clinic/);
    await press("Don't notice this place");
    expect(screen.queryByRole('button', { name: /^Clinic/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Notice again, Clinic' })).toBeTruthy();

    for (const control of controls())
      expect({ name: nameOf(control), tall: heightOf(control) >= 44 }).toEqual({
        name: nameOf(control),
        tall: true,
      });
    await press('Delete all visits');
    await press('Yes, delete all');
    expect(screen.getByText('No visits yet')).toBeTruthy();
    // The workspace knows the names of places, and nothing of the visits.
    expect(JSON.stringify(made.services.store.view.workspace)).not.toMatch(/48\.8|123\.3|visit/i);
  });

  test('offers sending to a paired computer only while on, after its own consent', async () => {
    const made = phone(paired);
    await open(made.services, '/settings');
    const name = 'Send visits to my computer, Laptop';
    expect(screen.queryByRole('switch', { name })).toBeNull();
    await turnOn();
    await press('Continue');
    await flip(name, true);
    expect(screen.getByText('Send visits to Laptop?')).toBeTruthy();
    await press('Keep them on this phone');
    expect(screen.getByRole('switch', { name }).props.value).toBe(false);
    await flip(name, true);
    await press('Send visits');
    expect(screen.getByRole('switch', { name }).props.value).toBe(true);
    await flip('Places I visit', false);
    await press('Turn off and delete');
    expect(made.visits.recorder.stop).toHaveBeenCalled();
    expect(made.noted.vault).toBeNull();
    expect(made.secrets.has('visits.key')).toBe(false);
    const consent = JSON.parse(made.stored.get('visits.consent')!);
    expect(consent.a.on).toBe(false);
    expect(consent.b.laptop.on).toBe(false);
  });

  test('shows a routine inside the app, and writes nothing until the person saves it', async () => {
    const made = phone();
    await open(made.services, '/');
    await made.services.visits.turnOn();
    await made.services.visits.allow();
    visited(made);
    await made.services.visits.tick();
    const offer = {
      id: 'visit:"Gym":1',
      title: 'Plan for Mondays at Gym?',
      why: { what: 'You got to Gym around 18:00 on 3 Mondays.' },
      routine: { place: 'Gym', weekday: 1, time: '18:00', days: [] },
    };
    const asked: string[] = [];
    made.services.visits.setRunner(async ({ op }) => {
      asked.push(op);
      return { state: {} as never, ...(op === 'offer' ? { offer: offer as never } : {}) };
    });
    await settle();
    await press('Suggestion: Plan for Mondays at Gym?');
    await press('Add as a task');
    expect(asked).toEqual(['offer', 'answer']);
    expect(screen.getByLabelText('Title').props.value).toBe('Gym');
    expect(made.services.store.view.workspace.tasks).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Suggestion/ })).toBeNull();
  });

  test('is absent where the phone cannot notice visits', async () => {
    const made = fakePlatform({ workspace: used(), visits: false });
    await open(made.services, '/settings');
    expect(screen.queryByRole('switch', { name: 'Places I visit' })).toBeNull();
  });
});
