// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CursorPosition } from '@/model/EditorValueTypes';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { useCanvasPointerCoordinates } from './useCanvasPointerCoordinates';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('useCanvasPointerCoordinates', () => {
  it('reuses cached container origin across animation frames until resize, scroll, or ResizeObserver invalidates it', () => {
    const resizeCallbacks: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
          resizeCallbacks.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    const parent = document.createElement('div');
    const container = document.createElement('div');
    parent.append(container);
    document.body.append(parent);

    let currentLeft = 52;
    let currentTop = 80;
    const rectSpy = vi.spyOn(container, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(currentLeft, currentTop, 960, 720),
    );

    const lastCursor: { current: CursorPosition | null } = { current: null };
    const brushCursor: { current: LocalPoint | null } = { current: null };
    const setCursor = vi.fn();

    const { result } = renderHook(() =>
      useCanvasPointerCoordinates({
        brushCursor,
        container: { current: container },
        documentSize: { height: 4000, width: 6000 },
        lastCursor,
        setCursor,
        viewport: { panX: 10, panY: 20, zoom: 2 },
      }),
    );

    expect(result.current.getLocalPoint(152, 200)).toEqual({ x: 100, y: 120 });
    expect(rectSpy).toHaveBeenCalledTimes(1);

    // Subsequent calls across pointer moves and frames reuse the cached origin.
    expect(result.current.getLocalPoint(162, 210)).toEqual({ x: 110, y: 130 });
    expect(result.current.getLocalPoint(172, 220)).toEqual({ x: 120, y: 140 });
    expect(rectSpy).toHaveBeenCalledTimes(1);

    // ResizeObserver invalidation refreshes the cached origin on the next query.
    currentLeft = 64;
    currentTop = 92;
    act(() => {
      resizeCallbacks[0]?.();
    });
    expect(result.current.getLocalPoint(164, 192)).toEqual({ x: 100, y: 100 });
    expect(rectSpy).toHaveBeenCalledTimes(2);
    expect(result.current.getLocalPoint(174, 202)).toEqual({ x: 110, y: 110 });
    expect(rectSpy).toHaveBeenCalledTimes(2);

    // Window resize and capture-phase scroll also invalidate cleanly.
    currentLeft = 70;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current.getLocalPoint(170, 192)).toEqual({ x: 100, y: 100 });
    expect(rectSpy).toHaveBeenCalledTimes(3);

    currentTop = 100;
    act(() => {
      container.dispatchEvent(new Event('scroll'));
    });
    expect(result.current.getLocalPoint(170, 200)).toEqual({ x: 100, y: 100 });
    expect(rectSpy).toHaveBeenCalledTimes(4);

    // Moved without a resize or scroll (a sibling grew): a press measures again.
    currentLeft = 60;
    act(() => { result.current.remeasure(); });
    expect(result.current.getLocalPoint(170, 200)).toEqual({ x: 110, y: 100 });
  });
});
