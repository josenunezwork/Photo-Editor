// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import type { CatalogueCheckEntry } from './useCatalogueCheckQueue';

interface Pending { readonly jobId: string; readonly ordinal: number; resolve(value: unknown): void; reject(error: unknown): void }
const reads = vi.hoisted(() => ({ calls: [] as Pending[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  readMethodCandidate: (jobId: string, ordinal: number) => new Promise((resolve, reject) => { reads.calls.push({ jobId, ordinal, resolve, reject }); }),
} }));
const { CatalogueCheckDraftCache, DRAFT_CACHE_LIMIT, DRAFT_EDGE, catalogueCheckDraftNeighbours, downscaleDraftRgba, useCatalogueCheckDraft } = await import('./useCatalogueCheckDraft');

const entryFor = (ordinal: number, hasCandidate = true) => ({
  row: { ordinal, documentRefId: `p${ordinal}`, state: 'needs-check', reason: null, ...(hasCandidate ? { hasCandidate: true } : {}) },
  group: { kind: 'other', groupKey: 'g', title: 'T', fix: '' }, detail: null, decidable: true,
}) as unknown as CatalogueCheckEntry;
/** A synthetic full-size preview, larger than the draft edge, so the cache must hold the downscaled copy. */
const preview = (seed: number): RgbaPixels => ({ width: 720, height: 540, rgba: new Uint8Array(720 * 540 * 4).fill(seed) });
const candidate = (seed: number) => ({ candidate: { preview: preview(seed) } });
const ordinals = () => reads.calls.map(call => call.ordinal);
const settle = async (ordinal: number, value: unknown, jobId = 'job') => {
  const call = reads.calls.find(item => item.ordinal === ordinal && item.jobId === jobId);
  if (!call) throw new Error(`no read for ${jobId}/${ordinal}`);
  await act(async () => { call.resolve(value); await Promise.resolve(); });
};

function mount(entries: CatalogueCheckEntry[], start = 0, jobId = 'job') {
  return renderHook(({ job, at }) => useCatalogueCheckDraft(job, entries, entries[at] ?? null), { initialProps: { job: jobId, at: start } });
}

beforeEach(() => { reads.calls = []; });
afterEach(() => { cleanup(); });

describe('catalogueCheckDraftNeighbours', () => {
  it('picks the next two and the previous one among photos with a draft, wrapping', () => {
    const entries = [0, 1, 2, 3, 4, 5].map(ordinal => entryFor(ordinal, ordinal !== 2));
    expect(catalogueCheckDraftNeighbours(entries, 1)).toEqual([3, 4, 0]);
    expect(catalogueCheckDraftNeighbours(entries, 5)).toEqual([0, 1, 4]);
    expect(catalogueCheckDraftNeighbours([entryFor(0), entryFor(1)], 0)).toEqual([1]);
    expect(catalogueCheckDraftNeighbours([entryFor(0)], 0)).toEqual([]);
  });
});

describe('downscaleDraftRgba', () => {
  it('matches the review grid downscale byte for byte on noisy pixels of several shapes', async () => {
    const { downscaleRgba } = await import('@/ui/projects/project-methods-lazy/RgbaView');
    let state = 0x2468ace1;
    const noise = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 24; };
    const shapes = [[720, 540, DRAFT_EDGE], [541, 977, DRAFT_EDGE], [1001, 3, DRAFT_EDGE], [361, 360, DRAFT_EDGE], [200, 150, DRAFT_EDGE], [97, 61, 13]] as const;
    for (const [width, height, edge] of shapes) {
      const rgba = new Uint8Array(width * height * 4);
      for (let i = 0; i < rgba.length; i++) rgba[i] = noise();
      const source = { width, height, rgba };
      const ours = downscaleDraftRgba(source, edge), theirs = downscaleRgba(source, edge);
      expect([ours.width, ours.height]).toEqual([theirs.width, theirs.height]);
      expect(Buffer.from(ours.rgba).equals(Buffer.from(theirs.rgba))).toBe(true);
    }
  });
});

describe('CatalogueCheckDraftCache', () => {
  it('never holds more than its bound and drops the least recently shown, never the shown one', () => {
    const cache = new CatalogueCheckDraftCache('job');
    const pixels = { width: 1, height: 1, rgba: new Uint8Array(4) };
    for (let ordinal = 0; ordinal < 20; ordinal++) {
      cache.put(ordinal, pixels, 0);
      if (ordinal % 3 === 0) cache.touch(0);
      expect(cache.size).toBeLessThanOrEqual(DRAFT_CACHE_LIMIT);
    }
    expect(cache.has(0)).toBe(true);
    expect(cache.has(19)).toBe(true);
    expect(cache.has(1)).toBe(false);
  });
});

describe('useCatalogueCheckDraft', () => {
  it('reads the shown photo first, then its neighbours one at a time, keeps downscaled copies only', async () => {
    const entries = [0, 1, 2, 3, 4].map(ordinal => entryFor(ordinal));
    const { result } = mount(entries);
    expect(result.current).toEqual({ pixels: null, expected: true });
    expect(ordinals()).toEqual([0]);
    await settle(0, candidate(1));
    expect(result.current.pixels).toMatchObject({ width: DRAFT_EDGE, height: 270 });
    expect(ordinals()).toEqual([0, 1]);
    await settle(1, candidate(2));
    await settle(2, candidate(3));
    await settle(4, candidate(5));
    expect(ordinals()).toEqual([0, 1, 2, 4]);
  });

  it('shows a read-ahead draft in the same render that moves to it, and never reads it again', async () => {
    const entries = [0, 1, 2, 3, 4].map(ordinal => entryFor(ordinal));
    const { result, rerender } = mount(entries);
    await settle(0, candidate(1));
    await settle(1, candidate(2));
    await settle(2, candidate(3));
    await settle(4, candidate(5));
    rerender({ job: 'job', at: 1 });
    expect(result.current.pixels?.rgba[0]).toBe(2);
    rerender({ job: 'job', at: 0 });
    expect(result.current.pixels?.rgba[0]).toBe(1);
    rerender({ job: 'job', at: 1 });
    // Only photo 3 is new (the next-but-one from photo 1); nothing already kept is read twice.
    expect(ordinals()).toEqual([0, 1, 2, 4, 3]);
  });

  it('a read that fails or has no preview stops expecting a draft for that photo', async () => {
    const entries = [entryFor(0), entryFor(1)];
    const { result, rerender } = mount(entries);
    await act(async () => { reads.calls[0]!.reject(new Error('gone')); await Promise.resolve(); });
    expect(result.current).toEqual({ pixels: null, expected: false });
    await settle(1, { candidate: {} });
    rerender({ job: 'job', at: 1 });
    expect(result.current).toEqual({ pixels: null, expected: false });
    expect(ordinals()).toEqual([0, 1]);
  });

  it('a photo without a draft expects none and reads only its neighbours', async () => {
    const entries = [entryFor(0, false), entryFor(1)];
    const { result } = mount(entries);
    expect(result.current).toEqual({ pixels: null, expected: false });
    expect(ordinals()).toEqual([1]);
  });

  it('drops a late read for a photo no longer near the shown one', async () => {
    const entries = Array.from({ length: 12 }, (_, ordinal) => entryFor(ordinal));
    const { result, rerender } = mount(entries);
    rerender({ job: 'job', at: 6 });
    // Photo 0 is far from photo 6 now: its read lands and is not kept.
    await settle(0, candidate(9));
    rerender({ job: 'job', at: 6 });
    expect(result.current.pixels).toBeNull();
    rerender({ job: 'job', at: 0 });
    expect(result.current).toEqual({ pixels: null, expected: true });
    expect(ordinals().filter(ordinal => ordinal === 0)).toHaveLength(2);
  });

  it('a new job starts empty, and the old job’s late read lands nowhere', async () => {
    const entries = [entryFor(0), entryFor(1)];
    const { result, rerender } = mount(entries);
    await settle(0, candidate(1));
    expect(result.current.pixels).not.toBeNull();
    const oldNeighbour = reads.calls.find(call => call.ordinal === 1)!;
    rerender({ job: 'other', at: 0 });
    expect(result.current).toEqual({ pixels: null, expected: true });
    await act(async () => { oldNeighbour.resolve(candidate(7)); await Promise.resolve(); });
    rerender({ job: 'other', at: 1 });
    expect(result.current.pixels).toBeNull();
    expect(reads.calls.filter(call => call.jobId === 'other').map(call => call.ordinal)).toEqual([0, 1]);
  });

  it('unmounting empties the cache', async () => {
    const clear = vi.spyOn(CatalogueCheckDraftCache.prototype, 'clear');
    const { result, unmount } = mount([entryFor(0)]);
    await settle(0, candidate(1));
    expect(result.current.pixels).not.toBeNull();
    clear.mockClear();
    unmount();
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
  });
});
