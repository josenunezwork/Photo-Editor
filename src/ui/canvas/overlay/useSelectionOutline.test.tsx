// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const moduleLoad = vi.hoisted(() => vi.fn());
vi.mock('./selectionOutline', async () => {
  moduleLoad();
  return {
    advanceSelectionBoundary: () => false,
    drawMarchingAnts: () => undefined,
    selectionBoundary: () => ({ kind: 'path', path: {} }),
  };
});

afterEach(() => { cleanup(); vi.resetModules(); moduleLoad.mockClear(); });

describe('selection outline first use', () => {
  it('keeps the painters unloaded without a visible selection and installs synchronous painters on demand', async () => {
    const { useSelectionOutline } = await import('./useSelectionOutline');
    const { result, rerender } = renderHook(({ needed }) => useSelectionOutline(needed), { initialProps: { needed: false } });
    expect(moduleLoad).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.outline.selectionBoundary).toBeTypeOf('function');
    act(() => rerender({ needed: true }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(moduleLoad).toHaveBeenCalledOnce();
    const painters = result.current.outline;
    act(() => rerender({ needed: false }));
    act(() => rerender({ needed: true }));
    expect(result.current.outline).toBe(painters);
    expect(moduleLoad).toHaveBeenCalledOnce();
  });

  it('delivers preloaded painters synchronously on the first frame a selection becomes visible', async () => {
    const { preloadSelectionOutline, useSelectionOutline } = await import('./useSelectionOutline');
    await preloadSelectionOutline();
    const { result } = renderHook(({ needed }) => useSelectionOutline(needed), { initialProps: { needed: true } });
    expect(result.current.loading).toBe(false);
    expect(result.current.outline.selectionBoundary({} as never, { zoom: 1, panX: 0, panY: 0 }, { width: 10, height: 10 }, 'committed')).toEqual({
      kind: 'path',
      path: {},
    });
  });
});
