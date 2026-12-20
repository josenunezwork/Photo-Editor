import { describe, expect, it } from 'vitest';
import {
  loadHolds,
  loadHoldsWithAsides,
  setAsideHold,
  setHold,
} from './projectMethodReviewHolds';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

const project = { id: 'proj-1', createdAt: 100 };

describe('Review Holds and set-asides failure atomicity', () => {
  it('setHold(..., false) leaves holds unchanged when asides storage is unreadable and it returns false', () => {
    const store = memoryStorage();
    expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(true);

    // Corrupt only the asides key while leaving holds valid.
    const asideKey = [...store.data.keys()].find(k => k.includes('.asides.'))!;
    store.data.set(asideKey, '{corrupt');

    expect(setHold(project, 'job-1', 0, 'photo-0', false, store)).toBe(false);
    // Since setHold reported failure, the Hold must not have been silently deleted.
    expect(loadHolds(project, 'job-1', store)).toEqual({ ok: true, holds: new Map([[0, 'photo-0']]) });
  });

  it('setHold(..., false) rolls back holds when writing asides throws', () => {
    const backing = new Map<string, string>();
    let failAsidesWrite = false;
    const store = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failAsidesWrite && key.includes('.asides.')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        backing.set(key, value);
      },
    };
    expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(true);
    failAsidesWrite = true;
    expect(setHold(project, 'job-1', 0, 'photo-0', false, store)).toBe(false);
    expect(loadHolds(project, 'job-1', store)).toEqual({ ok: true, holds: new Map([[0, 'photo-0']]) });
  });

  it('rolls back the asides entry when setAsideHold fails because holds storage throws', () => {
    const backing = new Map<string, string>();
    const store = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (key.includes('.holds.')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        backing.set(key, value);
      },
    };
    expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(false);
    const loaded = loadHoldsWithAsides(project, 'job-1', () => 'photo-0', store);
    expect(loaded).toEqual({ ok: true, holds: new Map() });
  });
});
