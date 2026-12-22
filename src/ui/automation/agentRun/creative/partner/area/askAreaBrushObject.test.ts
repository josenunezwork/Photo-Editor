import { describe, expect, it, vi } from 'vitest';
import {
  brushMarkSeed,
  brushObjectHoldsMark,
  cancelAskAreaBrushObjectResolution,
  isAskAreaBrushStroke,
  noteAskAreaBrushStroke,
  resolveAskAreaBrushObject,
} from './askAreaBrushObject';

const W = 20, H = 20;
const rect = (x0: number, y0: number, x1: number, y1: number) => {
  const m = new Float32Array(W * H);
  for (let y = y0; y < y1; y += 1) m.fill(1, y * W + x0, y * W + x1);
  return m;
};

describe('a brush mark resolved to the object it points at', () => {
  it('seeds at the marked pixel nearest the weighted centre, even for a stroke shaped like a ring', () => {
    expect(brushMarkSeed(rect(4, 4, 9, 9), W)).toEqual({ x: 6.5, y: 6.5 });
    const ring = rect(2, 2, 12, 12);
    const hole = rect(4, 4, 10, 10);
    for (let i = 0; i < ring.length; i += 1) if (hole[i]) ring[i] = 0;
    const seed = brushMarkSeed(ring, W)!;
    expect(ring[Math.floor(seed.y) * W + Math.floor(seed.x)]).toBe(1);
    expect(brushMarkSeed(new Float32Array(W * H), W)).toBeNull();
  });

  it('takes the object only when it holds most of the mark and is not the backdrop', () => {
    const object = rect(2, 2, 12, 12);
    expect(brushObjectHoldsMark(rect(4, 4, 9, 9), object)).toBe(true);
    // A rough stroke that spills a little past the object still points at it.
    expect(brushObjectHoldsMark(rect(4, 4, 14, 9), object)).toBe(true);
    // A stroke spread mostly outside the object (across two things) keeps its own outline.
    expect(brushObjectHoldsMark(rect(8, 4, 20, 9), object)).toBe(false);
    // Most of the photo is the backdrop, not an object.
    expect(brushObjectHoldsMark(rect(4, 4, 9, 9), rect(0, 0, 20, 16))).toBe(false);
  });

  it('hands out the object at once and the refined outline to requests; a newer stroke stops the refining', async () => {
    const signal = new AbortController().signal;
    const mark = rect(4, 4, 9, 9), object = rect(2, 2, 12, 12), better = rect(2, 2, 13, 12);
    let finish = (_mask: Float32Array | null) => {};
    const refine = vi.fn((_object: Float32Array, _signal: AbortSignal) => new Promise<Float32Array | null>(resolve => { finish = resolve; }));
    noteAskAreaBrushStroke(mark, W, H, async () => object, null, refine);
    const first = vi.fn();
    const request = resolveAskAreaBrushObject(mark, signal, first);
    await vi.waitFor(() => expect(first).toHaveBeenCalledWith(object));
    await vi.waitFor(() => expect(refine).toHaveBeenCalledOnce());
    finish(better);
    expect(await request).toBe(better);

    // An outline that no longer holds the stroke, or none, keeps the object.
    const again = rect(4, 4, 9, 9);
    noteAskAreaBrushStroke(again, W, H, async () => object, null, async () => rect(15, 15, 18, 18));
    expect(await resolveAskAreaBrushObject(again, signal)).toBe(object);

    const stopped = rect(4, 4, 9, 9);
    noteAskAreaBrushStroke(stopped, W, H, async () => object, null, refine);
    void resolveAskAreaBrushObject(stopped, signal);
    await vi.waitFor(() => expect(refine).toHaveBeenCalledTimes(2));
    cancelAskAreaBrushObjectResolution();
    expect(refine.mock.calls[1]![1].aborted).toBe(true);
  });

  it('resolves only Brush marks, once per mark, and keeps the mark when the rule says so', async () => {
    const signal = new AbortController().signal;
    const mark = rect(4, 4, 9, 9);
    const object = rect(2, 2, 12, 12);
    const resolve = vi.fn(async () => object);
    expect(await resolveAskAreaBrushObject(mark, signal)).toBeNull();
    noteAskAreaBrushStroke(mark, W, H, resolve);
    expect(isAskAreaBrushStroke(mark)).toBe(true);
    expect(await resolveAskAreaBrushObject(mark, signal)).toBe(object);
    expect(await resolveAskAreaBrushObject(mark, signal)).toBe(object);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect((resolve.mock.calls as unknown[][])[0]?.[0]).toEqual({ x: 6.5, y: 6.5 });

    const spread = rect(8, 4, 20, 9);
    noteAskAreaBrushStroke(spread, W, H, async () => object);
    expect(await resolveAskAreaBrushObject(spread, signal)).toBeNull();

    const aborted = new AbortController();
    aborted.abort();
    expect(await resolveAskAreaBrushObject(mark, aborted.signal)).toBeNull();
  });
});

describe('a newer mark cancels the object still being found for an older one', () => {
  it('aborts the older stroke and finds its object again only if asked again', async () => {
    const signals: AbortSignal[] = [];
    const object = rect(2, 2, 14, 14);
    let finish = (_: Float32Array | null) => undefined as void;
    const resolve = vi.fn((_seed: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<Float32Array | null>(done => { finish = done; });
    });
    const older = noteAskAreaBrushStroke(rect(4, 4, 9, 9), W, H, resolve);
    const pending = resolveAskAreaBrushObject(older, new AbortController().signal);
    await Promise.resolve();
    noteAskAreaBrushStroke(rect(10, 10, 14, 14), W, H, vi.fn(async () => null));
    expect(signals[0]!.aborted).toBe(true);
    finish(object);
    expect(await pending).toBeNull();
    // Asked again, the older stroke starts over instead of reusing the cancelled answer.
    const again = resolveAskAreaBrushObject(older, new AbortController().signal);
    await Promise.resolve();
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(signals[1]!.aborted).toBe(false);
    finish(object);
    expect(await again).toBe(object);
  });

  it('a Point click cancels it too, and a finished outline is never cancelled', async () => {
    let signal = null as AbortSignal | null;
    const mark = noteAskAreaBrushStroke(rect(4, 4, 9, 9), W, H, async (_seed, s) => { signal = s; return rect(2, 2, 14, 14); });
    const done = await resolveAskAreaBrushObject(mark, new AbortController().signal);
    expect(done).not.toBeNull();
    cancelAskAreaBrushObjectResolution();
    expect(signal!.aborted).toBe(false);
    expect(await resolveAskAreaBrushObject(mark, new AbortController().signal)).toBe(done);
  });
});
