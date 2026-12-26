import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { createSubjectBackgroundPreparation, type SubjectBackgroundSource } from './subjectBackgroundPreparation';
import { createSubjectPortrait } from './subjectPortrait.testFixture';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function fixture() {
  let source: SubjectBackgroundSource | null = { identity: {}, width: 30, height: 20, revision: 1, sourceTier: 'S0' };
  const alpha = Uint8Array.from({ length: 600 }, (_, i) => i % 30 >= 10 && i % 30 < 20 && i >= 150 && i < 450 ? 255 : 0);
  const rgba = new Uint8Array(600 * 4).fill(255);
  const capture = vi.fn(() => rgba);
  const cutout = vi.fn(async () => alpha);
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture, cutout });
  return { cache, cutout, capture, alpha, rgba, change: (patch: Partial<SubjectBackgroundSource> = {}) => { source = { ...source!, ...patch }; },
    clear: () => { source = null; } };
}
describe('source-bound subject preparation', () => {
  it('runs off the interaction path, shares work and feathers native-size complementary masks', async () => {
    const f = fixture();
    f.cache.prepare(); f.cache.prepare();
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.cache.getStatus()).toBe('preparing');
    const subject = f.cache.get('subject', 'local', new AbortController().signal);
    const background = f.cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    const s = (await subject)!, b = (await background)!;
    expect(f.capture).toHaveBeenCalledOnce(); expect(f.cutout).toHaveBeenCalledOnce();
    expect(f.cache.getStatus()).toBe('ready');
    expect(s.some(value => value > 0 && value < 255)).toBe(true);
    expect(s.every((value, index) => value + b[index]! === 255)).toBe(true);
    expect(f.alpha[5 * 30 + 10]).toBe(255);
    s.fill(0); b.fill(0);
    expect((await f.cache.get('subject', 'local', new AbortController().signal))?.some(value => value === 255)).toBe(true);
    expect(f.cutout).toHaveBeenCalledOnce();
  });
  it('preserves the already-refined enlarged mask without a second feather', async () => {
    const f = fixture(); f.change({ width: 300, height: 200 });
    const alpha = new Uint8Array(60_000);
    for (let y = 20; y < 180; y++) for (let x = 100; x < 200; x++) alpha[y * 300 + x] = x === 100 ? 127 : 255;
    f.capture.mockReturnValue(new Uint8Array(240_000).fill(255));
    f.cutout.mockResolvedValue(alpha);
    const result = f.cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await result).toEqual(alpha);
  });
  it('lets connected studio white and a white lettering counter darken through an overly broad product matte', async () => {
    const f = fixture();
    const width = 300, height = 200;
    f.change({ width, height });
    const alpha = new Uint8Array(width * height);
    const rgba = new Uint8Array(alpha.length * 4).fill(255);
    const at = (x: number, y: number) => y * width + x;
    for (let y = 20; y < 180; y++) for (let x = 80; x < 220; x++) {
      const i = at(x, y);
      alpha[i] = 255;
      const label = x >= 130 && x < 144 && y >= 36 && y < 44;
      if (x >= 100 && x < 200 && !label) rgba.set([65, 47, 36, 255], i * 4);
    }
    // The white center of a printed letter has a soft JPEG rim like the white backdrop.
    for (let y = 65; y <= 135; y++) for (let x = 205; x <= 275; x++) {
      const distance = Math.abs(x - 240) + Math.abs(y - 100);
      if (distance > 35) continue;
      alpha[at(x, y)] = 255;
      if (distance > 23) rgba.set([218, 121, 111, 255], at(x, y) * 4);
      else if (distance > 17) rgba.set([251, 252, 251, 255], at(x, y) * 4);
    }
    f.capture.mockReturnValue(rgba);
    f.cutout.mockResolvedValue(alpha);
    const result = f.cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    const background = (await result)!;
    expect(background[at(95, 40)]).toBe(255);
    expect(background[at(240, 100)]).toBe(255);
    expect(background[at(240, 71)]).toBe(0);
    expect(background[at(137, 39)]).toBe(0);
    expect(background[at(150, 55)]).toBe(0);
    const kept = await f.cache.forKeep('background', 'local', new AbortController().signal);
    expect(kept).toEqual(background);
  });

  it('drops work on revision change, including an in-flight result', async () => {
    const f = fixture(); let finish!: (value: typeof f.alpha) => void;
    f.cutout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const old = f.cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    f.change({ revision: 2 });
    expect(f.cache.getStatus()).toBe('idle');
    finish(f.alpha); expect(await old).toBeNull();
    const next = f.cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    expect(await next).not.toBeNull(); expect(f.cutout).toHaveBeenCalledTimes(2);
    f.clear(); expect(f.cache.getStatus()).toBe('idle');
  });
  it('does not borrow whole-photo qualification from S1 without a preview', async () => {
    const f = fixture(); f.change({ sourceTier: 'S1' });
    expect(await f.cache.get('background', 'local', new AbortController().signal)).toBeNull();
    expect(f.cache.getStatus()).toBe('unsupported'); expect(f.capture).not.toHaveBeenCalled();
  });
  it('finds the subject on a layered photo (S4), as after one kept Ask edit, from what the photo shows', async () => {
    const f = fixture(); f.change({ sourceTier: 'S4' });
    const background = f.cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await background).not.toBeNull();
    expect(f.cache.getStatus()).toBe('ready'); expect(f.capture).toHaveBeenCalledOnce();
  });
  it.each([0, -1, 1.5, 3_000_001])('rejects a non-admitted width %s before reading pixels', async width => {
    const f = fixture(); f.change({ width });
    expect(await f.cache.get('subject', 'local', new AbortController().signal)).toBeNull();
    expect(f.cache.getStatus()).toBe('too-large'); expect(f.cutout).not.toHaveBeenCalled(); expect(f.capture).not.toHaveBeenCalled();
  });
  it('admits the exact 3 MP boundary and rejects the next pixel', async () => {
    const f = fixture(); f.change({ width: 2000, height: 1500 });
    f.cache.prepare(); expect(f.cache.getStatus()).toBe('preparing');
    f.change({ width: 2001 }); f.cache.prepare();
    expect(f.cache.getStatus()).toBe('too-large'); await vi.runAllTimersAsync(); expect(f.capture).not.toHaveBeenCalled();
  });
  it('does not infer on the model route or for a pre-cancelled caller', async () => {
    const f = fixture(), abort = new AbortController(); abort.abort();
    expect(await f.cache.get('subject', 'model', new AbortController().signal)).toBeNull();
    expect(await f.cache.get('subject', 'local', abort.signal)).toBeNull();
    await vi.runAllTimersAsync(); expect(f.capture).not.toHaveBeenCalled(); expect(f.cutout).not.toHaveBeenCalled();
  });
  it('cancels a waiter without destroying preparation reused by another waiter', async () => {
    const f = fixture(), abort = new AbortController();
    const first = f.cache.get('subject', 'local', abort.signal), second = f.cache.get('background', 'local', new AbortController().signal);
    abort.abort(); expect(await first).toBeNull(); await vi.runAllTimersAsync();
    expect(await second).not.toBeNull(); expect(f.cutout).toHaveBeenCalledOnce();
  });
  it.each(['empty', 'full', 'shape', 'transparent'] as const)('fails honestly for %s and caches the failure', async failure => {
    const f = fixture();
    if (failure === 'transparent') {
      // Empty / near-empty transparent layers (maxAlpha < 16) have no visible subject to separate.
      for (let i = 3; i < f.rgba.length; i += 4) f.rgba[i] = 0;
    }
    else f.cutout.mockResolvedValue(new Uint8Array(failure === 'shape' ? 1 : 600).fill(failure === 'full' ? 255 : 0));
    const first = f.cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    expect(await first).toBeNull();
    expect(f.cache.getStatus()).toBe(failure === 'transparent' ? 'translucent' : 'no-subject');
    expect(await f.cache.get('subject', 'local', new AbortController().signal)).toBeNull();
    expect(f.cutout).toHaveBeenCalledTimes(failure === 'transparent' ? 0 : 1);
  });
  it('allows an explicit retry after a transient inference failure on the same source', async () => {
    const f = fixture(); f.cutout.mockRejectedValueOnce(new Error('unavailable'));
    const first = f.cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    expect(await first).toBeNull(); expect(f.cache.getStatus()).toBe('unavailable');
    const second = f.cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    expect(await second).not.toBeNull(); expect(f.cutout).toHaveBeenCalledTimes(2);
  });
  it('disposes queued work without capturing or returning masks', async () => {
    const f = fixture(); const pending = f.cache.get('subject', 'local', new AbortController().signal);
    f.cache.dispose(); await vi.runAllTimersAsync(); expect(await pending).toBeNull();
    expect(f.capture).not.toHaveBeenCalled();
  });
  it('reads a small photo through the async full-size capture and prepares the same cutout as the sync read', async () => {
    const width = 300, height = 200;
    const alpha = new Uint8Array(width * height);
    const rgba = new Uint8Array(alpha.length * 4).fill(255);
    for (let y = 20; y < 180; y++) for (let x = 80; x < 220; x++) {
      alpha[y * width + x] = 255;
      if (x >= 100 && x < 200) rgba.set([65, 47, 36, 255], (y * width + x) * 4);
    }
    const run = async (useAsync: boolean) => {
      const source: SubjectBackgroundSource = { identity: {}, width, height, revision: 1, sourceTier: 'S0' };
      const capture = vi.fn(() => rgba.slice());
      const captureAsync = vi.fn(async () => rgba.slice());
      const cutout = vi.fn(async (_source: SubjectBackgroundSource, pixels: Uint8Array) => {
        expect(pixels).toEqual(rgba);
        return alpha;
      });
      const cache = createSubjectBackgroundPreparation({ read: () => source, capture, cutout, ...(useAsync ? { captureAsync } : {}) });
      const subject = cache.get('subject', 'local', new AbortController().signal);
      await vi.runAllTimersAsync();
      const result = await subject;
      const kept = await cache.forKeep('background', 'local', new AbortController().signal);
      return { result, kept, capture, captureAsync, cutout, status: cache.getStatus() };
    };
    const sync = await run(false);
    const async = await run(true);
    expect(async.captureAsync).toHaveBeenCalledOnce();
    expect(async.capture).not.toHaveBeenCalled();
    expect(sync.capture).toHaveBeenCalledOnce();
    expect(async.cutout).toHaveBeenCalledOnce();
    expect(async.status).toBe('ready');
    expect(async.result).not.toBeNull();
    expect(async.result).toEqual(sync.result);
    expect(async.kept).toEqual(sync.kept);
  });
  it('drops an async full-size capture that resolves after the photo changed', async () => {
    let source: SubjectBackgroundSource = { identity: {}, width: 30, height: 20, revision: 1, sourceTier: 'S0' };
    let finish!: (value: Uint8Array) => void;
    const capture = vi.fn(() => new Uint8Array(600 * 4).fill(255));
    const captureAsync = vi.fn(() => new Promise<Uint8Array | null>(resolve => { finish = resolve; }));
    const cutout = vi.fn(async () => new Uint8Array(600).fill(255, 150, 450));
    const cache = createSubjectBackgroundPreparation({ read: () => source, capture, captureAsync, cutout });
    const old = cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(captureAsync).toHaveBeenCalledOnce();
    source = { ...source, revision: 2 };
    finish(new Uint8Array(600 * 4).fill(255));
    await vi.runAllTimersAsync();
    expect(await old).toBeNull();
    expect(cutout).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
  it('tries a small photo again after an async full-size capture comes back empty', async () => {
    const source: SubjectBackgroundSource = { identity: {}, width: 30, height: 20, revision: 1, sourceTier: 'S0' };
    const capture = vi.fn(() => new Uint8Array(600 * 4).fill(255));
    const captureAsync = vi.fn<(source: SubjectBackgroundSource, signal: AbortSignal) => Promise<Uint8Array | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(new Uint8Array(600 * 4).fill(255));
    const cutout = vi.fn(async () => new Uint8Array(600).fill(255, 150, 450));
    const cache = createSubjectBackgroundPreparation({ read: () => source, capture, captureAsync, cutout });
    const first = cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await first).toBeNull();
    expect(cache.getStatus()).toBe('unavailable');

    const second = cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await second).not.toBeNull();
    expect(captureAsync).toHaveBeenCalledTimes(2);
    expect(cache.getStatus()).toBe('ready');
  });
});

describe('large source subject preparation', () => {
  it('keeps the native-size matte available after drafting and refining another photo', async () => {
    const scope = {};
    const original: SubjectBackgroundSource = { identity: {}, width: 40, height: 20, revision: 1,
      sourceTier: 'S0', versionKey: 'original', cacheScope: scope };
    const peer: SubjectBackgroundSource = { ...original, identity: {}, sourceTier: 'S1', versionKey: 'peer' };
    const opaque = (width: number, height: number) => new Uint8Array(width * height * 4).fill(255);
    const divided = (width: number, height: number) => Uint8Array.from({ length: width * height }, (_, index) => index % width < width / 2 ? 0 : 255);
    const cutout = vi.fn(async (source: SubjectBackgroundSource) => divided(source.width, source.height));
    const refineFull = vi.fn(async (width: number, height: number) => divided(width, height));
    const admit = (source: SubjectBackgroundSource) => createSubjectBackgroundPreparation({ read: () => source,
      capture: () => opaque(source.width, source.height), capturePreview: () => ({ width: 20, height: 10, data: opaque(20, 10) }),
      cutout, refineFull });
    const signal = new AbortController().signal;
    const first = admit(original);
    const firstDraft = first.get('background', 'local', signal);
    await vi.runAllTimersAsync();
    const originalMask = await firstDraft;
    expect(originalMask?.length).toBe(800);
    first.dispose();

    const other = admit(peer);
    const peerDraft = other.get('background', 'local', signal);
    await vi.runAllTimersAsync();
    expect(await peerDraft).not.toBeNull();
    const peerKeep = other.forKeep('background', 'local', signal);
    await vi.runAllTimersAsync();
    expect(await peerKeep).not.toBeNull();
    other.dispose();

    const returned = admit({ ...original, identity: {} });
    expect(await returned.get('background', 'local', signal)).toEqual(originalMask);
    expect(await returned.forKeep('background', 'local', signal)).toEqual(originalMask);
    expect(cutout).toHaveBeenCalledTimes(2);
    expect(refineFull).toHaveBeenCalledOnce();
  });
  it('infers once on a preview and captures full pixels only for Keep', async () => {
    const source: SubjectBackgroundSource = { identity: {}, width: 40, height: 20, revision: 1, sourceTier: 'S1' };
    const capture = vi.fn(() => new Uint8Array(40 * 20 * 4).fill(255));
    const capturePreview = vi.fn(() => ({ width: 20, height: 10, data: new Uint8Array(20 * 10 * 4).fill(255) }));
    const cutout = vi.fn(async () => Uint8Array.from({ length: 200 }, (_, i) => i % 20 < 10 ? 0 : 255));
    const refineFull = vi.fn(async () => Uint8Array.from({ length: 800 }, (_, i) => i % 40 < 20 ? 0 : 255));
    const cache = createSubjectBackgroundPreparation({ read: () => source, capture, capturePreview, cutout, refineFull });
    const draft = cache.get('subject', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await draft)?.length).toBe(800);
    expect(capture).not.toHaveBeenCalled();
    const kept = cache.forKeep('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await kept)?.slice(0, 2)).toEqual(new Uint8Array([255, 255]));
    expect(capture).toHaveBeenCalledOnce(); expect(cutout).toHaveBeenCalledOnce(); expect(refineFull).toHaveBeenCalledOnce();
    expect(await cache.forKeep('subject', 'model', new AbortController().signal)).toBeNull();
  });
  it('reuses the cached working cutout across repeated requests, invalidation, Keep, and Undo to an earlier version', async () => {
    const scope = {};
    let source: SubjectBackgroundSource = {
      identity: {},
      width: 40,
      height: 20,
      revision: 1,
      sourceTier: 'S1',
      versionKey: 'doc-v1',
      cacheScope: scope,
    };
    const capture = vi.fn(() => new Uint8Array(40 * 20 * 4).fill(255));
    const capturePreview = vi.fn(() => ({ width: 20, height: 10, data: new Uint8Array(20 * 10 * 4).fill(255) }));
    const cutout = vi.fn(async () => ({
      alpha: Uint8Array.from({ length: 200 }, (_, i) => (i % 20 < 10 ? 0 : 255)),
      method: 'portrait' as const,
    }));
    const refineFull = vi.fn(async () => Uint8Array.from({ length: 800 }, (_, i) => (i % 40 < 20 ? 0 : 255)));
    const cache = createSubjectBackgroundPreparation({ read: () => source, capture, capturePreview, cutout, refineFull });

    const firstBg = cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await firstBg)?.length).toBe(800);
    expect((await cache.get('subject', 'local', new AbortController().signal))?.length).toBe(800);
    expect((await cache.get('background', 'local', new AbortController().signal))?.length).toBe(800);
    expect(capturePreview).toHaveBeenCalledTimes(1);
    expect(cutout).toHaveBeenCalledTimes(1);

    // Session re-admission or selection change on the same rendered version hits the version cache synchronously.
    source = { ...source, identity: {}, revision: 2, versionKey: 'doc-v1' };
    cache.invalidate();
    expect((await cache.get('background', 'local', new AbortController().signal))?.length).toBe(800);
    expect(capturePreview).toHaveBeenCalledTimes(1);
    expect(cutout).toHaveBeenCalledTimes(1);

    const kept = cache.forKeep('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await kept)?.slice(0, 2)).toEqual(new Uint8Array([255, 255]));
    expect(refineFull).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);

    // Re-keeping on the same MRU version reuses the refined full-size mask without another worker pass.
    cache.invalidate();
    expect((await cache.get('background', 'local', new AbortController().signal))?.length).toBe(800);
    expect((await cache.forKeep('background', 'local', new AbortController().signal))?.slice(0, 2)).toEqual(new Uint8Array([255, 255]));
    expect(refineFull).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);

    // Editing to v2 computes once for v2; Undoing back to v1 reuses v1's cached working cutout without re-inference.
    source = { ...source, identity: {}, revision: 3, versionKey: 'doc-v2' };
    const v2Bg = cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await v2Bg)?.length).toBe(800);
    expect(capturePreview).toHaveBeenCalledTimes(2);
    expect(cutout).toHaveBeenCalledTimes(2);

    source = { ...source, identity: {}, revision: 1, versionKey: 'doc-v1' };
    cache.invalidate();
    expect((await cache.get('background', 'local', new AbortController().signal))?.length).toBe(800);
    expect(capturePreview).toHaveBeenCalledTimes(2);
    expect(cutout).toHaveBeenCalledTimes(2);
  });
  it.each(['plain-background', 'portrait'] as const)('preserves an explicit working-size detail seed for %s on Keep', async method => {
    const source: SubjectBackgroundSource = {
      identity: {},
      width: 1200,
      height: 900,
      revision: 1,
      sourceTier: 'S1',
      versionKey: 'plain-v1',
      cacheScope: {},
    };
    const previewAlpha = Uint8Array.from({ length: 400 * 300 }, (_, i) => {
      const x = i % 400, y = Math.floor(i / 400);
      return x >= 100 && x < 300 && y >= 75 && y < 225 ? 255 : 0;
    });
    const refineFull = vi.fn(async (width: number, height: number, _rgba: Uint8Array, _seed: Uint8Array, grid: { width: number; height: number }) => {
      void grid;
      return Uint8Array.from({ length: width * height }, (_, i) => (i % width < width / 2 ? 0 : 255));
    });
    const cache = createSubjectBackgroundPreparation({
      read: () => source,
      capture: () => new Uint8Array(1200 * 900 * 4).fill(255),
      capturePreview: () => ({ width: 400, height: 300, data: new Uint8Array(400 * 300 * 4).fill(255) }),
      cutout: async () => ({ alpha: previewAlpha, method, seedAlpha: previewAlpha }),
      refineFull,
    });
    const draft = cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await draft)?.length).toBe(1200 * 900);
    const kept = cache.forKeep('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    await kept;
    expect(refineFull).toHaveBeenCalledOnce();
    expect(refineFull.mock.calls[0]?.[4]).toEqual({ width: 400, height: 300 });
    expect(refineFull.mock.calls[0]?.[3]).toEqual(previewAlpha);
  });
  it('keeps localized portrait details over the unchanged compact-grid full refinement across cache reuse', async () => {
    const source: SubjectBackgroundSource = { identity: {}, width: 1200, height: 900, revision: 1, sourceTier: 'S1', versionKey: 'details', cacheScope: {} };
    const alpha = Uint8Array.from({ length: 400 * 300 }, (_, i) => i % 400 >= 200 ? 255 : 0);
    const correction = new Int16Array(alpha.length); correction[150 * 400 + 198] = 255;
    alpha[150 * 400 + 198] = 255;
    const seed = Uint8Array.from({ length: 256 * 192 }, (_, i) => i % 256 >= 128 ? 255 : 0);
    const refineFull = vi.fn(async (width: number, height: number) => Uint8Array.from({ length: width * height }, (_, i) => i % width >= width / 2 ? 255 : 0));
    const cache = createSubjectBackgroundPreparation({ read: () => source,
      capture: () => new Uint8Array(1200 * 900 * 4).fill(255),
      capturePreview: () => ({ width: 400, height: 300, data: new Uint8Array(400 * 300 * 4).fill(255) }),
      cutout: async () => ({ alpha, method: 'portrait', seedAlpha: seed, details: { width: 400, height: 300, alpha: correction } }), refineFull });
    let pending = cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync(); await pending;
    cache.invalidate();
    pending = cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync(); await pending;
    const kept = cache.forKeep('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    const full = (await kept)!;
    expect(full[451 * 1200 + 595]).toBe(255);
    expect(full[20 * 1200 + 20]).toBe(0);
    expect(full[20 * 1200 + 1000]).toBe(255);
    expect(refineFull).toHaveBeenCalledWith(1200, 900, expect.any(Uint8Array), seed, { width: 256, height: 192 }, expect.any(AbortSignal));
  });
  it('discards a full refinement if the source changes', async () => {
    let source: SubjectBackgroundSource = { identity: {}, width: 40, height: 20, revision: 1, sourceTier: 'S1' };
    let finish!: (value: Uint8Array) => void;
    const cache = createSubjectBackgroundPreparation({ read: () => source,
      capture: () => new Uint8Array(3200).fill(255),
      capturePreview: () => ({ width: 20, height: 10, data: new Uint8Array(800).fill(255) }),
      cutout: async () => Uint8Array.from({ length: 200 }, (_, i) => i % 20 < 10 ? 0 : 255),
      refineFull: () => new Promise(resolve => { finish = resolve; }),
    });
    const draft = cache.get('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync(); await draft;
    const kept = cache.forKeep('subject', 'local', new AbortController().signal); await vi.runAllTimersAsync();
    source = { ...source, revision: 2 };
    finish(Uint8Array.from({ length: 800 }, (_, i) => i % 40 < 20 ? 0 : 255));
    expect(await kept).toBeNull();
  });

  it('distinguishes featureless studio backdrops from textured backgrounds', async () => {
    const width = 60, height = 40;
    const alpha = Uint8Array.from({ length: width * height }, (_, i) => {
      const x = i % width, y = Math.floor(i / width);
      return x >= 18 && x < 42 && y >= 10 && y < 30 ? 255 : 0;
    });
    const studioWhite = new Uint8Array(width * height * 4);
    const studioSweep = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width);
      const subject = alpha[i]! > 0;
      const white = subject ? [132, 92, 62] : [252, 252, 252];
      const sweepLevel = Math.round(215 - 35 * (x / width) - 25 * (y / height));
      const sweep = subject ? [80, 95, 72] : [sweepLevel, sweepLevel, sweepLevel];
      studioWhite.set([white[0]!, white[1]!, white[2]!, 255], i * 4);
      studioSweep.set([sweep[0]!, sweep[1]!, sweep[2]!, 255], i * 4);
    }
    let rgba = studioWhite;
    let source: SubjectBackgroundSource = { identity: {}, width, height, revision: 1, sourceTier: 'S0' };
    const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba, cutout: async () => alpha });

    const first = cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    await first;
    expect(cache.isBackgroundFeatureless()).toBe(true);

    rgba = studioSweep;
    source = { ...source, revision: 2 };
    const second = cache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    await second;
    expect(cache.isBackgroundFeatureless()).toBe(true);

    // A wide bokeh wash whose colour shifts across the frame (exceeding the eroded window's p85)
    // still produces sub-pixel change under an additional background blur and is treated as already smooth.
    const bokehWidth = 200, bokehHeight = 140;
    const bokehAlpha = Uint8Array.from({ length: bokehWidth * bokehHeight }, (_, i) => {
      const x = i % bokehWidth, y = Math.floor(i / bokehWidth);
      return x >= 55 && x < 145 && y >= 25 && y < 125 ? 255 : 0;
    });
    const bokehRgba = new Uint8Array(bokehWidth * bokehHeight * 4);
    for (let i = 0; i < bokehWidth * bokehHeight; i++) {
      const x = i % bokehWidth, y = Math.floor(i / bokehWidth);
      if (bokehAlpha[i]! > 0) {
        bokehRgba.set([124, 88, 66, 255], i * 4);
      } else {
        const r = Math.round(70 + 110 * (x / bokehWidth) + 28 * Math.sin(y / 14));
        const g = Math.round(95 + 75 * (y / bokehHeight) + 22 * Math.cos(x / 16));
        const b = Math.round(60 + 50 * ((x + y) / (bokehWidth + bokehHeight)));
        bokehRgba.set([r, g, b, 255], i * 4);
      }
    }
    const bokehSource: SubjectBackgroundSource = { identity: {}, width: bokehWidth, height: bokehHeight, revision: 1, sourceTier: 'S0' };
    const bokehCache = createSubjectBackgroundPreparation({ read: () => bokehSource, capture: () => bokehRgba, cutout: async () => bokehAlpha });
    const bokehBg = bokehCache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    await bokehBg;
    expect(bokehCache.isBackgroundFeatureless()).toBe(true);

    const portrait = createSubjectPortrait(160, 107);
    let portraitSource: SubjectBackgroundSource = { identity: {}, width: portrait.width, height: portrait.height, revision: 1, sourceTier: 'S0' };
    const portraitCache = createSubjectBackgroundPreparation({
      read: () => portraitSource,
      capture: () => new Uint8Array(portrait.rgba.buffer, portrait.rgba.byteOffset, portrait.rgba.byteLength),
      cutout: async () => portrait.alpha,
    });
    const third = portraitCache.get('background', 'local', new AbortController().signal);
    await vi.runAllTimersAsync();
    await third;
    expect(portraitCache.isBackgroundFeatureless()).toBe(false);
    portraitSource = { ...portraitSource, revision: 2 };
    expect(portraitCache.isBackgroundFeatureless()).toBe(false);
  });
});


it('keeps a contrast recovery available as a draft with its image-resolution seed and needs-check status', async () => {
  const width = 400, height = 300, rgba = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 60; y < 240; y += 1) for (let x = 120; x < 280; x += 1) {
    alpha[y * width + x] = 255; rgba.set([40, 40, 40, 255], (y * width + x) * 4);
  }
  const source = { identity: {}, width: 4000, height: 3000, revision: 1, sourceTier: 'S1' as const };
  const refineFullFromSource = vi.fn(async () => new Uint8Array(source.width * source.height));
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => null,
    capturePreview: () => ({ width, height, data: rgba }),
    cutout: async () => ({ alpha, seedAlpha: alpha, method: 'contrast' }), refineFullFromSource });
  const working = cache.getWorking(new AbortController().signal); await vi.runAllTimersAsync();
  expect((await working)?.alpha).toEqual(alpha);
  expect(cache.isSubjectLowConfidence()).toBe(true);
  // Draft preparation retains the working grid; only an explicit request for the full mask refines it.
  expect(refineFullFromSource).not.toHaveBeenCalled();
  const full = cache.getRefined('subject', new AbortController().signal); await vi.runAllTimersAsync(); await full;
  expect(refineFullFromSource).toHaveBeenCalledWith(source, alpha, { width, height }, expect.any(AbortSignal));
  cache.dispose();
});


it('retains raw face evidence for small or distant people even without portrait confidence', async () => {
  const f = fixture();
  const source = { identity: {}, width: 30, height: 20, revision: 1, sourceTier: 'S0' as const };
  const faceGrid = { grid: new Float32Array(256 * 256), portraitEvidence: false,
    preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1' as const, sourceWidth: 30, sourceHeight: 20, resizedWidth: 256, resizedHeight: 171, padLeft: 0, padTop: 42 } };
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => f.rgba,
    cutout: async () => ({ alpha: f.alpha, method: 'portrait', faceGrid }) });
  const work = cache.getWorking(new AbortController().signal); await vi.runAllTimersAsync(); await work;
  expect(cache.hasFace()).toBe(true);
  cache.dispose(); f.cache.dispose();
});


it.each([false, true])('derives confidence from returned region guidance, not selection metadata (%s)', async guidedByRegion => {
  const width = 400, height = 300, rgba = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 60; y < 240; y += 1) for (let x = 120; x < 280; x += 1) {
    alpha[y * width + x] = 255; rgba.set([40, 40, 40, 255], (y * width + x) * 4);
  }
  const source = { identity: {}, width, height, revision: 1, sourceTier: 'S0' as const };
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba,
    cutout: async () => ({ alpha, method: 'contrast', guidedByRegion }) });
  const work = cache.getWorking(new AbortController().signal); await vi.runAllTimersAsync();
  expect((await work)?.guidedByRegion).toBe(guidedByRegion);
  expect(cache.isSubjectLowConfidence()).toBe(!guidedByRegion);
  cache.dispose();
});

it('reuses source alpha directly for transparent cutout PNGs without running IS-Net and composites white without fringes', async () => {
  const { replaceSubjectBackground } = await import('@/lib/selection/subjectBackgroundFill');
  const width = 40, height = 60;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const inside = x >= 6 && x < 34 && y >= 4 && y < 56;
      if (inside) {
        rgba[i] = 45; rgba[i + 1] = 100; rgba[i + 2] = 180; rgba[i + 3] = 255;
      } else {
        // Garbage red RGB under alpha=0 must never bleed into the white backdrop.
        rgba[i] = 255; rgba[i + 1] = 0; rgba[i + 2] = 0; rgba[i + 3] = 0;
      }
    }
  }
  const source = { identity: {}, width, height, revision: 1, sourceTier: 'S0' as const };
  const cutout = vi.fn(async () => null);
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba, cutout });
  const bgPending = cache.getReplacementBackground(new AbortController().signal);
  await vi.runAllTimersAsync();
  const bgMask = await bgPending;
  expect(cutout).not.toHaveBeenCalled();
  expect(cache.getStatus()).toBe('ready');
  expect(cache.isSourceAlphaCutout()).toBe(true);
  expect(cache.isSubjectLowConfidence()).toBe(false);
  expect(bgMask).not.toBeNull();
  expect(bgMask![0]).toBe(255);
  expect(bgMask![30 * width + 20]).toBe(0);

  const subjectPending = cache.get('subject', 'local', new AbortController().signal);
  await vi.runAllTimersAsync();
  const subjectMask = (await subjectPending)!;
  const composited = replaceSubjectBackground({ width, height, rgba, subjectAlpha: subjectMask, background: [255, 255, 255], shadow: 'none' });
  // Transparent corner with garbage red RGB becomes exact pure white with zero red fringe.
  expect([composited.rgba[0], composited.rgba[1], composited.rgba[2], composited.rgba[3]]).toEqual([255, 255, 255, 255]);
  // Interior subject stays exact blue.
  const mid = (30 * width + 20) * 4;
  expect([composited.rgba[mid], composited.rgba[mid + 1], composited.rgba[mid + 2], composited.rgba[mid + 3]]).toEqual([45, 100, 180, 255]);
  cache.dispose();
});

it.each([
  { busy: true, subjectWidth: 10, blocked: true },
  { busy: false, subjectWidth: 10, blocked: false },
  { busy: true, subjectWidth: 60, blocked: false },
])('requires confirmation only for a small portrait matte in a busy scene (%j)', async ({ busy, subjectWidth, blocked }) => {
  const width = 300, height = 200;
  const alpha = new Uint8Array(width * height);
  const rgba = new Uint8Array(alpha.length * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const index = y * width + x;
    const person = x >= 205 && x < 205 + subjectWidth && y >= 55 && y < 160;
    const panel = busy && x < 183 && y >= 35 && y < 165;
    const value = person ? 35 : panel ? (x % 20 < 3 ? 65 : 138) : busy && y >= 165 ? 94 : 238;
    rgba.set([value, value, value, 255], index * 4);
    alpha[index] = person ? 255 : 0;
  }
  const source = { identity: {}, width, height, revision: 1, versionKey: 'scene', sourceTier: 'S0' as const };
  const faceGrid = { grid: new Float32Array(256 * 256), portraitEvidence: true, preprocess: {
    kind: 'rgba8-aspect-fit-letterbox-256-v1' as const, sourceWidth: width, sourceHeight: height,
    resizedWidth: 256, resizedHeight: 171, padLeft: 0, padTop: 42,
  } };
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba,
    cutout: async () => ({ alpha, method: 'portrait', faceGrid }),
  });
  const signal = new AbortController().signal;
  const pending = cache.getReplacementBackgroundDraft(signal);
  await vi.runAllTimersAsync();
  const draft = await pending;
  if (blocked) expect(draft === null).toBe(true);
  else expect(draft?.alpha).toEqual(Uint8Array.from(alpha, value => 255 - value));
  cache.invalidate();
  expect(await cache.getReplacementBackground(signal)).toEqual(draft?.alpha ?? null);
  expect(await cache.get('subject', 'local', signal)).toEqual(alpha);
  cache.dispose();
});

// say-yes: a rough-edged matte of one subject still drafts; the person corrects it with one click on the photo.
it('drafts a low-confidence single subject instead of asking for a click first', async () => {
  const width = 400, height = 300, rgba = new Uint8Array(width * height * 4).fill(255), alpha = new Uint8Array(width * height);
  for (let y = 60; y < 240; y += 1) for (let x = 120; x < 280; x += 1) {
    alpha[y * width + x] = 255; rgba.set([40, 40, 40, 255], (y * width + x) * 4);
  }
  const source = { identity: {}, width, height, revision: 1, sourceTier: 'S0' as const };
  const cache = createSubjectBackgroundPreparation({ read: () => source, capture: () => rgba,
    cutout: async () => ({ alpha, method: 'contrast' }) });
  const working = cache.getWorking(new AbortController().signal); await vi.runAllTimersAsync(); await working;
  expect(cache.isSubjectLowConfidence()).toBe(true);
  expect(cache.pick()).toEqual({ kind: 'draft' });
  expect(cache.subjectNeedsPick()).toBe(false);
  expect(cache.replacementNeedsSubjectConfirmation()).toBe(false);
  cache.dispose();
});

it('falls back to a rough plain-wall outline when the finder fails, and keeps offline connection notice intact', async () => {
  const width = 120, height = 100;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const wallAlpha = new Uint8Array(width * height);
  for (let y = 20; y < 80; y += 1) for (let x = 30; x < 90; x += 1) {
    rgba.set([160, 70, 55, 255], (y * width + x) * 4);
    wallAlpha[y * width + x] = 255;
  }
  const source = { identity: {}, width, height, revision: 1, sourceTier: 'S0' as const };
  const fallback = createSubjectBackgroundPreparation({
    read: () => source,
    capture: () => rgba,
    cutout: async () => { throw new Error('worker crashed'); },
    finishReplacementCutout: async ({ finderUnavailable }) => (
      finderUnavailable ? { width, height, alpha: wallAlpha, roughRim: true } : null
    ),
  });
  const pending = fallback.getReplacementBackgroundDraft(new AbortController().signal, { transparent: true });
  await vi.runAllTimersAsync();
  const draft = await pending;
  expect(draft?.roughRim).toBe(true);
  expect(fallback.isRoughRim()).toBe(true);
  expect(draft?.alpha[50 * width + 60]).toBe(0);
  expect(draft?.alpha[5 * width + 5]).toBe(255);
  fallback.dispose();

  const offline = createSubjectBackgroundPreparation({
    read: () => source,
    capture: () => rgba,
    cutout: async () => { throw modelStartError('offline', 'Failed to fetch'); },
    finishReplacementCutout: async () => ({ width, height, alpha: wallAlpha, roughRim: true }),
  });
  const offlinePending = offline.getReplacementBackgroundDraft(new AbortController().signal, { transparent: true });
  await vi.runAllTimersAsync();
  expect(await offlinePending).toBeNull();
  expect(offline.needsConnection()).toBe(true);
  expect(offline.isRoughRim()).toBe(false);
  offline.dispose();
});
