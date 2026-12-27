import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './index.js';
import { parseWorkspace } from './decode.js';

const reply = (block: string) => 'I need this.\n```maxelle-permission\n' + block + '\n```';
const chat = (permit?: core.MessagePermit) => {
  let state = core.createRoom(core.createWorkspace(), { id: 'r', agentIds: ['maxelle'] });
  state = core.addMessage(state, 'r', {
    id: 'm',
    role: 'assistant',
    agentId: 'maxelle',
    text: 'I need this.',
  });
  return permit ? core.setPermit(state, 'r', 'm', permit) : state;
};
const permitOf = (state: core.Workspace) => state.rooms[0]!.messages[0]!.permit;

test('an agent can ask only for what is off', () => {
  const off = ['notifications', 'calendar'] as const;
  assert.deepEqual(core.extractPermit(reply('{"need":"calendar"}'), off), {
    text: 'I need this.',
    need: 'calendar',
  });
  for (const block of ['{"need":"microphone"}', '{"need":"computer"}', 'null', '{}', 'words'])
    assert.deepEqual(core.extractPermit(reply(block), off), { text: 'I need this.' });
  assert.deepEqual(core.extractPermit('No block.', off), { text: 'No block.' });
  assert.equal(
    core.extractPermit('Yes.\nmaxelle-permission {"need":"calendar"}', off).need,
    'calendar',
  );
});

test('the box survives a restart, and one this version does not know is left out', () => {
  const permit = { state: 'asked', kind: 'location', device: 'phone' } as const;
  const saved = JSON.parse(JSON.stringify(chat(permit)));
  assert.deepEqual(permitOf(parseWorkspace(saved)), permit);
  saved.rooms[0].messages[0].permit.kind = 'contacts';
  assert.equal(permitOf(parseWorkspace(saved)), undefined);
});

test('a switch turned on elsewhere closes the box of this computer only', () => {
  const asked = { state: 'asked', kind: 'computer', device: 'computer' } as const;
  const on = (state: core.Workspace) => core.setConsent(state, { computerControl: true });
  assert.equal(permitOf(on(chat(asked)))!.state, 'on');
  assert.equal(permitOf(core.setConsent(chat(asked), { cloudMemory: true }))!.state, 'asked');
  assert.equal(permitOf(on(chat({ ...asked, state: 'declined' })))!.state, 'declined');
});

test('a reminder that would never show asks once', () => {
  const item = {
    kind: 'task',
    title: 'Call',
    date: '2027-01-02',
    time: '10:00',
    end: '',
    remindMinutes: 0,
  } as const;
  const plan = { state: 'added' as const, items: [item], refs: [] };
  assert.equal(core.remindsInVain(chat(), plan, 'phone'), true);
  assert.equal(
    core.remindsInVain(chat(), { ...plan, items: [{ ...item, time: '' }] }, 'phone'),
    false,
  );
  const declined = chat({ state: 'declined', kind: 'notifications', device: 'phone' });
  assert.equal(core.remindsInVain(declined, plan, 'phone'), false);
  assert.equal(core.remindsInVain(declined, plan, 'computer'), true);
});
