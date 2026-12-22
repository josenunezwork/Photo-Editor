// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLaunchedFiles } from './useLaunchedFiles';

const loaded = vi.hoisted(() => vi.fn());
const { receiveLaunchedFiles } = vi.hoisted(() => ({ receiveLaunchedFiles: vi.fn() }));
vi.mock('./launchedFiles', () => { loaded(); return { receiveLaunchedFiles }; });

const setQueue = (value: unknown) => Object.defineProperty(window, 'launchQueue', { configurable: true, value });

afterEach(() => { cleanup(); setQueue(undefined); receiveLaunchedFiles.mockClear(); });

describe('useLaunchedFiles', () => {
  it('loads nothing in a browser without launchQueue', async () => {
    renderHook(() => { useLaunchedFiles(vi.fn(), vi.fn(), vi.fn()); });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(loaded).not.toHaveBeenCalled();
  });

  it('takes launches once and always calls the latest open functions', async () => {
    const queue = { setConsumer: vi.fn() };
    setQueue(queue);
    const later = vi.fn();
    const { rerender } = renderHook(({ open }) => { useLaunchedFiles(open, vi.fn(), vi.fn()); }, { initialProps: { open: vi.fn() } });
    await vi.waitFor(() => { expect(receiveLaunchedFiles).toHaveBeenCalledTimes(1); });
    rerender({ open: later });
    const [passed, readActions] = receiveLaunchedFiles.mock.calls[0] as [unknown, () => { openFileByMode: unknown }];
    expect(passed).toBe(queue);
    expect(readActions().openFileByMode).toBe(later);
    expect(receiveLaunchedFiles).toHaveBeenCalledTimes(1);
  });
});
