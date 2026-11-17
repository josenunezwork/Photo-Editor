import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAskInputPending,
  isAskUserTyping,
  noteAskUserInput,
  resetAskUserInputForTests,
  runChunkedAskRange,
  shouldYieldAskSlice,
  yieldToAskInput,
} from './askIdleScheduler';

describe('askIdleScheduler', () => {
  afterEach(() => {
    resetAskUserInputForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('tracks active typing bursts and expires after the burst window', () => {
    expect(isAskUserTyping(1_000)).toBe(false);
    noteAskUserInput(1_000);
    expect(isAskUserTyping(1_050)).toBe(true);
    expect(isAskUserTyping(1_160)).toBe(true);
    expect(isAskUserTyping(1_161)).toBe(false);
  });

  it('reads discrete browser input pending state when available', () => {
    const isInputPending = vi.fn(() => true);
    vi.stubGlobal('navigator', { scheduling: { isInputPending } });
    expect(isAskInputPending(500)).toBe(true);
    expect(isInputPending).toHaveBeenCalledWith({ includeContinuous: false });
  });

  it('shortens slice budgets during typing and yields early when input is pending', () => {
    let currentNow = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => currentNow);

    expect(shouldYieldAskSlice(100)).toBe(false);
    currentNow = 105;
    expect(shouldYieldAskSlice(100)).toBe(false);
    currentNow = 108;
    expect(shouldYieldAskSlice(100)).toBe(true);

    noteAskUserInput(200);
    currentNow = 201;
    // Below minimum forward progress, the loop finishes at least one unit before yielding.
    expect(shouldYieldAskSlice(200)).toBe(false);
    currentNow = 202;
    expect(shouldYieldAskSlice(200)).toBe(true);
  });

  it('uses scheduler.yield for foreground work when idle and falls back to timers for background work', async () => {
    const schedulerYield = vi.fn(() => Promise.resolve());
    vi.stubGlobal('scheduler', { yield: schedulerYield });

    expect(await yieldToAskInput()).toBe(true);
    expect(schedulerYield).toHaveBeenCalledTimes(1);

    expect(await yieldToAskInput(undefined, { background: true })).toBe(true);
    expect(schedulerYield).toHaveBeenCalledTimes(1);

    noteAskUserInput();
    expect(await yieldToAskInput()).toBe(true);
    expect(schedulerYield).toHaveBeenCalledTimes(1);
  });

  it('resolves false immediately when aborted before or during a yield', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    expect(await yieldToAskInput(preAborted.signal)).toBe(false);

    const inFlight = new AbortController();
    const pending = yieldToAskInput(inFlight.signal, { background: true });
    inFlight.abort();
    expect(await pending).toBe(false);
  });

  it('processes full ranges in chunks while yielding across slice boundaries', async () => {
    let currentNow = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      currentNow += 5;
      return currentNow;
    });

    const target = new Uint8Array(10);
    const completed = await runChunkedAskRange(
      target.length,
      3,
      (start, end) => {
        for (let i = start; i < end; i += 1) target[i] = i + 1;
      },
      { background: true, budgetMs: 4 },
    );

    expect(completed).toBe(true);
    expect(Array.from(target)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});
