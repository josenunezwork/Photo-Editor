import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BUSY_TRANSIENT_GPU_TRIM_RETRY_MS,
  createTransientGpuTrimController,
  HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS,
} from './transientGpuTrim';

const CANVAS_VIEW = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

describe('CanvasView transient GPU memory trim controller', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases immediately on Project Hub return and wakes render on returning to the editor', () => {
    vi.useFakeTimers();
    const releaseTransientGpuMemory = vi.fn(() => true);
    const wakeAfterTrim = vi.fn();
    const controller = createTransientGpuTrimController({
      isBusy: () => false,
      releaseTransientGpuMemory,
      wakeAfterTrim,
    });

    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(true);
    expect(wakeAfterTrim).not.toHaveBeenCalled();

    // Repeated true notifications while already trimmed do not double-release.
    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);

    controller.setHubOpen(false);
    expect(controller.isTrimmed()).toBe(false);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);

    // Next Hub return trims again once the editor has rendered fresh targets.
    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(2);

    controller.dispose();
  });

  it('trims 5 s after visibilityState becomes hidden, cancels if visible early, and wakes on return', () => {
    vi.useFakeTimers();
    const releaseTransientGpuMemory = vi.fn(() => true);
    const wakeAfterTrim = vi.fn();
    const controller = createTransientGpuTrimController({
      isBusy: () => false,
      releaseTransientGpuMemory,
      wakeAfterTrim,
    });

    // Brief hide (< 5 s) cancels cleanly without releasing or forcing a redraw.
    controller.setHidden(true);
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS - 1);
    expect(releaseTransientGpuMemory).not.toHaveBeenCalled();
    controller.setHidden(false);
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS * 2);
    expect(releaseTransientGpuMemory).not.toHaveBeenCalled();
    expect(wakeAfterTrim).not.toHaveBeenCalled();

    // Full 5 s hide releases transient VRAM; returning visible wakes the canvas once.
    controller.setHidden(true);
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS - 1);
    expect(releaseTransientGpuMemory).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(true);
    expect(wakeAfterTrim).not.toHaveBeenCalled();

    controller.setHidden(false);
    expect(controller.isTrimmed()).toBe(false);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('skips trimming mid-stroke, mid-export, or mid-tab-transition and retries once idle', () => {
    vi.useFakeTimers();
    let busy = true;
    const releaseTransientGpuMemory = vi.fn(() => true);
    const wakeAfterTrim = vi.fn();
    const controller = createTransientGpuTrimController({
      isBusy: () => busy,
      releaseTransientGpuMemory,
      wakeAfterTrim,
    });

    // Hub open while mid-stroke / mid-export must NOT release.
    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BUSY_TRANSIENT_GPU_TRIM_RETRY_MS * 3);
    expect(releaseTransientGpuMemory).not.toHaveBeenCalled();

    // Once the stroke / export settles, the scheduled retry releases cleanly.
    busy = false;
    vi.advanceTimersByTime(BUSY_TRANSIENT_GPU_TRIM_RETRY_MS);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(true);

    // Return to editor and test hidden-tab busy guard (e.g. export in flight).
    controller.setHubOpen(false);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);
    busy = true;
    controller.setHidden(true);
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS + BUSY_TRANSIENT_GPU_TRIM_RETRY_MS * 2);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);

    // Returning visible while still busy cancels the pending retry without waking or trimming.
    controller.setHidden(false);
    busy = false;
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS * 2);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('does not wake while behind the Hub or while the tab is still hidden', () => {
    vi.useFakeTimers();
    const releaseTransientGpuMemory = vi.fn(() => true);
    const wakeAfterTrim = vi.fn();
    const controller = createTransientGpuTrimController({
      isBusy: () => false,
      releaseTransientGpuMemory,
      wakeAfterTrim,
    });

    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    controller.setHidden(true);
    controller.setHidden(false);
    expect(wakeAfterTrim).not.toHaveBeenCalled();
    expect(controller.isTrimmed()).toBe(true);

    controller.setHidden(true);
    controller.setHubOpen(false);
    expect(wakeAfterTrim).not.toHaveBeenCalled();
    expect(controller.isTrimmed()).toBe(true);

    controller.setHidden(false);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(false);

    controller.dispose();
  });

  it('clears trimmed state on reset() and re-applies policy on sync() after context restore without spinning timers while lost', () => {
    vi.useFakeTimers();
    let live = true;
    const releaseTransientGpuMemory = vi.fn(() => live);
    const wakeAfterTrim = vi.fn();
    const controller = createTransientGpuTrimController({
      isBusy: () => false,
      releaseTransientGpuMemory,
      wakeAfterTrim,
    });

    // Trim while Hub is open, then simulate WebGL context loss (reset) and restore (sync).
    controller.setHubOpen(true);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(true);

    live = false;
    controller.reset();
    expect(controller.isTrimmed()).toBe(false);
    expect(wakeAfterTrim).not.toHaveBeenCalled();

    // While context is lost (release returns false), repeated hide/Hub signals do not spin a retry timer.
    controller.setHidden(true);
    vi.advanceTimersByTime(HIDDEN_TRANSIENT_GPU_TRIM_DELAY_MS * 4);
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(2);
    expect(controller.isTrimmed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    // Once context restores while still in Hub, sync() trims the new compositor immediately.
    live = true;
    controller.sync();
    expect(releaseTransientGpuMemory).toHaveBeenCalledTimes(3);
    expect(controller.isTrimmed()).toBe(true);

    // Returning to the visible editor wakes cleanly.
    controller.setHidden(false);
    controller.setHubOpen(false);
    expect(wakeAfterTrim).toHaveBeenCalledTimes(1);
    expect(controller.isTrimmed()).toBe(false);

    controller.dispose();
  });
});

describe('CanvasView transient GPU trim wiring', () => {
  it('wires Hub return and visibilitychange into guarded releaseTransientGpuMemory() and wake-on-return', () => {
    const start = CANVAS_VIEW.indexOf('const trimController = createTransientGpuTrimController({');
    expect(start).toBeGreaterThan(-1);
    const end = CANVAS_VIEW.indexOf('transientGpuTrimControllerRef.current?.setHubOpen(hubOpen);', start);
    expect(end).toBeGreaterThan(start);
    const block = CANVAS_VIEW.slice(start, end + 80);

    for (const guard of [
      'compositor.hasActiveTransientGpuOp()',
      'sourceDocumentEditIsActive()',
      'hasPendingRasterCommit()',
      'tabTransitionRef.current',
      'tabOperationBusyRef.current',
      'contextRestorePendingRef.current',
      'canvasPresentationHeld()',
      'deferHeavyWorkRef.current.size > 0',
      'pendingDisplayedFrameCaptureRef.current !== null',
      'compositor.releaseTransientGpuMemory()',
      "window.document.addEventListener('visibilitychange', syncVisibility)",
      'dirtyRef.current = true;',
      'scheduleRenderRef.current();',
    ]) {
      expect(block, guard).toContain(guard);
    }

    // Prevents a Hub-return layout resize rAF from immediately re-allocating transient targets on an invisible canvas.
    expect(CANVAS_VIEW).toContain('const documentTrimmedHidden = () => (');
    expect(CANVAS_VIEW).toContain('&& !documentTrimmedHidden()');
    // Context loss clears trimmed state and restore re-syncs policy onto the new compositor.
    expect(CANVAS_VIEW).toContain('transientGpuTrimControllerRef.current?.reset();');
    expect(CANVAS_VIEW).toContain('transientGpuTrimControllerRef.current?.sync();');
  });
});
