import assert from 'node:assert/strict';
import test from 'node:test';
import { createTyping, typingMs } from './typing.js';

const wait = () => new Promise((next) => setTimeout(next, typingMs + 40));

function setup() {
  const did: string[] = [];
  const typing = createTyping({
    type: (text) => void (text && did.push(text)),
    press: (name) => void did.push(`<${name}>`),
  });
  return { did, typing };
}

test('letters go out as they are written, and corrections with them', async () => {
  const { did, typing } = setup();
  typing.write('H');
  typing.write('Hel');
  await wait();
  typing.write('Hey');
  await wait();
  typing.write('Hey you');
  typing.enter();
  assert.deepEqual(did, ['Hel', '<Backspace>', 'y', ' you', '<Enter>']);
  typing.write('N');
  await wait();
  assert.equal(did.at(-1), 'N');
});

test('while a step waits for a yes, letters wait too', async () => {
  const { did, typing } = setup();
  typing.write('a');
  await wait();
  typing.hold(true);
  typing.write('abc');
  typing.enter();
  await wait();
  assert.deepEqual(did, ['a']);
  typing.hold(false);
  assert.deepEqual(did, ['a', 'bc']);
  typing.write('abcd');
  typing.forget();
  await wait();
  assert.deepEqual(did, ['a', 'bc']);
});
