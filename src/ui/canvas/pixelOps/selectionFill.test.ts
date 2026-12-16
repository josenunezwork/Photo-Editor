import { describe, expect, it, vi } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import { applySelectionFill, prepareSelectionFill, type PreparedSelectionFill } from './selectionFill';
import { runSelectionFillWorker } from './selectionFillWorkerHost';
import type { SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const W = 200, H = 160;
const layer = createRasterLayer({ name: 'Photo', width: W, height: H });

function selection(strength: (x: number, y: number) => number): Selection {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data[y * W + x] = strength(x, y);
  return createSelectionFromMask(W, H, data);
}
function photo(alpha: (x: number, y: number) => number = () => 255): ReadbackPixels {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set([x, y, 100, alpha(x, y)], (y * W + x) * 4);
  return { data, width: W, height: H };
}
const box = (x: number, y: number, x0: number, y0: number, x1: number, y1: number): boolean => x >= x0 && x < x1 && y >= y0 && y < y1;
function prepared(result: ReturnType<typeof prepareSelectionFill>): PreparedSelectionFill {
  if ('skip' in result) throw new Error(result.skip.message);
  return result;
}
const flat = (p: PreparedSelectionFill): Uint8ClampedArray => new Uint8ClampedArray(p.region.w * p.region.h * 4).fill(255);

describe('selection fill region', () => {
  it('fills every pixel a feathered selection touches, then blends each by its own strength', () => {
    const feather = selection((x, y) => (box(x, y, 90, 70, 110, 90) ? 1 : box(x, y, 80, 60, 120, 100) ? 0.25 : 0));
    const source = photo();
    const p = prepared(prepareSelectionFill(layer, source, feather, 'texture'));
    expect(p.changed).toEqual({ x: 80, y: 60, w: 40, h: 40 });
    const stateAt = (x: number, y: number) => p.state[(y - p.region.y) * p.region.w + x - p.region.x];
    expect([stateAt(82, 62), stateAt(100, 80), stateAt(79, 62)]).toEqual([FILL_HOLE, FILL_HOLE, FILL_KNOWN]);
    const { output, rect } = applySelectionFill(p, source, flat(p));
    expect(rect).toEqual(p.changed);
    expect([...output.subarray((80 * W + 100) * 4, (80 * W + 100) * 4 + 4)]).toEqual([255, 255, 255, 255]);
    expect(output[(62 * W + 82) * 4]).toBe(Math.round(82 * 0.75 + 255 * 0.25));
    let outside = 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      if (!box(x, y, 80, 60, 120, 100)) for (let c = 0; c < 4; c += 1) if (output[(y * W + x) * 4 + c] !== source.data[(y * W + x) * 4 + c]) outside += 1;
    }
    expect(outside).toBe(0);
  });

  it('keeps alpha and takes no part of the fill from, or into, clear pixels', () => {
    const source = photo((x) => (x < 60 ? 0 : x < 100 ? 120 : 255));
    const p = prepared(prepareSelectionFill(layer, source, selection((x, y) => Number(box(x, y, 50, 60, 130, 100))), 'texture'));
    const stateAt = (x: number, y: number) => p.state[(y - p.region.y) * p.region.w + x - p.region.x];
    expect([stateAt(55, 80), stateAt(70, 80), stateAt(120, 80)]).toEqual([FILL_IGNORED, FILL_HOLE, FILL_HOLE]);
    expect([stateAt(70, 50), stateAt(150, 80)]).toEqual([FILL_IGNORED, FILL_KNOWN]);
    const { output } = applySelectionFill(p, source, flat(p));
    for (let n = 3; n < output.length; n += 4) if (output[n] !== source.data[n]) throw new Error(`alpha changed at ${n}`);
  });

  it('copies from see-through pixels when the photo has no solid ones', () => {
    const p = prepared(prepareSelectionFill(layer, photo(() => 120), selection((x, y) => Number(box(x, y, 80, 60, 120, 100))), 'texture'));
    expect(p.state.includes(FILL_KNOWN)).toBe(true);
  });

  it('takes a selection at the corner of the photo', () => {
    const p = prepared(prepareSelectionFill(layer, photo(), selection((x, y) => Number(box(x, y, 0, 0, 40, 40))), 'texture'));
    expect([p.region.x, p.region.y, p.changed]).toEqual([0, 0, { x: 0, y: 0, w: 40, h: 40 }]);
  });

  it.each([
    ['No selected pixels on the active layer.', photo(), selection((x, y) => (box(x, y, 5, 5, 6, 6) ? 0.001 : 0))],
    ['The selected area is transparent, so there is nothing to fill.', photo((x) => (x < 100 ? 0 : 255)), selection((x, y) => Number(box(x, y, 10, 10, 60, 60)))],
    ['This fill needs surrounding pixels to sample from.', photo(), selection(() => 1)],
  ])('explains itself: %s', (message, source, chosen) => {
    expect(prepareSelectionFill(layer, source, chosen, 'texture')).toEqual({ skip: { message, tone: 'info' } });
  });
});

describe('selection fill worker host', () => {
  function rig() {
    const worker = { onmessage: null, onerror: null, onmessageerror: null, postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
    const job = prepared(prepareSelectionFill(layer, photo(), selection((x, y) => Number(box(x, y, 80, 60, 120, 100))), 'smooth'));
    const say = (data: SelectionFillWorkerResponse) => worker.onmessage?.({ data } as MessageEvent);
    return { worker, job, say, bytes: job.region.w * job.region.h * 4 };
  }

  it('passes progress on, returns the pixels and ends the worker', async () => {
    const { worker, job, say, bytes } = rig();
    const onProgress = vi.fn();
    const run = runSelectionFillWorker(() => worker, job, { signal: new AbortController().signal, onProgress });
    say({ kind: 'progress', fraction: 0.5 });
    say({ kind: 'done', pixels: new ArrayBuffer(bytes) });
    expect((await run).kind).toBe('ok');
    expect(onProgress).toHaveBeenCalledWith(0.5);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('stops the worker at once when cancelled, and never starts one already cancelled', async () => {
    const { worker, job } = rig();
    const controller = new AbortController();
    const run = runSelectionFillWorker(() => worker, job, { signal: controller.signal });
    controller.abort();
    expect(await run).toEqual({ kind: 'cancelled' });
    expect(worker.terminate).toHaveBeenCalledOnce();
    const create = vi.fn(() => worker);
    expect(await runSelectionFillWorker(create, rig().job, { signal: controller.signal })).toEqual({ kind: 'cancelled' });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a short reply, a worker error and a worker that cannot start', async () => {
    const signal = new AbortController().signal;
    const short = rig();
    const first = runSelectionFillWorker(() => short.worker, short.job, { signal });
    short.say({ kind: 'done', pixels: new ArrayBuffer(8) });
    expect((await first).kind).toBe('failed');
    const broken = rig();
    const second = runSelectionFillWorker(() => broken.worker, broken.job, { signal });
    broken.worker.onerror?.({} as ErrorEvent);
    expect((await second).kind).toBe('failed');
    expect((await runSelectionFillWorker(() => { throw new Error('no worker'); }, rig().job, { signal })).kind).toBe('failed');
  });
});
