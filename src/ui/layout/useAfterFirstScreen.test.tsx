// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLibraryStore } from '@/state/libraryStore';

import { FIRST_PAINT_WAIT_MS, FIRST_SCREEN_WAIT_MS, useAfterFirstScreen } from './useAfterFirstScreen';

describe('useAfterFirstScreen', () => {
  let frames: FrameRequestCallback[] = [];
  const paintFrame = () => act(() => { frames.splice(0).forEach((run) => run(0)); vi.advanceTimersByTime(0); });

  beforeEach(() => {
    frames = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
    useLibraryStore.setState({ hydrationStatus: 'loading' });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for the library read and then for one painted frame', () => {
    const { result } = renderHook(() => useAfterFirstScreen(true));
    paintFrame();
    expect(result.current).toBe(false);
    act(() => useLibraryStore.setState({ hydrationStatus: 'ready' }));
    expect(result.current).toBe(false);
    paintFrame();
    expect(result.current).toBe(true);
    act(() => useLibraryStore.setState({ hydrationStatus: 'loading' }));
    expect(result.current).toBe(true);
  });

  it('does not wait for the library outside the Hub', () => {
    const { result } = renderHook(() => useAfterFirstScreen(false));
    paintFrame();
    expect(result.current).toBe(true);
  });

  it('starts in a background tab, where frames never run', () => {
    useLibraryStore.setState({ hydrationStatus: 'error' });
    const { result } = renderHook(() => useAfterFirstScreen(true));
    act(() => { vi.advanceTimersByTime(FIRST_PAINT_WAIT_MS); });
    expect(result.current).toBe(true);
  });

  it('starts when the library never answers', () => {
    const { result } = renderHook(() => useAfterFirstScreen(true));
    act(() => { vi.advanceTimersByTime(FIRST_SCREEN_WAIT_MS - 1); });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
  });
});
