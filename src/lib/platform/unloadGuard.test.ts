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

describe('registerUnloadGuard', () => {
  it('cancels beforeunload only while a registered predicate returns true and clears on unregister', () => {
    let active = false;
    const unregister = register(() => active);

    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    active = true;
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    active = false;
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    active = true;
    unregister();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('keeps one beforeunload listener across multiple guards and detaches it once all unregister', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const alwaysActive = () => true;

    const first = register(alwaysActive);
    const second = register(alwaysActive);

    expect(addSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(1);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    // Unregistering the first (even twice) must leave the second registration active.
    first();
    first();
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
    expect(removeSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(0);

    second();
    expect(removeSpy.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(1);
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('suppresses beforeunload after desktop quit is answered and re-arms if withdrawn', () => {
    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    window.dispatchEvent(new Event(DESKTOP_QUIT_WITHDRAWN_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });

  it('resets desktop quit state once all guards detach', () => {
    const first = register(() => true);
    window.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
    first();

    register(() => true);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);
  });
});
