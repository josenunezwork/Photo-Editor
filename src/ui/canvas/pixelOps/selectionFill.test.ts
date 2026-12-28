import { describe, expect, it, vi } from 'vitest';

import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import type { ReadbackPixels } from '@/engine/Compositor';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import {
  applySelectionFill,
  applySelectionFillAsync,
  prepareSelectionFill,
  prepareSelectionFillAsync,
  runInteractiveSelectionFill,
  settleSelectionFillHistory,
  type PreparedSelectionFill,
  widerCoverage,
} from './selectionFill';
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
    const { output, rect } = applySelectionFill(p, flat(p));
    expect(rect).toEqual(p.changed);
    expect(output.length).toBe(40 * 40 * 4);
    const at = (x: number, y: number) => ((y - 60) * 40 + x - 80) * 4;
    expect([...output.subarray(at(100, 80), at(100, 80) + 4)]).toEqual([255, 255, 255, 255]);
    expect(output[at(82, 62)]).toBe(Math.round(82 * 0.75 + 255 * 0.25));
  });

  it('keeps alpha and takes no part of the fill from, or into, clear pixels', () => {
    const source = photo((x) => (x < 60 ? 0 : x < 100 ? 120 : 255));
    const p = prepared(prepareSelectionFill(layer, source, selection((x, y) => Number(box(x, y, 50, 60, 130, 100))), 'texture'));
    const stateAt = (x: number, y: number) => p.state[(y - p.region.y) * p.region.w + x - p.region.x];
    expect([stateAt(55, 80), stateAt(70, 80), stateAt(120, 80)]).toEqual([FILL_IGNORED, FILL_HOLE, FILL_HOLE]);
    expect([stateAt(70, 50), stateAt(150, 80)]).toEqual([FILL_IGNORED, FILL_KNOWN]);
    const { output, rect } = applySelectionFill(p, flat(p));
    for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
      const n = (y * rect.w + x) * 4 + 3;
      if (output[n] !== source.data[((rect.y + y) * W + rect.x + x) * 4 + 3]) throw new Error(`alpha changed at ${n}`);
    }
  });

  it('fills a clear layer from the picture below it, and lays the fill on that layer alone', () => {
    const part = selection((x, y) => (box(x, y, 90, 70, 110, 90) ? 1 : box(x, y, 80, 60, 120, 100) ? 0.5 : 0));
    const below = photo();
    const p = prepared(prepareSelectionFill(layer, photo(() => 0), part, 'texture', ({ x, y, w, h }) => {
      const data = new Uint8Array(w * h * 4);
      for (let row = 0; row < h; row += 1) data.set(below.data.subarray(((y + row) * W + x) * 4, ((y + row) * W + x + w) * 4), row * w * 4);
      return { data, width: w, height: h };
    }));
    expect([...p.pixels.subarray(0, 3)]).toEqual([p.region.x, p.region.y, 100]);
    const { output } = applySelectionFill(p, flat(p));
    const at = (x: number, y: number) => [...output.subarray(((y - 60) * 40 + x - 80) * 4, ((y - 60) * 40 + x - 80) * 4 + 4)];
    expect([at(100, 80), at(82, 62)]).toEqual([[255, 255, 255, 255], [255, 255, 255, 128]]);
    // Without a picture there is still nothing to fill from.
    expect(prepareSelectionFill(layer, photo(() => 0), part, 'texture', () => null)).toHaveProperty('skip');
  });

  it.each([['turned', { rotation: 0.2 }], ['at a part of a pixel', { offset: { x: 0.5, y: 0.5 } }]])('fills a clear layer %s at the lower right of the photo', (_how, place) => {
    const clear = createRasterLayer({ name: 'Clear', width: W, height: H, ...place });
    const part = selection((x, y) => Number(box(x, y, 130, 100, 175, 140)));
    // The canvas answers nothing at all when any part of what is asked for lies outside the photo.
    const p = prepared(prepareSelectionFill(clear, photo(() => 0), part, 'texture', ({ x, y, w, h }) => {
      if (x < 0 || y < 0 || x + w > W || y + h > H) return null;
      const data = new Uint8Array(w * h * 4);
      for (let n = 0; n < w * h; n += 1) data.set([x + n % w, y + Math.floor(n / w), 100, 255], n * 4);
      return { data, width: w, height: h };
    }));
    expect([FILL_KNOWN, FILL_HOLE].every((state) => p.state.includes(state))).toBe(true);
  });

  it('copies from see-through pixels when the photo has no solid ones', () => {
    const p = prepared(prepareSelectionFill(layer, photo(() => 120), selection((x, y) => Number(box(x, y, 80, 60, 120, 100))), 'texture'));
    expect(p.state.includes(FILL_KNOWN)).toBe(true);
  });

  it('leaves locked transparent pixels clear when it fills from the picture below', () => {
    const locked = { ...layer, transparencyLocked: true };
    const part = selection((x, y) => Number(box(x, y, 80, 60, 120, 100)));
    const below = ({ w, h }: { w: number; h: number }) => ({ data: new Uint8Array(w * h * 4).fill(255), width: w, height: h });
    const refusal = { skip: { message: 'Locked', tone: 'refused' } } as const;
    // The layer holds a few pixels in the middle of the selection and nothing else.
    const p = prepared(prepareSelectionFill(locked, photo((x, y) => (box(x, y, 95, 75, 105, 85) ? 255 : 0)), part, 'texture', below, refusal));
    expect(p.seen).toBeDefined();
    const { output } = applySelectionFill(p, flat(p));
    const at = (x: number, y: number) => [...output.subarray(((y - 60) * 40 + x - 80) * 4, ((y - 60) * 40 + x - 80) * 4 + 4)];
    expect([at(100, 80), at(82, 62)[3]]).toEqual([[255, 255, 255, 255], 0]);
    expect(prepareSelectionFill(locked, photo(() => 0), part, 'texture', below, refusal)).toBe(refusal);
  });

  it('takes a selection at the corner of the photo', () => {
    const p = prepared(prepareSelectionFill(layer, photo(), selection((x, y) => Number(box(x, y, 0, 0, 40, 40))), 'texture'));
    expect([p.region.x, p.region.y, p.changed]).toEqual([0, 0, { x: 0, y: 0, w: 40, h: 40 }]);
  });

  it('reads only the selection and its surround from a 24 megapixel layer, and writes only the selection', () => {
    const big = createRasterLayer({ name: 'Large photo', width: 6000, height: 4000, offset: { x: -2000, y: -1000 } });
    const reads: Array<{ x: number; y: number; w: number; h: number }> = [];
    const read = (rect: { x: number; y: number; w: number; h: number }): ReadbackPixels => {
      reads.push(rect);
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) data.set([(rect.x + x) & 255, (rect.y + y) & 255, 100, 255], (y * rect.w + x) * 4);
      return { data, width: rect.w, height: rect.h };
    };
    // A 100 x 100 selection in document space is layer pixels 2050..2149 x 1040..1139; the canvas shows 2000..2199 x
    // 1000..1159 of the layer, and what a crop cut away beyond that is not read.
    const p = prepared(prepareSelectionFill(big, read, selection((x, y) => Number(box(x, y, 50, 40, 150, 140))), 'texture'));
    expect(p.changed).toEqual({ x: 2050, y: 1040, w: 100, h: 100 });
    expect(reads).toEqual([{ x: 2000, y: 1000, w: 200, h: 160 }]);
    expect(p.original.data.byteLength + p.pixels.byteLength).toBe(2 * 128_000);
    expect(applySelectionFill(p, flat(p)).output.byteLength).toBe(40_000);
  });

  it('takes nothing from what a crop cut away, also where the photo was straightened', () => {
    const turned = createRasterLayer({ name: 'Straightened', width: 400, height: 320, offset: { x: -100, y: -80 }, rotation: 0.1 });
    const mapPoint = prepareSourceToDocumentPoint(turned);
    const point = { x: 0, y: 0 };
    const onCanvas = (x: number, y: number): boolean => mapPoint(x + 0.5, y + 0.5, point) && box(point.x, point.y, 0, 0, W, H);
    const read = ({ w, h }: { w: number; h: number }): ReadbackPixels => ({ data: new Uint8Array(w * h * 4).fill(255), width: w, height: h });
    const p = prepared(prepareSelectionFill(turned, read, selection((x, y) => Number(box(x, y, 150, 120, 200, 160))), 'texture'));
    p.state.forEach((state, n) => {
      if (state === FILL_HOLE) return;
      const shown = onCanvas(p.region.x + n % p.region.w, p.region.y + Math.floor(n / p.region.w));
      if (state !== (shown ? FILL_KNOWN : FILL_IGNORED)) throw new Error(`pixel ${n} is ${state}`);
    });
    expect([FILL_KNOWN, FILL_IGNORED, FILL_HOLE].every((state) => p.state.includes(state))).toBe(true);
  });

  it('fills exactly as from the whole layer when only the region is read, on an offset layer with feathering and clear pixels', () => {
    const moved = createRasterLayer({ name: 'Moved', width: W, height: H, offset: { x: 7, y: -5 } });
    const source = photo((x) => (x < 70 ? 0 : x < 90 ? 120 : 255));
    const feather = selection((x, y) => (box(x, y, 80, 50, 100, 70) ? 1 : box(x, y, 60, 40, 110, 80) ? 0.4 : 0));
    const reads: number[] = [];
    const reader = (rect: { x: number; y: number; w: number; h: number }): ReadbackPixels => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) data.set(source.data.subarray(((rect.y + y) * W + rect.x) * 4, ((rect.y + y) * W + rect.x + rect.w) * 4), y * rect.w * 4);
      reads.push(data.byteLength);
      return { data, width: rect.w, height: rect.h };
    };
    const whole = prepared(prepareSelectionFill(moved, source, feather, 'texture'));
    const part = prepared(prepareSelectionFill(moved, reader, feather, 'texture'));
    expect(reads).toEqual([part.region.w * part.region.h * 4]);
    expect(part.region.w * part.region.h).toBeLessThan(W * H);
    expect([part.region, part.changed]).toEqual([whole.region, whole.changed]);
    expect([...part.pixels]).toEqual([...whole.pixels]);
    expect([...part.state]).toEqual([...whole.state]);
    expect([...part.coverage]).toEqual([...whole.coverage]);
    const filled = new Uint8ClampedArray(part.region.w * part.region.h * 4).map((_, n) => (n * 7) & 255);
    // The worker takes `pixels` away; the blend must not need them.
    structuredClone(part.pixels.buffer, { transfer: [part.pixels.buffer] });
    const { output, rect } = applySelectionFill(part, filled);
    expect(rect).toEqual(part.changed);
    let differ = 0;
    for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
      const amount = part.coverage[y * rect.w + x]!;
      const layerAt = ((rect.y + y) * W + rect.x + x) * 4;
      const fillAt = ((rect.y - part.region.y + y) * part.region.w + rect.x - part.region.x + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const before = source.data[layerAt + c]!;
        const want = c === 3 || amount === 0 ? before : Math.round(before * (1 - amount) + filled[fillAt + c]! * amount);
        if (output[(y * rect.w + x) * 4 + c] !== want) differ += 1;
      }
    }
    expect(differ).toBe(0);
  });

  it('reads the whole layer when the region cannot be read alone, and refuses a read of the wrong size', () => {
    const chosen = selection((x, y) => Number(box(x, y, 80, 60, 120, 100)));
    const full = prepared(prepareSelectionFill(layer, () => photo(), chosen, 'smooth'));
    expect([...full.pixels]).toEqual([...prepared(prepareSelectionFill(layer, photo(), chosen, 'smooth')).pixels]);
    for (const answer of [null, { data: new Uint8Array(16), width: 2, height: 2 }]) {
      expect(prepareSelectionFill(layer, () => answer, chosen, 'smooth')).toEqual({ skip: { message: PIXEL_EDIT_FAILURE_COPY.unreadable, tone: 'error' } });
    }
  });

  it.each([
    ['No selected pixels on the active layer.', photo(), selection((x, y) => (box(x, y, 5, 5, 6, 6) ? 0.001 : 0))],
    ['The selected area is transparent, so there is nothing to fill.', photo((x) => (x < 100 ? 0 : 255)), selection((x, y) => Number(box(x, y, 10, 10, 60, 60)))],
    ['This fill needs surrounding pixels to sample from.', photo(), selection(() => 1)],
  ])('explains itself: %s', (message, source, chosen) => {
    expect(prepareSelectionFill(layer, source, chosen, 'texture')).toEqual({ skip: { message, tone: 'info' } });
  });

  it('grows a tight unfeathered selection over a soiled rim on calm sky for texture and healing only', () => {
    const sw = 400, sh = 400, cx = 200, cy = 200, stainR = 70, fade = 22, selR = 58;
    const skyLayer = createRasterLayer({ name: 'Sky', width: sw, height: sh });
    const data = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      data.set([Math.round(150 * (1 - a) + 142 * a), Math.round(182 * (1 - a) + 144 * a), Math.round(218 * (1 - a) + 146 * a), 255], (y * sw + x) * 4);
    }
    const sky: ReadbackPixels = { data, width: sw, height: sh };
    const tightMask = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) if (Math.hypot(x - cx, y - cy) <= selR) tightMask[y * sw + x] = 1;
    const tight = createSelectionFromMask(sw, sh, tightMask);

    const reads: number[] = [];
    const reader = (rect: { x: number; y: number; w: number; h: number }): ReadbackPixels => {
      reads.push(rect.w * rect.h);
      const part = new Uint8Array(rect.w * rect.h * 4);
      for (let row = 0; row < rect.h; row += 1) part.set(sky.data.subarray(((rect.y + row) * sw + rect.x) * 4, ((rect.y + row) * sw + rect.x + rect.w) * 4), row * rect.w * 4);
      return { data: part, width: rect.w, height: rect.h };
    };
    const tex = prepared(prepareSelectionFill(skyLayer, reader, tight, 'texture'));
    const heal = prepared(prepareSelectionFill(skyLayer, sky, tight, 'healing'));
    const smooth = prepared(prepareSelectionFill(skyLayer, sky, tight, 'smooth'));
    const exactOnly = prepared(prepareSelectionFill(skyLayer, sky, tight, 'texture', undefined, undefined, { growSoftRim: false }));
    // Growing a soft rim reads the layer at most once (no second GPU readback).
    expect(reads).toHaveLength(1);
    expect(tex.rimGrown).toBe(true);
    expect(tex.changed.w).toBeGreaterThan(tight.bounds!.w);
    expect(heal.changed).toEqual(tex.changed);
    expect(smooth.changed).toEqual(tight.bounds);
    expect(exactOnly.changed).toEqual(tight.bounds);
    expect(exactOnly.rimGrown).toBeUndefined();
    // Donut selection leaves an enclosed unselected island untouched (coverage === 0).
    const donutMask = tightMask.slice();
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) if (Math.hypot(x - cx, y - cy) <= 14) donutMask[y * sw + x] = 0;
    const donut = prepared(prepareSelectionFill(skyLayer, sky, createSelectionFromMask(sw, sh, donutMask), 'texture'));
    expect(donut.rimGrown).toBe(true);
    expect(donut.coverage[(cy - donut.changed.y) * donut.changed.w + cx - donut.changed.x]).toBe(0);
    // A feathered selection is left as it is.
    const featheredMask = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
      featheredMask[y * sw + x] = Math.max(0, Math.min(1, (selR + 2 - Math.hypot(x - cx, y - cy)) / 6));
    }
    const feathered = createSelectionFromMask(sw, sh, featheredMask);
    expect(prepared(prepareSelectionFill(skyLayer, sky, feathered, 'texture')).changed).toEqual(feathered.bounds);
    // An explicitly feathered 1 px selection (selection.feather > 0) is also left as it is.
    const feathered1 = createSelectionFromMask(sw, sh, tightMask, 1);
    expect(prepared(prepareSelectionFill(skyLayer, sky, feathered1, 'texture')).changed).toEqual(feathered1.bounds);
    // Filling a clear layer from the picture below (`seen`) leaves the selection unchanged.
    const clear: ReadbackPixels = { data: new Uint8Array(sw * sh * 4), width: sw, height: sh };
    const seen = prepared(prepareSelectionFill(skyLayer, clear, tight, 'texture', ({ x, y, w, h }) => {
      const part = new Uint8Array(w * h * 4);
      for (let row = 0; row < h; row += 1) part.set(sky.data.subarray(((y + row) * sw + x) * 4, ((y + row) * sw + x + w) * 4), row * w * 4);
      return { data: part, width: w, height: h };
    }));
    expect(seen.changed).toEqual(tight.bounds);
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

describe('async selection fill, row slicing and fences', () => {
  it('asks the async reader and matches sync preparation and blend byte for byte, including tall row-sliced regions and markAsync(1)', async () => {
    const tallW = 32, tallH = 160;
    const tallLayer = createRasterLayer({ name: 'Tall', width: tallW, height: tallH });
    const tallSelData = new Float32Array(tallW * tallH);
    for (let y = 16; y < 144; y += 1) for (let x = 6; x < 26; x += 1) tallSelData[y * tallW + x] = y < 24 ? 0.4 : 1;
    const tallSel = createSelectionFromMask(tallW, tallH, tallSelData);
    const makeTall = (alpha: number): ReadbackPixels => {
      const data = new Uint8Array(tallW * tallH * 4);
      for (let i = 0; i < tallW * tallH; i += 1) data.set([i & 255, (i >> 2) & 255, 100, alpha], i * 4);
      return { data, width: tallW, height: tallH };
    };
    const opaqueSource = makeTall(255);
    const syncPrepared = prepared(prepareSelectionFill(tallLayer, opaqueSource, tallSel, 'texture'));
    const reads: Array<{ x: number; y: number; w: number; h: number }> = [];
    const asyncReader = vi.fn(async (rect: { x: number; y: number; w: number; h: number }): Promise<ReadbackPixels> => {
      reads.push(rect);
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) data.set(opaqueSource.data.subarray(((rect.y + y) * tallW + rect.x) * 4, ((rect.y + y) * tallW + rect.x + rect.w) * 4), y * rect.w * 4);
      return { data, width: rect.w, height: rect.h };
    });
    // Advance the clock by 20 ms per check so every 64-row boundary exercises yielding without real waiting.
    let now = 0;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => (now += 20));
    try {
      const asyncPrepared = prepared(await prepareSelectionFillAsync(tallLayer, asyncReader, tallSel, 'texture'));
      expect(asyncReader).toHaveBeenCalledOnce();
      expect(reads).toEqual([syncPrepared.region]);
      expect([asyncPrepared.region, asyncPrepared.changed]).toEqual([syncPrepared.region, syncPrepared.changed]);
      expect([...asyncPrepared.pixels]).toEqual([...syncPrepared.pixels]);
      expect([...asyncPrepared.state]).toEqual([...syncPrepared.state]);
      expect([...asyncPrepared.coverage]).toEqual([...syncPrepared.coverage]);

      const filled = flat(asyncPrepared);
      const syncOut = applySelectionFill(syncPrepared, filled);
      const asyncOut = await applySelectionFillAsync(asyncPrepared, filled);
      expect(asyncOut).toEqual(syncOut);

      // Semi-transparent tall layer exercises the markAsync(1) fallback across row slices.
      const semi = prepared(await prepareSelectionFillAsync(tallLayer, async () => makeTall(120), tallSel, 'texture'));
      expect(semi.state.includes(FILL_KNOWN)).toBe(true);

      // Mid-scan edit skips the GPU readback altogether.
      let live = true;
      const neverRead = vi.fn(async () => opaqueSource);
      const skipped = await prepareSelectionFillAsync(tallLayer, neverRead, tallSel, 'texture', undefined, undefined, undefined, () => {
        if (now > 15) live = false;
        return live;
      });
      expect(skipped).toHaveProperty('skip');
      expect(neverRead).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('ends without touching the layer when a stroke starts while the async read is in flight', async () => {
    const chosen = selection((x, y) => Number(box(x, y, 80, 60, 120, 100)));
    const source = photo();
    let resolveRead!: (value: ReadbackPixels) => void;
    const readPending = new Promise<ReadbackPixels>((resolve) => { resolveRead = resolve; });
    let live = true;
    const runWorker = vi.fn();
    const stageBackup = vi.fn(() => 'fill-backup-1');

    const run = runInteractiveSelectionFill({
      label: 'Content-aware fill',
      signal: new AbortController().signal,
      assertActive: () => undefined,
      isLive: () => live,
      prepare: () => prepareSelectionFillAsync(layer, () => readPending, chosen, 'texture', undefined, undefined, undefined, () => live),
      runWorker,
      stageBackup,
      waitGpu: vi.fn(async () => undefined),
      disposeBackup: vi.fn(),
    });
    // A paint stroke starts while the GPU readback is on its way.
    await Promise.resolve();
    live = false;
    resolveRead(source);

    expect(await run).toEqual({ ok: false, message: 'Content-aware fill was canceled.', tone: 'info' });
    expect(runWorker).not.toHaveBeenCalled();
    expect(stageBackup).not.toHaveBeenCalled();
  });

  it('disposes the backup on post-stage cancel (info) and on unexpected GPU wait errors (error)', async () => {
    const chosen = selection((x, y) => Number(box(x, y, 80, 60, 120, 100)));
    const source = photo();
    const controller = new AbortController();
    let releaseWait!: () => void;
    let waitStarted!: () => void;
    const waitPending = new Promise<void>((resolve) => { releaseWait = resolve; });
    const onWaitStarted = new Promise<void>((resolve) => { waitStarted = resolve; });
    const disposeBackup = vi.fn();

    const run = runInteractiveSelectionFill({
      label: 'Content-aware fill',
      signal: controller.signal,
      assertActive: () => undefined,
      isLive: () => true,
      prepare: () => prepareSelectionFillAsync(layer, async () => source, chosen, 'texture', undefined, undefined, controller.signal),
      runWorker: async (job) => ({ kind: 'ok', pixels: new Uint8ClampedArray(job.region.w * job.region.h * 4).fill(200) }),
      stageBackup: () => 'fill-backup-42',
      waitGpu: () => { waitStarted(); return waitPending; },
      disposeBackup,
    });

    await onWaitStarted;
    controller.abort();
    releaseWait();

    expect(await run).toEqual({ ok: false, message: 'Content-aware fill was canceled.', tone: 'info' });
    expect(disposeBackup).toHaveBeenCalledWith('fill-backup-42');

    // A non-abort GPU wait failure disposes the backup and reports an error, not a user cancel.
    const disposeOnThrow = vi.fn();
    const threw = await runInteractiveSelectionFill({
      label: 'Smooth fill',
      signal: new AbortController().signal,
      assertActive: () => undefined,
      isLive: () => true,
      prepare: () => prepareSelectionFillAsync(layer, async () => source, chosen, 'smooth'),
      runWorker: async (job) => ({ kind: 'ok', pixels: new Uint8ClampedArray(job.region.w * job.region.h * 4).fill(200) }),
      stageBackup: () => 'fill-backup-99',
      waitGpu: async () => { throw new Error('gpu wait failed'); },
      disposeBackup: disposeOnThrow,
    });
    expect(threw).toEqual({ ok: false, message: PIXEL_EDIT_FAILURE_COPY.unreadable, tone: 'error' });
    expect(disposeOnThrow).toHaveBeenCalledWith('fill-backup-99');
  });

  it('settles tile history asynchronously via beginCaptureDrawableTilePairAsync and flushes synchronously when forced', async () => {
    let flushFn: (() => void) | null = null;
    const unregistered = vi.fn();
    const tileBefore = { role: 'resource-color' as const, storage: 'rgba16f-half' as const, x: 80, y: 60, width: 40, height: 40, glY: 60, data: new Uint16Array(40 * 40 * 4).fill(1) };
    const tileAfter = { ...tileBefore, data: new Uint16Array(40 * 40 * 4).fill(2) };
    const finishSync = vi.fn(() => ({ before: [tileBefore], after: [tileAfter] }));
    const beginCapture = vi.fn(() => ({ pollReady: () => false, finishSync, cancel: vi.fn() }));
    const publish = vi.fn();

    const settled = settleSelectionFillHistory({
      layerId: layer.id,
      backupId: 'backup-1',
      rect: { x: 80, y: 60, w: 40, h: 40 },
      width: W,
      height: H,
      bridge: {
        beginCaptureDrawableTilePairAsync: beginCapture,
        captureDrawableTiles: vi.fn(() => []),
        disposeBackup: vi.fn(),
        restoreDrawableTilesChecked: vi.fn(),
      },
      isCurrent: () => true,
      registerPendingCommit: (flush) => { flushFn = flush; return unregistered; },
      fallbackSyncPlan: vi.fn(() => ({ status: 'unavailable' as const })),
      publish,
    });

    expect(beginCapture).toHaveBeenCalledOnce();
    expect(flushFn).not.toBeNull();
    expect(publish).not.toHaveBeenCalled();

    // Simulate Undo or another mutation flushing the pending commit before the poll completes.
    flushFn!();
    await settled;
    expect(finishSync).toHaveBeenCalledOnce();
    expect(unregistered).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ status: 'tiles' }));
  });
});

it('lays a wider hole back at full strength, and the soft edge of the mark beside it too', () => {
  const region = { x: 10, y: 10, w: 20, h: 6 }, changed = { x: 12, y: 12, w: 6, h: 1 }, hole = new Uint8Array(120);
  hole.fill(FILL_HOLE, 44, 52);
  const wide = widerCoverage({ region, changed, coverage: Float32Array.of(0.4, 1, 1, 1, 1, 0.4) }, hole);
  expect(wide.changed).toEqual({ x: 12, y: 12, w: 10, h: 1 });
  expect([...wide.coverage].map((v) => Number(v.toFixed(1)))).toEqual([0.4, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
});
