import { afterEach, expect, it, vi } from 'vitest';
import { afterImagePaint } from './afterImagePaint';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('holds follow-up work until the task after the presentation frame', async () => {
  vi.useFakeTimers();
  let frame!: FrameRequestCallback;
  vi.stubGlobal('window', { requestAnimationFrame: (callback: FrameRequestCallback) => { frame = callback; }, setTimeout });
  let resumed = false;
  const pending = afterImagePaint().then(() => { resumed = true; });
  await vi.runAllTimersAsync();
  expect(resumed).toBe(false);
  frame(0);
  await Promise.resolve();
  expect(resumed).toBe(false);
  await vi.runAllTimersAsync();
  await pending;
  expect(resumed).toBe(true);
});

it('does not wait for a frame when the document is hidden', async () => {
  vi.useFakeTimers();
  const frame = vi.fn();
  vi.stubGlobal('window', { requestAnimationFrame: frame, setTimeout });
  vi.stubGlobal('document', { visibilityState: 'hidden' });
  const pending = afterImagePaint();
  await vi.runAllTimersAsync();
  await pending;
  expect(frame).not.toHaveBeenCalled();
});
