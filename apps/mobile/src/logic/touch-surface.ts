import type { Hands } from './live.js';

export interface Finger {
  x: number;
  y: number;
}
/** How the picture lies in its frame: how many times larger, and moved by this much. */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}
export const whole: Zoom = { scale: 1, x: 0, y: 0 };

const largest = 6;
/** Less than this is a finger that trembles. */
const slack = 8;
export const holdMs = 450;
/** Scrolling goes out in steps of this length. */
const stepMs = 60;

export interface TouchOptions {
  hands: Pick<Hands, 'tap' | 'drag' | 'wheel'>;
  /** The size of the frame on this phone, and how wide the picture is on the computer. */
  size(): { width: number; height: number; full: number };
  /** Whether touches do something on the computer, or only move the picture here. */
  mine(): boolean;
  zoomed(zoom: Zoom): void;
  now?: () => number;
}

/**
 * Fingers on the picture of a computer. A tap clicks, a drag scrolls, two fingers bring a part
 * closer, and holding still first makes it a right click, or a drag on the computer when it moves.
 */
export function createTouch({ hands, size, mine, zoomed, now = Date.now }: TouchOptions) {
  let zoom = whole;
  let start: (Finger & { at: number }) | undefined;
  let last: Finger = { x: 0, y: 0 };
  let kind: 'tap' | 'pan' | 'drag' | 'pinch' = 'tap';
  let spread = 0;
  let owed = { x: 0, y: 0, at: 0 };

  const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  const spot = ({ x, y }: Finger): [x: number, y: number] => {
    const { width, height } = size();
    return [
      within((x - zoom.x) / (width * zoom.scale), 0, 1),
      within((y - zoom.y) / (height * zoom.scale), 0, 1),
    ];
  };
  function lay(scale: number, x: number, y: number): void {
    const { width, height } = size();
    zoom = {
      scale,
      x: within(x, width * (1 - scale), 0),
      y: within(y, height * (1 - scale), 0),
    };
    zoomed(zoom);
  }
  const between = ([a, b]: Finger[]) => ({
    x: (a!.x + b!.x) / 2,
    y: (a!.y + b!.y) / 2,
    spread: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)),
  });
  function scroll(): void {
    if (start && (owed.x || owed.y)) hands.wheel(...spot(start), owed.x, owed.y);
    owed = { x: 0, y: 0, at: now() };
  }

  return {
    down(fingers: Finger[]): void {
      if (fingers.length >= 2) {
        kind = 'pinch';
        ({ spread, ...last } = between(fingers));
      } else if (fingers[0]) {
        kind = 'tap';
        last = fingers[0];
        start = { ...last, at: now() };
        owed = { x: 0, y: 0, at: 0 };
      }
    },
    move(fingers: Finger[]): void {
      if (kind === 'pinch') {
        if (fingers.length < 2) return;
        const { spread: wide, ...middle } = between(fingers);
        const scale = within((zoom.scale * wide) / spread, 1, largest);
        // The point between the fingers stays between them.
        const grown = scale / zoom.scale;
        lay(scale, middle.x - (last.x - zoom.x) * grown, middle.y - (last.y - zoom.y) * grown);
        spread = wide;
        last = middle;
        return;
      }
      const finger = fingers[0];
      if (!finger || !start) return;
      if (kind === 'tap') {
        if (Math.hypot(finger.x - start.x, finger.y - start.y) < slack) return;
        kind = mine() && now() - start.at >= holdMs ? 'drag' : 'pan';
      }
      const by = { x: finger.x - last.x, y: finger.y - last.y };
      last = finger;
      if (kind !== 'pan') return;
      if (zoom.scale > 1) return lay(zoom.scale, zoom.x + by.x, zoom.y + by.y);
      if (!mine()) return;
      const { width, full } = size();
      owed.x -= (by.x * full) / width;
      owed.y -= (by.y * full) / width;
      if (now() - owed.at >= stepMs) scroll();
    },
    /** All fingers are gone. */
    up(): void {
      if (start && mine()) {
        if (kind === 'tap')
          hands.tap(...spot(start), now() - start.at >= holdMs ? 'right' : 'left');
        else if (kind === 'drag') hands.drag(spot(start), spot(last));
        else if (kind === 'pan') scroll();
      }
      start = undefined;
      kind = 'tap';
    },
    /** The system took the fingers away, so nothing was meant. */
    lost(): void {
      start = undefined;
      kind = 'tap';
    },
    /** The whole picture again. */
    reset: () => lay(1, 0, 0),
  };
}
