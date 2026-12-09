// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_RUN_HINT_STORAGE_KEY, finishFirstRunHint, firstRunHintState, noteLibraryHydrated, shouldShowFirstRunHint } from './hubFirstRun';

beforeEach(() => localStorage.clear());

describe('first-run next-step nudge', () => {
  it('arms only on a device that had no projects when the library loaded', () => {
    noteLibraryHydrated(0);
    expect(firstRunHintState()).toBe('waiting');
    noteLibraryHydrated(3);
    expect(firstRunHintState()).toBe('waiting');
    localStorage.clear();
    noteLibraryHydrated(2);
    expect(firstRunHintState()).toBe('done');
    expect(shouldShowFirstRunHint(6)).toBe(false);
  });

  it('waits for a project with at least two photos', () => {
    noteLibraryHydrated(0);
    expect(shouldShowFirstRunHint(1)).toBe(false);
    expect(shouldShowFirstRunHint(2)).toBe(true);
  });

  it('is remembered as done once finished', () => {
    noteLibraryHydrated(0);
    finishFirstRunHint();
    expect(localStorage.getItem(FIRST_RUN_HINT_STORAGE_KEY)).toBe('done');
    expect(shouldShowFirstRunHint(6)).toBe(false);
  });

  it('reads as done and throws nothing when storage is unavailable', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, clear: () => undefined });
    try {
      noteLibraryHydrated(0);
      expect(firstRunHintState()).toBe('done');
      expect(shouldShowFirstRunHint(6)).toBe(false);
      finishFirstRunHint();
    } finally { vi.unstubAllGlobals(); }
  });
});
