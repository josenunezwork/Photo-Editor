import { useLayoutEffect, useRef } from 'react';

type Handler = (...args: never[]) => unknown;

/**
 * Returns an object with the same keys as `handlers` whose functions keep one
 * identity for the component's life and call the latest render's version.
 *
 * For handlers passed to memoised children (a list row, a menu): a fresh inline
 * closure per render defeats `memo`, so every row re-renders whenever its parent
 * does. Handlers called from events read the last committed render, exactly as
 * the inline closure would have. Never call them during render: that would read
 * the previous render's closure. The key set is fixed by the first render.
 */
export function useStableHandlers<T extends Record<string, Handler>>(handlers: T): T {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const stable = useRef<T | null>(null);
  if (stable.current === null) {
    const wrapped: Record<string, Handler> = {};
    for (const key of Object.keys(handlers)) {
      wrapped[key] = ((...args: never[]) => (latest.current[key] as Handler)(...args)) as Handler;
    }
    stable.current = wrapped as T;
  }
  return stable.current;
}
