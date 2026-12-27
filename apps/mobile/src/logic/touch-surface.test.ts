import assert from 'node:assert/strict';
import test from 'node:test';
import { createTouch, whole } from './touch-surface.js';

function setup(mine = true) {
  let now = 1000;
  let zoom = whole;
  const did: unknown[][] = [];
  const touch = createTouch({
    hands: {
      tap: (x, y, button) => did.push(['tap', x, y, button]),
      drag: (from, to) => did.push(['drag', ...from, ...to]),
      wheel: (x, y, dx, dy) => did.push(['wheel', x, y, dx, dy]),
    },
    size: () => ({ width: 400, height: 200, full: 1600 }),
    mine: () => mine,
    zoomed: (next) => (zoom = next),
    now: () => now,
  });
  return { touch, did, zoom: () => zoom, pass: (ms: number) => void (now += ms) };
}

test('a tap clicks, holding is a right click, and holding then moving drags', () => {
  const s = setup();
  s.touch.down([{ x: 100, y: 50 }]);
  s.touch.move([{ x: 103, y: 52 }]);
  s.touch.up();
  s.touch.down([{ x: 100, y: 50 }]);
  s.pass(600);
  s.touch.up();
  s.touch.down([{ x: 100, y: 50 }]);
  s.pass(600);
  s.touch.move([{ x: 300, y: 100 }]);
  s.touch.up();
  assert.deepEqual(s.did, [
    ['tap', 0.25, 0.25, 'left'],
    ['tap', 0.25, 0.25, 'right'],
    ['drag', 0.25, 0.25, 0.75, 0.5],
  ]);
});

test('one finger scrolls by the way it went, in a few steps', () => {
  const s = setup();
  s.touch.down([{ x: 200, y: 150 }]);
  for (let y = 140; y >= 50; y -= 10) {
    s.pass(16);
    s.touch.move([{ x: 200, y }]);
  }
  s.touch.up();
  assert.ok(s.did.length < 6);
  assert.ok(s.did.every(([kind, x, y]) => kind === 'wheel' && x === 0.5 && y === 0.75));
  assert.equal(
    s.did.reduce((sum, [, , , , dy]) => sum + Number(dy), 0),
    400,
  );
});

test('two fingers bring a part closer, and a tap there still hits the same place', () => {
  const s = setup();
  s.touch.down([{ x: 150, y: 100 }]);
  s.touch.down([
    { x: 150, y: 100 },
    { x: 250, y: 100 },
  ]);
  s.touch.move([
    { x: 100, y: 100 },
    { x: 300, y: 100 },
  ]);
  s.touch.up();
  assert.deepEqual(s.zoom(), { scale: 2, x: -200, y: -100 });
  assert.deepEqual(s.did, []);
  s.touch.down([{ x: 0, y: 0 }]);
  s.touch.up();
  assert.deepEqual(s.did, [['tap', 0.25, 0.25, 'left']]);
  // Closer than the whole, one finger moves the picture, and never past its edge.
  s.touch.down([{ x: 0, y: 0 }]);
  s.touch.move([{ x: 390, y: 20 }]);
  s.touch.up();
  assert.deepEqual(s.zoom(), { scale: 2, x: 0, y: -80 });
  assert.equal(s.did.length, 1);
});

test('without control nothing reaches the computer', () => {
  const s = setup(false);
  s.touch.down([{ x: 10, y: 10 }]);
  s.touch.up();
  s.touch.down([{ x: 10, y: 10 }]);
  s.touch.move([{ x: 10, y: 100 }]);
  s.touch.up();
  assert.deepEqual(s.did, []);
});
