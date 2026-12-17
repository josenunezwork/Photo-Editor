import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANVAS_PRESENTATION_HOLD_LIMIT_MS, canvasPresentationHeld, holdCanvasPresentation, subscribeCanvasPresentationHold, whenCanvasPresentationFree } from './canvasPresentationHold';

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

  it('defers a canvas resize until the last hold ends, once per function', () => {
    const resize = vi.fn();
    whenCanvasPresentationFree(resize);
    expect(resize).toHaveBeenCalledTimes(1);
    const first = holdCanvasPresentation();
    const second = holdCanvasPresentation();
    whenCanvasPresentationFree(resize);
    whenCanvasPresentationFree(resize);
    first();
    expect(resize).toHaveBeenCalledTimes(1);
    second();
    expect(resize).toHaveBeenCalledTimes(2);
    second();
    expect(resize).toHaveBeenCalledTimes(2);
  });

  it('applies a deferred resize when a lost hold times out', () => {
    vi.useFakeTimers();
    const resize = vi.fn();
    holdCanvasPresentation();
    whenCanvasPresentationFree(resize);
    vi.advanceTimersByTime(CANVAS_PRESENTATION_HOLD_LIMIT_MS);
    expect(resize).toHaveBeenCalledTimes(1);
  });
});
