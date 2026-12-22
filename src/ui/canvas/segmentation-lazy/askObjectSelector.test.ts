import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askObjectSelectorDeclined, askObjectSelectorWorkSize, declineAskObjectSelector, enlargeMask, resetAskObjectSelectorForTests, resumeAskObjectSelector,
  selectAskObject, warmAskObjectSelector,
} from './askObjectSelector';
import type { PromptMask, PromptOutcome } from './promptSegmentationClient';

afterEach(() => resetAskObjectSelectorForTests());

const identityFeather = vi.fn((mask: Float32Array) => mask);
type SelectArgs = Parameters<NonNullable<Parameters<typeof selectAskObject>[0]['client']>['select']>[0];

/** A client whose mask is a filled box in the requested output space. */
function boxClient(box: { x0: number; y0: number; x1: number; y1: number }) {
  return {
    select: vi.fn(async (args: SelectArgs): Promise<PromptOutcome<PromptMask>> => {
      const { width, height } = args.output;
      const alpha = new Uint8Array(width * height);
      for (let y = box.y0; y < box.y1; y++) alpha.fill(255, y * width + box.x0, y * width + box.x1);
      return { ok: true, value: { width, height, alpha, decodes: args.mode === 'click' ? 1 : 3, decodeMs: 6 } };
    }),
  };
}

const base = (client: { select: (args: SelectArgs) => Promise<PromptOutcome<PromptMask>> }) => ({
  sampleKey: 'photo:3:1024', read: () => ({ width: 8, height: 4, data: new Uint8Array(128) }),
  docWidth: 8, docHeight: 4, points: [{ x: 2.5, y: 1.5 }], mode: 'click' as const,
  signal: new AbortController().signal, feather: identityFeather, featherRadiusPx: 2, client,
});

describe('Ask marks on the on-device object selector', () => {
  it('asks at the selector work size and returns a document-sized mask', async () => {
    expect(askObjectSelectorWorkSize(4000, 3000)).toEqual({ width: 1024, height: 768 });
    expect(askObjectSelectorWorkSize(600, 400)).toEqual({ width: 600, height: 400 });
    const client = boxClient({ x0: 1, y0: 1, x1: 4, y1: 3 });
    const result = await selectAskObject(base(client));
    expect(result.ok).toBe(true);
    const args = client.select.mock.calls[0]![0];
    expect(args.output).toEqual({ width: 8, height: 4 });
    expect(args.points).toEqual([{ x: 2.5, y: 1.5 }]);
    expect(args.mode).toBe('click');
    const mask = (result as { mask: Float32Array }).mask;
    expect(mask.length).toBe(32);
    expect(mask[1 * 8 + 2]).toBe(1);
    expect(mask[0]).toBe(0);
  });

  it('scales stroke points from a large document into the work space and feathers before enlarging', async () => {
    const client = boxClient({ x0: 100, y0: 100, x1: 400, y1: 300 });
    const feather = vi.fn((mask: Float32Array) => mask);
    const result = await selectAskObject({
      ...base(client), docWidth: 3000, docHeight: 2000, mode: 'stroke', feather, featherRadiusPx: 12,
      points: [{ x: 600, y: 600 }, { x: 900, y: 750 }, { x: 5000, y: -10 }],
    });
    const args = client.select.mock.calls[0]![0];
    expect(args.output).toEqual({ width: 1024, height: 683 });
    expect(args.points[0]!.x).toBeCloseTo(600 * 1024 / 3000);
    // Points outside the photo are clamped onto it.
    expect(args.points[2]!.x).toBeLessThan(1024);
    expect(args.points[2]!.y).toBe(0);
    // 6 MP is over the direct-feather limit: feathered at work size with a scaled radius.
    expect(feather).toHaveBeenCalledWith(expect.any(Float32Array), 1024, 683, 4);
    expect((result as { mask: Float32Array }).mask.length).toBe(3000 * 2000);
  });

  it('passes every refusal through as a reason, never a mask', async () => {
    for (const reason of ['cpu-only', 'not-allowed', 'offline', 'download-failed', 'no-object', 'cancelled', 'invalid-output', 'failed'] as const) {
      const client = { select: vi.fn(async () => ({ ok: false as const, reason })) };
      await expect(selectAskObject(base(client))).resolves.toEqual({ ok: false, reason });
    }
  });

  it('refuses a mask of the wrong size', async () => {
    const client = { select: vi.fn(async () => ({ ok: true as const, value: { width: 2, height: 2, alpha: new Uint8Array(4), decodes: 1, decodeMs: 1 } })) };
    await expect(selectAskObject(base(client))).resolves.toEqual({ ok: false, reason: 'invalid-output' });
  });

  it('reads the photo only when the selector asks for the frame', async () => {
    const read = vi.fn(() => null);
    const client = { select: vi.fn(async (args: SelectArgs) => {
      expect(read).not.toHaveBeenCalled();
      await expect(Promise.resolve().then(() => args.frame())).rejects.toThrow();
      return { ok: false as const, reason: 'failed' as const };
    }) };
    await selectAskObject({ ...base(client), read });
    expect(read).toHaveBeenCalledOnce();
  });

  it('offers the larger photo for zoom windows only when the document is larger than the work size', async () => {
    const readAt = vi.fn((maxEdge: number) => ({ width: Math.min(3000, maxEdge), height: Math.min(2000, maxEdge * 2 / 3), data: new Uint8Array(Math.min(3000, maxEdge) * Math.min(2000, maxEdge * 2 / 3) * 4) }));
    const small = boxClient({ x0: 0, y0: 0, x1: 2, y1: 2 });
    await selectAskObject({ ...base(small), readAt });
    expect(small.select.mock.calls[0]![0].source).toBeUndefined();
    const large = boxClient({ x0: 0, y0: 0, x1: 2, y1: 2 });
    await selectAskObject({ ...base(large), docWidth: 3000, docHeight: 2000, readAt });
    // Only the edge fit's full-size read (after the outline): the zoom source itself is read on demand.
    expect(readAt.mock.calls).toEqual([[3000]]);
    const source = large.select.mock.calls[0]![0].source!;
    expect(await source(3072)).toMatchObject({ width: 3000, height: 2000 });
    expect(readAt).toHaveBeenCalledWith(3072);
  });

  it('stops asking once the person cancels the download, until they ask for it again', async () => {
    const client = boxClient({ x0: 0, y0: 0, x1: 2, y1: 2 });
    declineAskObjectSelector();
    expect(askObjectSelectorDeclined()).toBe(true);
    await expect(selectAskObject(base(client))).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(client.select).not.toHaveBeenCalled();
    resumeAskObjectSelector();
    await expect(selectAskObject(base(client))).resolves.toMatchObject({ ok: true });
  });

  it('Cancel on the first-use download stops it and keeps the quick pick for the session; a newer mark does not', async () => {
    let seen: AbortSignal | null = null;
    const client = { select: vi.fn(async (args: SelectArgs) => {
      const signal = args.signal!;
      seen = signal;
      args.onProgress?.({ loaded: 10, total: 100 });
      if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      return { ok: false as const, reason: 'cancelled' as const };
    }) };
    const newer = new AbortController();
    const first = selectAskObject({ ...base(client), signal: newer.signal, onProgress: () => newer.abort() });
    await expect(first).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(seen!.aborted).toBe(true);
    expect(askObjectSelectorDeclined()).toBe(false);
    const cancelled = selectAskObject({ ...base(client), onProgress: (_progress, cancel) => cancel() });
    await expect(cancelled).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(askObjectSelectorDeclined()).toBe(true);
  });

  it('warms only when the model is already on this device: entering a mark mode never downloads', async () => {
    const read = vi.fn(() => ({ width: 2, height: 2, data: new Uint8ClampedArray(16) }));
    const uncached = { isCached: vi.fn(async () => false), encode: vi.fn() };
    await expect(warmAskObjectSelector({ sampleKey: 'k', read, signal: new AbortController().signal, client: uncached })).resolves.toBe(false);
    expect(uncached.encode).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();

    const cached = { isCached: vi.fn(async () => true), encode: vi.fn(async () => ({ ok: true as const, value: { encodeMs: 135, reused: false } })) };
    await expect(warmAskObjectSelector({ sampleKey: 'k', read, signal: new AbortController().signal, client: cached })).resolves.toBe(true);
    expect(cached.encode).toHaveBeenCalledWith(expect.objectContaining({ sampleKey: 'k', frame: expect.objectContaining({ width: 2, height: 2 }) }));

    declineAskObjectSelector();
    cached.isCached.mockClear();
    await expect(warmAskObjectSelector({ sampleKey: 'k', read, signal: new AbortController().signal, client: cached })).resolves.toBe(false);
    expect(cached.isCached).not.toHaveBeenCalled();
  });

  it('enlarges a binary mask with soft edges and keeps it unchanged at the same size', () => {
    const src = Float32Array.from([0, 1, 0, 1]);
    expect(enlargeMask(src, 2, 2, 2, 2)).toBe(src);
    const big = enlargeMask(src, 2, 2, 4, 4);
    expect(big.length).toBe(16);
    expect(big.every(v => v >= 0 && v <= 1)).toBe(true);
    expect(big[3]).toBe(1);
  });

  it('fits the outline of an object to the photo, so a recolour reaches its edge and stops at the backdrop', async () => {
    // A white box on beige; the coarse model outline sits two pixels outside it on the left and top.
    const width = 120, height = 80, box = { x0: 30, y0: 20, x1: 90, y1: 60 };
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width);
      const inside = x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
      data.set(inside ? [246, 246, 244, 255] : [196, 176, 150, 255], i * 4);
    }
    const client = boxClient({ x0: box.x0 - 2, y0: box.y0 - 2, x1: box.x1, y1: box.y1 });
    const result = await selectAskObject({
      sampleKey: 'photo:edge', read: () => ({ width, height, data: data.slice() }), docWidth: width, docHeight: height,
      points: [{ x: 60, y: 40 }], mode: 'click', signal: new AbortController().signal, featherRadiusPx: 4, client,
    });
    const mask = (result as { mask: Float32Array }).mask;
    const at = (x: number, y: number) => mask[y * width + x]!;
    for (const [x, y] of [[box.x0 + 1, 40], [box.x1 - 2, 40], [60, box.y0 + 1], [60, box.y1 - 2]] as const) expect(at(x, y)).toBeGreaterThan(0.95);
    for (const [x, y] of [[box.x0 - 3, 40], [box.x1 + 2, 40], [60, box.y0 - 3], [60, box.y1 + 2]] as const) expect(at(x, y)).toBeLessThan(0.05);
  });

  it('fits a large photo at its full size, read once after the outline arrives', async () => {
    const readAt = vi.fn((maxEdge: number) => ({ width: 3000, height: 2000, data: new Uint8Array(3000 * 2000 * 4), maxEdge }));
    const client = boxClient({ x0: 100, y0: 100, x1: 400, y1: 300 });
    const result = await selectAskObject({ ...base(client), docWidth: 3000, docHeight: 2000, readAt, featherRadiusPx: 12 });
    expect(result.ok).toBe(true);
    expect(readAt.mock.calls).toEqual([[3000]]);
  });
});
