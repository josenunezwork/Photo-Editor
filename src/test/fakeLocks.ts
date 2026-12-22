/** Exclusive Web Locks for jsdom, which has none; a test removes them with `Reflect.deleteProperty(navigator, 'locks')`. `hold` takes a lock as another tab would and returns its release. */
export function fakeLocks(): { hold: (name: string) => () => void } {
  const tails = new Map<string, Promise<unknown>>();
  const request = (name: string, callback: () => unknown): Promise<unknown> => {
    const turn = (tails.get(name) ?? Promise.resolve()).then(() => callback());
    tails.set(name, turn.catch(() => undefined));
    return turn;
  };
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  return {
    hold(name) {
      let release = () => {};
      const held = new Promise<void>(resolve => { release = resolve; });
      void request(name, () => held);
      return release;
    },
  };
}
