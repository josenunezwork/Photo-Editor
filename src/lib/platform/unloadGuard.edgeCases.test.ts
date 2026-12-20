// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESKTOP_QUIT_ANSWERED_EVENT,
  DESKTOP_QUIT_WITHDRAWN_EVENT,
  registerUnloadGuard,
} from './unloadGuard';

function fireBeforeUnload(): Event {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

const cleanups: Array<() => void> = [];

function register(isActive: () => boolean): () => void {
  const unregister = registerUnloadGuard(isActive);
  cleanups.push(unregister);
  return unregister;
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  vi.restoreAllMocks();
});

describe('unloadGuard edge cases', () => {
  // DEFECT D10: onBeforeUnload iterates `for (const guard of guards)` without catching exceptions
  // from `guard.isActive()`. If an earlier registered guard throws, later active guards are
  // never consulted and `event.preventDefault()` is never called, letting the browser unload
  // silently even when another guard has active unsaved work.
  it.fails('still prevents unload for later active guards when an earlier guard predicate throws', () => {
    register(() => {
      throw new Error('stale guard state');
    });
    register(() => true);

    const uncaught: ErrorEvent[] = [];
    const onError = (errorEvent: ErrorEvent) => {
      errorEvent.preventDefault();
      uncaught.push(errorEvent);
    };
    window.addEventListener('error', onError);
    try {
      const event = fireBeforeUnload();
      expect(uncaught).toHaveLength(0);
      expect(event.defaultPrevented).toBe(true);
    } finally {
      window.removeEventListener('error', onError);
    }
  });

  it('ignores desktop quit events that fired while zero guards were registered', () => {
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));

    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });

  it('handles repeated quit-answered / quit-withdrawn cycles across multiple active guards', () => {
    let a = false;
    let b = true;
    const unregA = register(() => a);
    const unregB = register(() => b);

    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    // Extra duplicate quit-answered followed by quit-withdrawn restores protection.
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    window.dispatchEvent(new Event(DESKTOP_QUIT_WITHDRAWN_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    b = false;
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
    a = true;
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    unregA();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
    unregB();
  });
});
