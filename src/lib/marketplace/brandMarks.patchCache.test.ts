import { describe, expect, it, vi } from 'vitest';

import { analyzePhotoForBrandMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import {
  brandMarkAssemblyTestHooks,
  findBrandMark,
  learnBrandMarks,
  verifyBrandMarkTemplateOnSource,
  type BrandMarkRaster,
  type BrandMarkSet,
} from './brandMarks';

vi.setConfig({ testTimeout: 120_000 });

type Rgb = readonly [number, number, number];
const hooks = brandMarkAssemblyTestHooks;
const probe = hooks.resampleProbe;

function canvas(width: number, height: number): BrandMarkRaster {
  return { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
}

function paintRect(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number, rgb: Rgb) {
  for (let y = Math.max(0, y0); y < Math.min(image.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(image.width, x0 + w); x++) {
      const p = (y * image.width + x) * 4;
      image.rgba[p] = rgb[0]; image.rgba[p + 1] = rgb[1]; image.rgba[p + 2] = rgb[2]; image.rgba[p + 3] = 255;
    }
  }
}

/** A dark two-row wordmark with a red rule, the shape of a catalogue corner logo. */
function paintWordmark(image: BrandMarkRaster, x0: number, y0: number, w: number, h: number) {
  const topH = Math.max(4, Math.round(h * 0.56));
  for (let k = 0; k < 8; k++) {
    const gx = x0 + Math.round((k * w) / 8.2), gw = Math.max(2, Math.round(w * 0.085));
    paintRect(image, gx, y0, gw, topH, [25, 32, 48]);
  }
  paintRect(image, x0, y0 + Math.round(h * 0.66), w, Math.max(1, Math.round(h * 0.06)), [175, 45, 45]);
  const subY = y0 + Math.round(h * 0.78), subH = Math.max(2, h - (subY - y0));
  for (let k = 0; k < 10; k++) paintRect(image, x0 + Math.round((k * w) / 10.2), subY, Math.max(1, Math.round(w * 0.065)), subH, [45, 52, 68]);
}

const PRODUCTS: readonly { rect: readonly [number, number, number, number]; rgb: Rgb }[] = [
  { rect: [160, 80, 300, 440], rgb: [145, 148, 154] },
  { rect: [190, 100, 240, 400], rgb: [42, 98, 158] },
  { rect: [140, 120, 340, 380], rgb: [120, 84, 60] },
  { rect: [200, 70, 220, 470], rgb: [60, 62, 66] },
];

/** A 640 px studio scene scaled by `scale`, with the wordmark in the bottom-right corner unless `mark` is false. */
function scene(index: number, scale = 1, mark = true): BrandMarkRaster {
  const size = Math.round(640 * scale);
  const image = canvas(size, size);
  const [x, y, w, h] = PRODUCTS[index % PRODUCTS.length]!.rect;
  paintRect(image, Math.round(x * scale), Math.round(y * scale), Math.round(w * scale), Math.round(h * scale), PRODUCTS[index % PRODUCTS.length]!.rgb);
  if (mark) paintWordmark(image, Math.round(472 * scale), Math.round(588 * scale), Math.round(156 * scale), Math.round(40 * scale));
  return image;
}

function relight(image: BrandMarkRaster, backdrop: Rgb, falloff: number): BrandMarkRaster {
  const out = new Uint8Array(image.rgba.length);
  const gain = backdrop.map(v => srgbToLinearChannel(v / 255));
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const r2 = ((x - image.width / 2) / image.width) ** 2 + ((y - image.height * 0.45) / image.height) ** 2;
    const light = 1 - falloff * r2 * 2;
    const p = (y * image.width + x) * 4;
    for (let c = 0; c < 3; c++) out[p + c] = Math.round(255 * linearToSrgbChannel(srgbToLinearChannel(image.rgba[p + c]! / 255) * gain[c]! * light));
    out[p + 3] = 255;
  }
  return { width: image.width, height: image.height, rgba: out };
}

function centreText(index: number): BrandMarkRaster {
  const image = scene(index, 1, false);
  paintWordmark(image, 250, 300, 140, 36);
  return image;
}

/** Runs `run` on main's direct resample path (no scope) or on the scoped path, returning its result and work. */
function measure<T>(direct: boolean, run: () => T): { result: T; work: number; memoHits: number; tableCells: number; frameHits: number } {
  const before = { work: probe.work, memoHits: probe.memoHits, tableCells: probe.tableCells, frameHits: probe.frameHits };
  probe.disabled = direct;
  try {
    const result = run();
    return {
      result,
      work: probe.work - before.work,
      memoHits: probe.memoHits - before.memoHits,
      tableCells: probe.tableCells - before.tableCells,
      frameHits: probe.frameHits - before.frameHits,
    };
  } finally {
    probe.disabled = false;
  }
}

function learned(): BrandMarkSet {
  const set = learnBrandMarks([0, 1, 2, 3].map(i => scene(i)));
  expect(set.templates.map(t => t.corner)).toContain('bottom-right');
  return set;
}

describe('scoped resample memo and summed-area patches', () => {
  it('cuts resample work per findBrandMark call at least 3x on a corner logo, with the same finding', () => {
    // Like the shop batches: one set learned from 320 px and 1000 px photos (two templates), searched on a 1000 px photo.
    const set = learnBrandMarks([0, 1, 2, 3].flatMap(i => [scene(i, 0.5), scene(i, 1.5625)]));
    expect(set.templates.length).toBeGreaterThanOrEqual(2);
    const photo = scene(1, 1.5625);
    const main = measure(true, () => findBrandMark(photo, set));
    const fast = measure(false, () => findBrandMark(photo, set));
    expect(main.result).not.toBeNull();
    expect(fast.result).toEqual(main.result);
    // Rule 12: the scoped path served patches from the memo and the summed-area table; main's path never does.
    expect(fast.memoHits).toBeGreaterThan(0);
    expect(fast.tableCells).toBeGreaterThan(0);
    expect(main.memoHits + main.tableCells + main.frameHits).toBe(0);
    expect(main.work / fast.work).toBeGreaterThanOrEqual(3);
  });

  it('matches main exactly on every scene kind for findBrandMark, verify and analyze', () => {
    const set = learned();
    const template = set.templates.find(t => t.corner === 'bottom-right')!;
    const scenes: Record<string, BrandMarkRaster> = {
      'corner logo': scene(2),
      'centre text overlay': centreText(0),
      'no mark': scene(3, 1, false),
      'tinted backdrop': relight(scene(0), [232, 218, 192], 0.15),
      'mark at 0.5x': scene(1, 0.5),
      'mark at 1.5x': scene(2, 1.5),
    };
    let reached = 0;
    for (const [name, photo] of Object.entries(scenes)) {
      const find = [measure(true, () => findBrandMark(photo, set)), measure(false, () => findBrandMark(photo, set))] as const;
      expect(find[1].result, name).toEqual(find[0].result);
      const analyze = [measure(true, () => analyzePhotoForBrandMarks(photo, set)), measure(false, () => analyzePhotoForBrandMarks(photo, set))] as const;
      expect(analyze[1].result, name).toEqual(analyze[0].result);
      const box = find[0].result?.box ?? {
        x: photo.width - Math.round(photo.width * 0.27), y: photo.height - Math.round(photo.height * 0.085),
        width: Math.round(photo.width * 0.245), height: Math.round(photo.height * 0.0625),
      };
      const input = { corner: 'bottom-right' as const, templateBox: box, templatePatchRgba: template.patchRgba, templatePatchInk: template.patchInk };
      const verify = [measure(true, () => verifyBrandMarkTemplateOnSource(photo, input)), measure(false, () => verifyBrandMarkTemplateOnSource(photo, input))] as const;
      expect(verify[1].result, name).toEqual(verify[0].result);
      reached += find[1].memoHits + find[1].tableCells + verify[1].memoHits + verify[1].tableCells;
    }
    expect(reached).toBeGreaterThan(0);
    // The marked scenes really are found, so their verify path (verifyAtBox) ran on both sides.
    expect(findBrandMark(scenes['corner logo']!, set)).not.toBeNull();
    expect(findBrandMark(scenes['mark at 1.5x']!, set)).not.toBeNull();
  });

  it('never carries a patch over to another raster or to the same buffer after its pixels change', () => {
    const set = learned();
    const a = scene(0);
    const first = measure(false, () => findBrandMark(a, set));
    // A copy with identical pixels in another buffer starts its own scope: same hits as a first call, no more.
    const copy = { width: a.width, height: a.height, rgba: a.rgba.slice() };
    const second = measure(false, () => findBrandMark(copy, set));
    expect(second.memoHits).toBe(first.memoHits);
    expect(second.result).toEqual(first.result);
    // The same buffer with its logo erased in place reads the new pixels, exactly as main does.
    paintRect(a, 440, 560, 200, 80, [255, 255, 255]);
    const after = measure(false, () => findBrandMark(a, set));
    const mainAfter = measure(true, () => findBrandMark(a, set));
    expect(after.result).toEqual(mainAfter.result);
    expect(first.result).not.toBeNull();
    expect(after.result).toBeNull();
  });

  it('summed-area patches are bit-identical to the direct resample, narrow and wide tables alike', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    const image = canvas(257, 131);
    for (let i = 0; i < image.rgba.length; i++) image.rgba[i] = Math.floor(rand() * 256);
    for (const wide of [false, true]) {
      const table = hooks.buildSummedAreaTable(image, wide);
      expect(table instanceof Float64Array).toBe(wide);
      const boxes = [
        { x: 0, y: 0, width: 257, height: 131 },
        { x: 3, y: 5, width: 200, height: 70 },
        { x: 250, y: 120, width: 7, height: 11 },
        { x: 10.5, y: 2.25, width: 33.3, height: 17.7 },
        { x: -3, y: -2, width: 40, height: 20 },
        { x: 240, y: 125, width: 40, height: 20 },
        { x: 300, y: 10, width: 20, height: 10 },
      ];
      for (const box of boxes) {
        for (const [dw, dh] of [[96, 32], [8, 4], [17, 9], [box.width >= 1 ? Math.round(box.width) : 1, 3]] as const) {
          expect(hooks.resampleFromTable(image, table, box, dw, dh), `${JSON.stringify(box)} ${dw}x${dh} wide=${wide}`)
            .toEqual(hooks.resampleImageBoxRgba(image, box, dw, dh));
        }
      }
    }
  });
});
