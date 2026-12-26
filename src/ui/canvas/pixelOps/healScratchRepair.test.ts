import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { healAlong, repairStroke } from './healScratchRepair';
import { healScratchAgain, HealScratchStroke, preloadHealScratchRepair } from './healScratchStroke';
import type { PixelRegionRect } from './regionTileHistory';

const run = vi.hoisted(() => vi.fn());
vi.mock('./selectionFillWorkerFactory', () => ({ createSelectionFillWorker: vi.fn(), runSelectionFillWorker: run }));

const SIZE = { width: 400, height: 400 };
const DAB = { x: 140, y: 140, w: 121, h: 121 };
const flat = (rect: PixelRegionRect, value: number) => new Uint8Array(rect.w * rect.h * 4).map((_, i) => i % 4 === 3 ? 255 : value);

const paint = (rect: PixelRegionRect, tone: (x: number, y: number) => number) => ({
  width: rect.w, height: rect.h,
  data: new Uint8Array(rect.w * rect.h * 4).map((_, i) => i % 4 === 3 ? 255 : tone(rect.x + (i >> 2) % rect.w, rect.y + Math.floor((i >> 2) / rect.w))),
});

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

  it('goes over a large click only when its source fitted half', () => {
    expect(click(5_000).doubtful()).toBe(true);
    expect(click(900).doubtful()).toBe(false);
    // Nothing fitted: the photo is untouched and stays so.
    expect(click(undefined).doubtful()).toBe(false);
    expect(click(5_000, 24).doubtful()).toBe(false);
  });

  it('fills the disc of such a click from the photo as it was, and nothing beside it', async () => {
    run.mockImplementation((_make: unknown, job: { pixels: Uint8ClampedArray }) => Promise.resolve({
      kind: 'ok', pixels: job.pixels.map((value, i) => i % 4 === 3 ? value : 200),
    }));
    const done = await healAlong(click(5_000), {
      rest: [{ x: 200, y: 200 }], size: SIZE, read, strengthAt: (x) => x < 200 ? 1 : 0.5, signal: new AbortController().signal,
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
      strengthAt: () => 1, signal: new AbortController().signal,
    }))!);
    expect([at(48, 200), at(352, 200), at(48, 100)]).toEqual([200, 200, 90]);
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
      strengthAt: () => 1, signal: new AbortController().signal,
    }))!);
    expect([at(100, 200), at(100, 165), at(80, 225), at(200, 200)]).toEqual([90, 90, 90, 90]);
    expect(at(240, 222)).toBe(20);
  });

  it('keeps an already-uploaded scratch draft when texture fill fails instead of replaying waiting dabs', async () => {
    run.mockResolvedValue({ kind: 'failed', reason: 'worker failed' });
    const before = (x: number, y: number) => (x > 100 && x < 330 && Math.abs(y - 200) < 3 ? 240 : 90);
    const stroke = new HealScratchStroke(20);
    for (let x = 100; x <= 300; x += 8) stroke.dab({ x, y: 200 }, 100);
    const tookOver = vi.fn();
    const shown = vi.fn();
    let uploaded: { rect: PixelRegionRect; data: Uint8Array } | null = null;
    const makeTiles = (rects: readonly { x: number; y: number; width: number; height: number }[], value: number) =>
      rects.map((r) => ({ ...r, glY: 0, role: 'resource-color' as const, storage: 'rgba16f-float32' as const, data: new Float32Array(r.width * r.height * 4).fill(value) }));
    const bridge = {
      captureDrawableTiles: (_id: string, _kind: string, _src: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => makeTiles(rects, 1),
      applyImageRegion: (_id: string, _kind: string, _src: string, _w: number, _h: number, rect: PixelRegionRect, data: Uint8Array) => { uploaded = { rect, data }; return true; },
      restoreDrawableTilesChecked: () => {},
    };
    const layer = createRasterLayer({ name: 'Photo', width: 400, height: 400 });
    const session = {
      scratch: stroke,
      dabs: { tookOver },
      tiles: { before: (rects: readonly { x: number; y: number; width: number; height: number }[]) => makeTiles(rects, 0), append: () => {} },
      bridge,
      document: { id: 'doc', revision: 1, selection: null },
      options: { brushOpacity: 100 },
      pixels: { read: (part: PixelRegionRect) => paint(part, before), write: () => {}, keepHidden: (_r: PixelRegionRect, data: Uint8Array) => data },
      endpoint: { x: 300, y: 200 },
      target: { layer, width: 400, height: 400 },
    } as unknown as HealSession;
    const compositor = {
      readLayerRegionPixelsSrgb: (_l: unknown, part: PixelRegionRect) => ({ width: part.w, height: part.h, data: uploaded?.data ?? paint(part, before).data }),
    } as unknown as Compositor;
    const result = await repairStroke(session, stroke, compositor, new AbortController().signal, [{ x: 200, y: 200 }], shown);
    expect(tookOver).toHaveBeenCalledOnce();
    expect(shown).toHaveBeenCalledOnce();
    expect(result).toBe(true);
  });
});
