import { useEffect, type RefObject } from 'react';

/** Runs `watchLostFocus` on the shell. It loads after the first paint; without it, focus is as the browser leaves it. */
export function useLostFocusReturn(root: RefObject<HTMLElement>): void {
  useEffect(() => {
    const shell = root.current;
    if (!shell || typeof MutationObserver === 'undefined') return undefined;
    let stop: (() => void) | null = null;
    let left = false;
    void import('./lostFocusReturn').then(({ watchLostFocus }) => { if (!left) stop = watchLostFocus(shell); }, () => undefined);
    return () => { left = true; stop?.(); };
  }, [root]);
}
