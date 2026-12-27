import type { Hands } from './live.js';

/** Letters wait this long for the next ones, so a word is one message. */
export const typingMs = 120;

/**
 * Sends what is written in a field as it is written: new letters, and a Backspace for each one
 * taken away. While a step waits for a yes, it is held back, because it would answer it.
 */
export function createTyping(hands: Pick<Hands, 'type' | 'press'>) {
  let there = '';
  let wanted = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false;

  function flush(): void {
    clearTimeout(timer);
    timer = undefined;
    if (held || there === wanted) return;
    const [old, next] = [[...there], [...wanted]];
    let same = 0;
    while (same < old.length && old[same] === next[same]) same++;
    for (let at = same; at < old.length; at++) hands.press('Backspace');
    hands.type(next.slice(same).join(''));
    there = wanted;
  }
  return {
    write(text: string): void {
      wanted = text;
      timer ??= setTimeout(flush, typingMs);
    },
    enter(): void {
      if (held) return;
      flush();
      hands.press('Enter');
      there = wanted = '';
    },
    hold(on: boolean): void {
      held = on;
      if (!on) flush();
    },
    /** The next letters go somewhere else, or nowhere. */
    forget(): void {
      clearTimeout(timer);
      timer = undefined;
      there = wanted = '';
    },
  };
}
