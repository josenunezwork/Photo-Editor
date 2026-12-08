import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANVAS_PRESENTATION_HOLD_LIMIT_MS, canvasPresentationHeld, holdCanvasPresentation, subscribeCanvasPresentationHold } from './canvasPresentationHold';

afterEach(() => { vi.useRealTimers(); });

describe('canvas presentation hold', () => {
  it('holds until every hold is released, each release counting once', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCanvasPresentationHold(listener);
    const first = holdCanvasPresentation();
    const second = holdCanvasPresentation();
    expect(canvasPresentationHeld()).toBe(true);
    first(); first();
    expect(canvasPresentationHeld()).toBe(true);
    second();
    expect(canvasPresentationHeld()).toBe(false);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it('ends on its own so a lost release cannot freeze the canvas', () => {
    vi.useFakeTimers();
    const release = holdCanvasPresentation();
    vi.advanceTimersByTime(CANVAS_PRESENTATION_HOLD_LIMIT_MS - 1);
    expect(canvasPresentationHeld()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(canvasPresentationHeld()).toBe(false);
    release();
    expect(canvasPresentationHeld()).toBe(false);
  });
});
