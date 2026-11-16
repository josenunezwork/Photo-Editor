// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startSubjectCutoutIdle } from './subjectCutoutIdle';

let next = 0;
let callbacks: Map<number, IdleRequestCallback>;
beforeEach(() => {
  vi.useFakeTimers(); callbacks = new Map();
  vi.stubGlobal('requestIdleCallback', vi.fn((callback: IdleRequestCallback) => { callbacks.set(++next, callback); return next; }));
  vi.stubGlobal('cancelIdleCallback', vi.fn((id: number) => callbacks.delete(id)));
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function fixture() {
  let allowed = true, version = 'photo';
  const warmModel = vi.fn(async (_signal: AbortSignal) => undefined), warmPhoto = vi.fn(async (_signal: AbortSignal) => undefined);
  const idle = startSubjectCutoutIdle({ canRun: () => allowed, version: () => version, warmModel, warmPhoto });
  return { idle, warmModel, warmPhoto, block: () => { allowed = false; }, allow: () => { allowed = true; }, change: () => { version = 'other'; } };
}
async function tick() {
  await vi.advanceTimersByTimeAsync(600);
  const held = [...callbacks.values()]; callbacks.clear();
  for (const callback of held) callback({ didTimeout: false, timeRemaining: () => 30 });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
}
it('warms only after a quiet idle callback, then prepares the photo in a separate idle period', async () => {
  const f = fixture();
  await vi.advanceTimersByTimeAsync(599); expect(callbacks.size).toBe(0); expect(f.warmModel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); expect(f.warmModel).not.toHaveBeenCalled();
  await tick(); expect(f.warmModel).toHaveBeenCalledOnce(); expect(f.warmPhoto).not.toHaveBeenCalled();
  await tick(); expect(f.warmPhoto).toHaveBeenCalledOnce();
  await tick(); expect(f.warmPhoto).toHaveBeenCalledOnce();
  f.change(); f.idle.resume(); await tick(); expect(f.warmPhoto).toHaveBeenCalledTimes(2);
  f.idle.dispose();
});
it.each([2, 4])('does not load a model or prepare a photo with %s GB of device memory', async memory => {
  Object.defineProperty(navigator, 'deviceMemory', { value: memory, configurable: true });
  const f = fixture(); await tick(); await tick();
  expect(callbacks.size).toBe(0); expect(f.warmModel).not.toHaveBeenCalled(); expect(f.warmPhoto).not.toHaveBeenCalled(); f.idle.dispose();
});
it('does not force work without idle support or in a hidden tab', async () => {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  const f = fixture(); await tick(); expect(f.warmModel).not.toHaveBeenCalled();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
  await tick(); expect(f.warmModel).toHaveBeenCalledOnce(); f.idle.dispose();
  vi.stubGlobal('requestIdleCallback', undefined);
  const unsupported = fixture(); await vi.advanceTimersByTimeAsync(2000); expect(unsupported.warmModel).not.toHaveBeenCalled(); unsupported.idle.dispose();
});
it('defers while a stroke, pan or draft owns rendering and resumes after it settles', async () => {
  const f = fixture(); f.block(); await tick(); await tick(); expect(f.warmModel).not.toHaveBeenCalled();
  f.allow(); await tick(); expect(f.warmModel).toHaveBeenCalledOnce(); f.idle.dispose();
});
it.each(['pointermove', 'wheel', 'keydown', 'visibilitychange', 'dispose'])('immediately cancels active warming on %s', async event => {
  const f = fixture(); f.warmModel.mockImplementationOnce(() => new Promise(() => undefined));
  await tick(); const signal = f.warmModel.mock.calls[0]![0];
  if (event === 'dispose') f.idle.dispose();
  else if (event === 'visibilitychange') { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event(event)); }
  else window.dispatchEvent(new Event(event));
  expect(signal.aborted).toBe(true); expect(f.warmPhoto).not.toHaveBeenCalled(); f.idle.dispose();
});
it('cancels a queued idle callback and stays paused for the whole pointer gesture', async () => {
  const f = fixture(); await vi.advanceTimersByTimeAsync(600); expect(callbacks.size).toBe(1);
  window.dispatchEvent(new Event('pointerdown')); expect(callbacks.size).toBe(0);
  window.dispatchEvent(new Event('pointermove')); await tick(); expect(f.warmModel).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pointerup')); await tick(); expect(f.warmModel).toHaveBeenCalledOnce(); f.idle.dispose();
});

it('stops in-flight preparation when a draft starts without another input event', async () => {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const f = fixture(); f.warmModel.mockImplementationOnce(() => new Promise(() => undefined));
  await tick(); const signal = f.warmModel.mock.calls[0]![0];
  f.block(); frame!(0);
  expect(signal.aborted).toBe(true); expect(f.warmPhoto).not.toHaveBeenCalled(); f.idle.dispose();
});
