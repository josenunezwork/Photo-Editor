import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { createCreativePartnerPhotoStatistics } from './creativePartnerPhotoStatistics';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function fixture() {
  let document = createBlankDocument(10, 10);
  const capture = vi.fn(() => ({ width: 10, height: 10, data: new Uint8Array(Array.from({ length: 100 }, (_, i) => {
    const v = i % 10 < 5 ? 40 : 200; return [v, v, v, 255];
  }).flat()) }));
  const renderer = { captureCompositeSample: capture } as unknown as Compositor;
  let available = true;
  const cache = createCreativePartnerPhotoStatistics(() => available ? { document, renderer } : null);
  return { cache, capture, document: () => document, change: () => { document = { ...document, revision: document.revision + 1 }; },
    select: () => { document = { ...document, selection: createSelectionFromMask(10, 10, Float32Array.from({ length: 100 }, (_, i) => i % 10 < 5 ? 1 : 0)) }; },
    unavailable: () => { available = false; } };
}
describe('private photo statistics cache', () => {
  it('prepares off the interaction path once per source and reads the composite', async () => {
    const f = fixture(); f.cache.prepare();
    expect(f.capture).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    const first = await f.cache.get(new AbortController().signal);
    expect(first?.whole?.sampleCount).toBe(100);
    expect(f.capture).toHaveBeenCalledWith(f.document(), 256);
    await f.cache.get(new AbortController().signal); f.cache.prepare();
    expect(f.capture).toHaveBeenCalledTimes(1);
    f.change(); f.cache.prepare(); await vi.runAllTimersAsync();
    expect((await f.cache.get(new AbortController().signal))?.source.document).toBe(f.document());
    expect(f.capture).toHaveBeenCalledTimes(2);
  });
  it('reads only current prepared statistics without starting or waiting for capture', async () => {
    const f = fixture();
    expect(f.cache.peek()).toBeNull();
    expect(f.capture).not.toHaveBeenCalled();
    f.cache.prepare();
    expect(f.cache.peek()).toBeNull();
    await vi.runAllTimersAsync();
    expect(f.cache.peek()?.whole?.sampleCount).toBe(100);
    expect(f.capture).toHaveBeenCalledTimes(1);
    f.change();
    expect(f.cache.peek()).toBeNull();
    expect(f.capture).toHaveBeenCalledTimes(1);
    f.cache.invalidate();
    expect(f.cache.peek()).toBeNull();
  });
  it('uses selected pixels, leaving whole-photo estimates available separately', async () => {
    const f = fixture(); f.select(); f.cache.prepare(); await vi.runAllTimersAsync();
    const result = await f.cache.get(new AbortController().signal);
    expect(result?.selected?.sampleCount).toBe(50);
    expect(result?.selected?.medianLuminance).toBeLessThan(0.03);
    expect(result?.whole?.sampleCount).toBe(100);
    f.change(); f.cache.prepare(); await vi.runAllTimersAsync();
    expect(f.capture).toHaveBeenCalledTimes(2);
  });
  it('drops stale, invalidated, unreadable and cancelled samples', async () => {
    const f = fixture(); f.cache.prepare(); f.change(); await vi.runAllTimersAsync();
    expect(f.capture).not.toHaveBeenCalled();
    const abort = new AbortController(); abort.abort();
    expect(await f.cache.get(abort.signal)).toBeNull();
    f.capture.mockImplementation(() => { throw new Error('readback unavailable'); });
    f.cache.prepare(); await vi.runAllTimersAsync();
    const result = f.cache.get(new AbortController().signal); await vi.runAllTimersAsync();
    expect(await result).toBeNull();
    f.capture.mockReset(); f.unavailable(); f.cache.invalidate();
    expect(await f.cache.get(new AbortController().signal)).toBeNull();
    expect(f.capture).not.toHaveBeenCalled();
  });
  it('shares pending work and cancels a waiting request without publishing statistics', async () => {
    const f = fixture(); const abort = new AbortController();
    const first = f.cache.get(abort.signal), second = f.cache.get(new AbortController().signal);
    abort.abort(); await vi.runAllTimersAsync();
    expect(await first).toBeNull(); expect((await second)?.whole?.sampleCount).toBe(100);
    expect(f.capture).toHaveBeenCalledTimes(1);
  });
});


it('caches accepted-area statistics separately and discards a closed source', async () => {
  const f = fixture(); f.cache.prepare(); await vi.runAllTimersAsync();
  const sample = await f.cache.get(new AbortController().signal);
  if (!sample) throw new Error('Missing prepared sample');
  const mask = vi.fn(() => ({ width: 10, height: 10, alpha8: Uint8Array.from({ length: 100 }, (_, i) => i % 10 < 5 ? 255 : 0) }));
  expect(f.cache.region(sample, 'area', mask)?.sampleCount).toBe(50);
  expect(f.cache.region(sample, 'area', mask)?.medianLuminance).toBeLessThan(0.03);
  expect(mask).toHaveBeenCalledTimes(1);
  expect(f.cache.region(sample, 'unreadable', () => null)).toBeNull();
  f.unavailable(); f.cache.prepare();
  expect(await f.cache.get(new AbortController().signal)).toBeNull();
  expect(f.capture).toHaveBeenCalledTimes(1);
});

it('notifies subscribers when preparation settles and stops notifying after unsubscribe', async () => {
  const f = fixture();
  const counts: (number | null)[] = [];
  const unsubscribe = f.cache.subscribe(() => counts.push(f.cache.peek()?.whole?.sampleCount ?? null));
  f.cache.prepare();
  expect(counts).toEqual([null]);
  await vi.runAllTimersAsync();
  expect(counts).toEqual([null, 100]);
  f.cache.invalidate();
  expect(counts).toEqual([null, 100, null]);
  unsubscribe(); f.cache.prepare(); await vi.runAllTimersAsync();
  expect(counts).toEqual([null, 100, null]);
});
