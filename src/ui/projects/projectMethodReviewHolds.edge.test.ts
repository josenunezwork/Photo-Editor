import { describe, expect, it } from 'vitest';
import {
  MAX_ASIDE_JOBS,
  addHoldKeepingOthers,
  holdsHaveRoomFor,
  loadHolds,
  loadHoldsWithAsides,
  pruneHolds,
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

describe('Review Holds and set-asides edge cases and failure atomicity', () => {
  // DEFECT: projectMethodReviewHolds.ts:173-189 (`setHold(..., false)`) checks
  // `existing === documentRefId` before deleting from `holds`, but then unconditionally executes
  // `asides.get(jobId)?.delete(ordinal)` even when `documentRefId` did NOT match the held photo.
  it.fails('setHold(..., false) with a mismatched documentRefId does not clear the set-aside mark for the real photo', () => {
    const store = memoryStorage();
    expect(setAsideHold(project, 'job-1', 0, 'photo-real', true, store)).toBe(true);

    // Release attempt naming the wrong photo must leave both Hold and set-aside intact.
    setHold(project, 'job-1', 0, 'photo-other', false, store);

    // Even after 20 other runs evict job-1 from the Holds list, job-1's set-aside for photo-real must survive.
    for (let i = 2; i <= 21; i++) {
      expect(setHold(project, `job-${i}`, 0, `p-${i}`, true, store)).toBe(true);
    }
    const loaded = loadHoldsWithAsides(project, 'job-1', ordinal => (ordinal === 0 ? 'photo-real' : undefined), store);
    expect(loaded).toEqual({ ok: true, holds: new Map([[0, 'photo-real']]) });
  });

  // DEFECT: projectMethodReviewHolds.ts:173-189 (`setHold(..., false)`) commits the removal from
  // `holds` BEFORE checking whether `asides` can be read/written. If `asides` is corrupt or throws,
  // `setHold` returns `false`, yet `holds` has already been mutated and persisted.
  it.fails('setHold(..., false) leaves holds unchanged when asides storage is unreadable and it returns false', () => {
    const store = memoryStorage();
    expect(setAsideHold(project, 'job-1', 0, 'photo-0', true, store)).toBe(true);

    // Corrupt only the asides key while leaving holds valid.
    const asideKey = [...store.data.keys()].find(k => k.includes('.asides.'))!;
    store.data.set(asideKey, '{corrupt');

    expect(setHold(project, 'job-1', 0, 'photo-0', false, store)).toBe(false);
    // Since setHold reported failure, the Hold must not have been silently deleted.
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

  it('rejects negative/non-integer ordinals and blank ids without touching storage', () => {
    const store = memoryStorage();
    expect(setHold(project, 'job-1', -1, 'photo-0', true, store)).toBe(false);
    expect(setHold(project, 'job-1', 1.5, 'photo-0', true, store)).toBe(false);
    expect(setHold(project, 'job-1', 0, '   ', true, store)).toBe(false);
    expect(setAsideHold(project, 'job-1', -1, 'photo-0', true, store)).toBe(false);
    expect(store.data.size).toBe(0);
  });

  it('addHoldKeepingOthers refuses to evict other runs when 20 jobs already have holds, while pruneHolds preserves set-asides', () => {
    const store = memoryStorage();
    expect(setAsideHold(project, 'job-0', 0, 'p-0', true, store)).toBe(true);
    expect(setHold(project, 'job-0', 1, 'p-1', true, store)).toBe(true);

    // Pruning keeps set-aside ordinal 0 even when keepOrdinals is empty, and drops plain Hold ordinal 1.
    expect(pruneHolds(project, 'job-0', new Set(), store)).toBe(true);
    expect(loadHolds(project, 'job-0', store)).toEqual({ ok: true, holds: new Map([[0, 'p-0']]) });

    for (let i = 1; i < 20; i++) {
      expect(setHold(project, `job-${i}`, 0, `p-${i}`, true, store)).toBe(true);
    }
    expect(holdsHaveRoomFor(project, 'job-20', store)).toBe(false);
    expect(addHoldKeepingOthers(project, 'job-20', 0, 'p-20', store)).toBe(false);
    // Oldest run (job-0) was not evicted.
    expect(loadHolds(project, 'job-0', store)).toEqual({ ok: true, holds: new Map([[0, 'p-0']]) });
    // Sanity check MAX_ASIDE_JOBS constant is > 20.
    expect(MAX_ASIDE_JOBS).toBeGreaterThan(20);
  });
});
