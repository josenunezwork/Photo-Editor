import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';
import { healAlong } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { repairStroke } from './healScratchRepair';
import { healScratchAgain, HealScratchStroke, preloadHealScratchRepair } from './healScratchStroke';
import type { PixelRegionRect } from './regionTileHistory';

const run = vi.hoisted(() => vi.fn());
vi.mock('./selectionFillWorkerFactory', () => ({ createSelectionFillWorker: vi.fn(), runSelectionFillWorker: run }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('./healScratchStroke', async (original) => ({ ...(await original<object>()), uploadHealedRect: upload }));

const SIZE = { width: 400, height: 400 };
const DAB = { x: 140, y: 140, w: 121, h: 121 };
const flat = (rect: PixelRegionRect, value: number) => new Uint8Array(rect.w * rect.h * 4).map((_, i) => i % 4 === 3 ? 255 : value);

const paint = (rect: PixelRegionRect, tone: (x: number, y: number) => number) => ({
  width: rect.w, height: rect.h,
  data: new Uint8Array(rect.w * rect.h * 4).map((_, i) => i % 4 === 3 ? 255 : tone(rect.x + (i >> 2) % rect.w, rect.y + Math.floor((i >> 2) / rect.w))),
});

/** Fills a piece the way the brush does, through the worker that `run` stands for. */
const fill = async (region: HealRect, pixels: Uint8ClampedArray, state: Uint8Array, kind: string): Promise<Uint8ClampedArray | null> => {
  const result = await (run as (make: null, job: object) => Promise<{ kind: string; pixels: Uint8ClampedArray }>)(null, { kind, region, pixels, state });
  return result.kind === 'ok' ? result.pixels : null;
};

/** The red tone a healed stroke gives a layer pixel; undefined where it gives none. */
const toneIn = ({ rect, healed }: { readonly rect: PixelRegionRect; readonly healed: Uint8Array }) => (x: number, y: number) =>
  x < rect.x || y < rect.y || x >= rect.x + rect.w || y >= rect.y + rect.h ? undefined : healed[((y - rect.y) * rect.w + x - rect.x) * 4];

/** One click with a 100 px ring at 200,200 that turned its place from 90 to 160. */
function click(score: number | undefined, radius = 50) {
  const stroke = new HealScratchStroke(radius);
  stroke.dab({ x: 200.5, y: 200.5 }, score);
  if (score !== undefined) stroke.keep(DAB, flat(DAB, 90));
  return stroke;
}

const read = (rect: PixelRegionRect) => {
  const data = flat(rect, 90);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (Math.hypot(rect.x + x - 200, rect.y + y - 200) < 48) data.fill(160, (y * rect.w + x) * 4, (y * rect.w + x) * 4 + 3);
  }
  return { width: rect.w, height: rect.h, data };
};

describe('healing a stroke again', () => {
  afterEach(() => run.mockReset());

  it('leaves a stroke to its waiting dabs until its code is there', async () => {
    const stroke = new HealScratchStroke(20);
    stroke.dab({ x: 100, y: 200 }, 100);
    const read = vi.fn(() => null);
    const session = {
      scratch: stroke, document: {}, options: { brushOpacity: 100 }, pixels: { read }, endpoint: { x: 300, y: 200 },
      target: { layer: createRasterLayer({ name: 'Photo', width: 400, height: 400 }), width: 400, height: 400 },
    } as unknown as HealSession;
    const release = () => healScratchAgain(session, {} as Compositor, new AbortController().signal, [{ x: 200, y: 200 }], vi.fn());
    expect(release()).toBeNull();
    expect(read).not.toHaveBeenCalled();
    await preloadHealScratchRepair();
    expect(release()).toBeNull();
    expect(read).toHaveBeenCalledOnce();
  });

  it('shows what the worker filled, though the worker takes over all it is given', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray<ArrayBuffer>; state: Uint8Array<ArrayBuffer> }) => {
      // As a real worker does: here nothing is left of either.
      const pixels = structuredClone(job.pixels, { transfer: [job.pixels.buffer] });
      structuredClone(job.state, { transfer: [job.state.buffer] });
      return Promise.resolve({ kind: 'ok', pixels: pixels.map((value, i) => i % 4 === 3 ? value : 200) });
    });
    const stroke = click(5_000);
    const session = {
      scratch: stroke, document: { selection: null }, options: { brushOpacity: 100 }, pixels: { read }, endpoint: { x: 200.5, y: 200.5 },
      target: { layer: createRasterLayer({ name: 'Photo', width: 400, height: 400 }), width: 400, height: 400 },
    } as unknown as HealSession;
    await repairStroke(session, stroke, {} as Compositor, new AbortController().signal, [], vi.fn());
    const last = upload.mock.calls.at(-1)! as [unknown, unknown, PixelRegionRect, Uint8Array, Uint8Array];
    expect(last[4].includes(200)).toBe(true);
  });

  it('goes over a large click only when its source fitted half, and over any click that found none', () => {
    expect(click(5_000).doubtful()).toBe(true);
    expect(click(900).doubtful()).toBe(false);
    expect(click(undefined, 24).doubtful()).toBe(true);
    expect(click(5_000, 24).doubtful()).toBe(false);
  });

  it('fills the disc of such a click from the photo as it was, and nothing beside it', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 200),
    }));
    const done = await healAlong(click(5_000), {
      rest: [{ x: 200, y: 200 }], size: SIZE, read, strengthAt: (x) => x < 200 ? 1 : 0.5, signal: new AbortController().signal, fill,
    });
    const job = run.mock.calls[0]![1] as { pixels: Uint8ClampedArray };
    expect(job.pixels.every((value, i) => value === (i % 4 === 3 ? 255 : 90))).toBe(true);
    const { rect, healed } = done!;
    const at = (x: number, y: number) => healed[((y - rect.y) * rect.w + x - rect.x) * 4];
    expect([at(180, 200), at(220, 200), at(260, 200), at(145, 145)]).toEqual([200, 145, 90, 90]);
  });

  it('fills all of a spot that the dab grew to hold, however far past the ring it lies', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 200),
    }));
    const grown = { x: 40, y: 40, w: 321, h: 321 };
    const stroke = new HealScratchStroke(50);
    stroke.dab({ x: 200.5, y: 200.5 }, 5_000);
    stroke.keep(grown, flat(grown, 90), { data: flat(grown, 160), spotAt: () => 1 });
    const at = toneIn((await healAlong(stroke, {
      rest: [], size: SIZE, read: (part) => paint(part, (x, y) => Math.abs(y - 200) < 10 && Math.abs(x - 200) < 155 ? 160 : 90),
      strengthAt: () => 1, signal: new AbortController().signal, fill,
    }))!);
    expect([at(48, 200), at(352, 200), at(48, 100)]).toEqual([200, 200, 90]);
  });

  it('fills all of a thing at once that was rubbed over with a ring smaller than it, however well the dabs fitted', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 200),
    }));
    const stroke = new HealScratchStroke(20);
    for (let row = 0; row < 5; row += 1) for (let k = 0; k <= 14; k += 1) stroke.dab({ x: row % 2 ? 256 - k * 8 : 144 + k * 8, y: 152 + row * 24 }, 100);
    const asked = {
      size: SIZE, read: (part: PixelRegionRect) => paint(part, (x, y) => Math.abs(x - 200) < 50 && Math.abs(y - 200) < 40 ? 20 : 90),
      strengthAt: () => 1, signal: new AbortController().signal, fill,
    };
    // Dabs that still wait come first.
    expect(healAlong(stroke, { ...asked, rest: [{ x: 256, y: 240 }, { x: 256, y: 248 }] })).toBeNull();
    const at = toneIn((await healAlong(stroke, { ...asked, rest: [{ x: 256, y: 248 }] }))!);
    expect([at(200, 200), at(160, 230), at(110, 200)]).toEqual([200, 200, 90]);
    expect(run.mock.calls.map(([, job]) => (job as { kind: string }).kind)).toEqual(['healing']);
  });

  it('heals the line although the fill takes over the buffers it is given, as a worker does', async () => {
    const stroke = new HealScratchStroke(20);
    for (let x = 60; x <= 340; x += 8) stroke.dab({ x, y: 200 }, 5_000);
    const at = toneIn((await healAlong(stroke, {
      rest: [{ x: 340, y: 200 }], size: SIZE, read: (part) => paint(part, (_, y) => Math.abs(y - 200) < 3 ? 20 : 90), strengthAt: () => 1, signal: new AbortController().signal,
      fill: (_, pixels, state) => {
        const taken = structuredClone({ pixels, state }, { transfer: [pixels.buffer, state.buffer] });
        return Promise.resolve(taken.pixels.map((value, i) => i % 4 === 3 || taken.state[i >> 2] !== 1 ? value : 90));
      },
    }))!);
    expect([at(100, 200), at(200, 200), at(300, 200)]).toEqual([90, 90, 90]);
  });

  it('leaves the blot healed that a stroke along a scratch began on, and gives back the dot that a later dab took', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 90),
    }));
    const blot = (x: number, y: number) => Math.hypot(x - 100, y - 200) < 45;
    const dot = (x: number, y: number) => Math.hypot(x - 240, y - 222) < 9;
    const before = (x: number, y: number) => blot(x, y) || dot(x, y) ? 20 : x > 100 && x < 330 && Math.abs(y - 200) < 3 ? 240 : 90;
    const stroke = new HealScratchStroke(20);
    const takeOut = (spot: typeof blot, rect: PixelRegionRect) => stroke.keep(rect, paint(rect, before).data, {
      data: flat(rect, 90), spotAt: (x, y) => spot(rect.x + x, rect.y + y) ? 1 : 0,
    });
    for (let x = 100; x <= 300; x += 8) {
      stroke.dab({ x, y: 200 }, 100);
      if (x === 100) takeOut(blot, { x: 45, y: 145, w: 111, h: 111 });
      if (x === 236) takeOut(dot, { x: 208, y: 172, w: 57, h: 57 });
    }
    const at = toneIn((await healAlong(stroke, {
      rest: [{ x: 300, y: 200 }], size: SIZE, read: (part) => paint(part, (x, y) => x < 156 || dot(x, y) ? 90 : before(x, y)),
      strengthAt: () => 1, signal: new AbortController().signal, fill,
    }))!);
    expect([at(100, 200), at(100, 165), at(80, 225), at(200, 200)]).toEqual([90, 90, 90, 90]);
    expect(at(240, 222)).toBe(20);
  });
});
