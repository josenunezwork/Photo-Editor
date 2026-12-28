import { describe, expect, it } from 'vitest';

import { planShopReady } from '@/lib/layer/shopReadyPlan';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

import { restoreCanvasMask } from './canvasMasks';
import { cutoutOnGround, cutoutOnGroundAsync, GROUND_GRID } from './cutoutOnGround';
import { lightFrom } from './measureShopReady';
import { installShopReady } from './shopReadyRun';

const SIDE = GROUND_GRID, GROUND = [176, 192, 200] as const, CUP = [186, 176, 158] as const;
const cup = (x: number, y: number) => x >= 120 && x < 220 && y >= 100 && y < 240;
/** Thrown to the right, soft at its end, and warmer as it gets darker, as in a photo. */
const shade = (x: number, y: number) => (y >= 205 && y < 240 && x >= 220 && x < 300 ? 0.45 + 0.55 * Math.max(0, (x - 240) / 60) : 1);

function photo() {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const at = (y * SIDE + x) * 4, k = shade(x, y), grain = ((x * 7 + y * 13) % 5) - 2;
    for (let c = 0; c < 3; c += 1) data[at + c] = (cup(x, y) ? CUP[c]! - (x - 120) * 0.3 : GROUND[c]! * k * (1 + (1 - c) * 0.06 * (1 - k))) + grain;
    data[at + 3] = 255;
  }
  return { width: SIDE, height: SIDE, data };
}
const mask = (on: (x: number, y: number) => boolean) => Uint8Array.from({ length: SIDE * SIDE }, (_, at) => (on(at % SIDE, Math.floor(at / SIDE)) ? 255 : 0));
const share = (seed: Uint8Array, on: (x: number, y: number) => boolean) => {
  let all = 0, kept = 0;
  seed.forEach((value, at) => { if (on(at % SIDE, Math.floor(at / SIDE))) { all += 1; if (value) kept += 1; } });
  return kept / all;
};

describe('a second look at a cut-out on a coloured ground', () => {
  it('leaves the thrown shadow and gives back the bitten side', () => {
    const bitten = (x: number, y: number) => cup(x, y) && !(x < 128 && y > 140 && y < 170);
    const told = cutoutOnGround(photo(), [mask((x, y) => bitten(x, y) || shade(x, y) < 0.9)]);
    expect(told).not.toBeNull();
    expect(share(told!.seed, cup)).toBeGreaterThan(0.98);
    expect(share(told!.seed, (x, y) => x > 226 && shade(x, y) < 1)).toBeLessThan(0.1);
  });

  it('matches cutoutOnGround asynchronously and stops cleanly on abort', async () => {
    const bitten = (x: number, y: number) => cup(x, y) && !(x < 128 && y > 140 && y < 170);
    const sample = photo();
    const initial = [mask((x, y) => bitten(x, y) || shade(x, y) < 0.9)];
    const sync = cutoutOnGround(sample, initial);
    const asyncResult = await cutoutOnGroundAsync(sample, initial);
    expect(asyncResult).toEqual(sync);
    const stopped = new AbortController();
    stopped.abort();
    expect(await cutoutOnGroundAsync(sample, initial, stopped.signal)).toBeNull();
  });

  it('never takes the colour of the ground for the colour of the light', () => {
    expect(lightFrom({ shade: [173, 190, 198], plain: true }, null)).toBeNull();
  });
});

it('cuts the mask of a hidden layer with the photo and can give it back: a project whose mask has another size does not open', () => {
  const size = { width: 6, height: 2 }, shown = createRasterLayer({ name: 'Photo', ...size });
  const hidden = { ...createGroupLayer({ name: 'Hidden', ...size, hasMask: true, visible: false }), maskProperties: { offset: { x: 1, y: 0 } } };
  const whole = { ...size, row: [0, 255, 0, 0, 0, 0] }, stored = new Map([[hidden.id, whole]]);
  const bridge = {
    createMask: ({ id, sourceSize }: Layer) => { stored.set(id, { width: sourceSize.w, height: sourceSize.h, row: [] }); },
    readMaskPixels: ({ id }: Layer) => {
      const { height, row, width } = stored.get(id)!;
      return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, at) => row[(at >> 2) % width]!) };
    },
    uploadMaskTopDown: (id: string, width: number, height: number, data: Float32Array) => {
      expect([width, height]).toEqual([stored.get(id)!.width, stored.get(id)!.height]);
      stored.set(id, { width, height, row: Array.from(data.subarray(0, width), (value) => value * 255) });
    },
  } as unknown as Parameters<typeof installShopReady>[3];
  const plan = planShopReady(createDocument({ name: 'Photo', ...size, layers: [shown, hidden] }), { layerId: shown.id, turn: 0, light: null, cutout: null },
    { straighten: false, background: false, shadow: false, light: false, square: true }, { maxTextureSize: 64, reach: () => 0 })!;
  const masks = installShopReady(plan, null, shown, bridge);
  // The square is the photo's columns 2 and 3; the mask lies one pixel to the right of its own.
  expect(stored.get(hidden.id)).toEqual({ width: 2, height: 2, row: [255, 0] });
  for (const mask of masks) restoreCanvasMask(mask, bridge);
  expect(stored.get(hidden.id)).toEqual(whole);
});

it('adds a horizontal soft shadow under an angled shoe (even when straightened), and skips bottom-clipped or top-hanging products', () => {
  const width = 200, height = 200;
  const makeAngledShoe = (yShift: number) => {
    const data = new Uint8Array(width * height * 4);
    const mask = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 30; x < 170; x += 1) {
        const t = (x - 30) / 140;
        const sole = Math.round(140 - t * 55 + yShift);
        const top = sole - 34;
        if (y >= top && y <= sole && y >= 0 && y < height) {
          const at = y * width + x;
          data[at * 4] = 220; data[at * 4 + 1] = 80; data[at * 4 + 2] = 70; data[at * 4 + 3] = 255;
          mask[at] = 1;
        }
      }
    }
    return { data, mask };
  };
  const planFor = (data: Uint8Array, mask: Float32Array, options: { square: boolean; turn?: number; straighten?: boolean }) => {
    const layer = createRasterLayer({ name: 'Shoe', width, height });
    const doc = createDocument({ name: 'Shoe', width, height, layers: [layer] });
    return planShopReady(doc, {
      layerId: layer.id, turn: options.turn ?? 0, light: null,
      cutout: {
        coverage: { id: 'shoe', width, height, data: mask, bounds: { x: 30, y: 50, w: 140, h: 100 }, feather: 0 },
        outline: [{ x: 30, y: 50 }, { x: 170, y: 50 }, { x: 30, y: 150 }, { x: 170, y: 150 }],
        sample: { width, height, data },
      },
    }, { straighten: options.straighten ?? false, background: true, shadow: true, light: false, square: options.square }, { maxTextureSize: 2048, reach: () => 0 });
  };
  const normal = makeAngledShoe(0);
  expect(planFor(normal.data, normal.mask, { square: true })?.shadow).not.toBeNull();
  // Bottom-clipped angled shoe must skip shadow even with default square: true (which pads white below).
  const clipped = makeAngledShoe(58);
  expect(planFor(clipped.data, clipped.mask, { square: true })?.shadow).toBeNull();
  expect(planFor(clipped.data, clipped.mask, { square: false })?.shadow).toBeNull();
  // Hanging pendant from top edge (y = 0) with tapered tip must not receive a floating floor shadow.
  const pendantData = new Uint8Array(width * height * 4);
  const pendantMask = new Float32Array(width * height);
  for (let y = 0; y < 120; y += 1) {
    const half = Math.max(1, Math.round(35 * (1 - y / 120)));
    for (let x = 100 - half; x <= 100 + half; x += 1) {
      const at = y * width + x;
      pendantData[at * 4] = 200; pendantData[at * 4 + 1] = 180; pendantData[at * 4 + 2] = 140; pendantData[at * 4 + 3] = 255;
      pendantMask[at] = 1;
    }
  }
  expect(planFor(pendantData, pendantMask, { square: true })?.shadow).toBeNull();
  // A bottle that stands on its base keeps its shadow, though its top is cut off by the frame.
  const bottle = { data: new Uint8Array(width * height * 4), mask: new Float32Array(width * height) };
  for (let y = 0; y < 170; y += 1) for (let x = 80; x < 120; x += 1) { const at = y * width + x; bottle.data.set([90, 120, 90, 255], at * 4); bottle.mask[at] = 1; }
  expect(planFor(bottle.data, bottle.mask, { square: true })?.shadow).not.toBeNull();
  // Under Straighten rotation, the shadow stays horizontal in document space (top anchors share one y).
  const turned = planFor(normal.data, normal.mask, { square: true, turn: 0.25, straighten: true });
  const anchors = turned?.shadow?.vector?.shapes[0]?.path.subpaths[0]?.anchors ?? [];
  expect(anchors.length).toBeGreaterThanOrEqual(16);
  const halfCount = anchors.length / 2;
  const topYs = anchors.slice(0, halfCount).map(a => a.y);
  expect(Math.max(...topYs) - Math.min(...topYs)).toBeLessThan(0.01);
});
