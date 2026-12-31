/** Gives up when nothing is heard for a while. Work that shows progress goes on. */
export function quietLimit(ms: number): { signal: AbortSignal; heard(): void; end(): void } {
  const controller = new AbortController();
  const giveUp = () =>
    controller.abort(new DOMException('Nothing was heard for too long.', 'TimeoutError'));
  let timer = setTimeout(giveUp, ms);
  return {
    signal: controller.signal,
    heard() {
      clearTimeout(timer);
      if (!controller.signal.aborted) timer = setTimeout(giveUp, ms);
    },
    end: () => clearTimeout(timer),
  };
}
