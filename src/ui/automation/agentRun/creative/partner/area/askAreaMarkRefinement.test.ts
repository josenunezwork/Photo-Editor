import { afterEach, describe, expect, it, vi } from 'vitest';
import { askAreaRefinementRunning, cancelAskAreaRefinement, settleAskAreaRefinement, startAskAreaRefinement } from './askAreaMarkRefinement';
import { askAreaMarkRoot, getAskAreaRawState, refineAskMarkedArea, resetAskAreaState, setAskMarkedArea } from './askAreaState';

const binding = { documentId: 'photo', revision: 1, width: 4, height: 1 };
const mask = (...values: number[]) => Float32Array.from(values);
afterEach(() => { cancelAskAreaRefinement(); resetAskAreaState(); vi.useRealTimers(); });

describe('the outline refined behind a mark', () => {
  it('changes only the very mark it came from, on the same revision', () => {
    const first = mask(1, 1, 0, 0), better = mask(1, 1, 1, 0);
    setAskMarkedArea(binding, first);
    expect(refineAskMarkedArea({ ...binding, revision: 2 }, first, better)).toBe(false);
    expect(refineAskMarkedArea(binding, mask(1, 1, 0, 0), better)).toBe(false);
    expect(getAskAreaRawState().entry!.featheredMask).toBe(first);
    expect(refineAskMarkedArea(binding, first, better)).toBe(true);
    expect(getAskAreaRawState().entry!.featheredMask).toBe(better);
    expect(askAreaMarkRoot(better)).toBe(first);
    expect(askAreaMarkRoot(null)).toBeNull();
  });

  it('a request waits for it, but never past the limit: then the mark is used as it is', async () => {
    vi.useFakeTimers();
    const first = mask(1, 0, 0, 0);
    let seen = null as AbortSignal | null;
    startAskAreaRefinement(first, signal => { seen = signal; return new Promise(() => undefined); });
    setAskMarkedArea(binding, first);
    expect(askAreaRefinementRunning()).toBe(true);
    let done = false;
    void settleAskAreaRefinement(undefined, 500).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(400);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect([done, seen!.aborted]).toEqual([true, true]);
  });

  it('stops when another mark replaces it, and a failed run leaves nothing waiting', async () => {
    const first = mask(1, 0, 0, 0);
    let seen = null as AbortSignal | null;
    startAskAreaRefinement(first, signal => { seen = signal; return new Promise(resolve => signal.addEventListener('abort', () => resolve())); });
    setAskMarkedArea(binding, first);
    await Promise.resolve();
    setAskMarkedArea(binding, mask(0, 1, 0, 0));
    expect(seen!.aborted).toBe(true);
    startAskAreaRefinement(first, async () => { throw new Error('worker gone'); });
    await settleAskAreaRefinement();
    expect(askAreaRefinementRunning()).toBe(false);
  });
});
