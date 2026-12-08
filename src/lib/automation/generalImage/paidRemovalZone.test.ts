import { describe, expect, it } from 'vitest';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import type { LayerProgramExecutionResult, RetainedProgramPatchLayer } from './layerProgramRunner';
import type { Source } from './layerProgramTypes';
import { buildRemovalZone, paidMarkSourceScope, paidRemovalZone, registerPaidRemovalZone, type PaidRemovalZone } from './paidMarkFootprint';

// Synthetic scene on a 64x64 working frame, kept at 2x (128x128) natively.
const W = 64, H = 64, SCALE = 2;
const BG = [200, 200, 200] as const;
const MARK = [220, 30, 30] as const;
const HALO = [245, 245, 245] as const;
const SHADOW = [120, 120, 120] as const;
const PRODUCT = [40, 60, 160] as const;
const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const isCore = (x: number, y: number) => inRect(x, y, 16, 28, 24, 36);
// A three-pixel ring the segmenter's tight matte did not include.
const isHalo = (x: number, y: number) => !isCore(x, y) && inRect(x, y, 13, 25, 27, 39);
const isShadow = (x: number, y: number) => !isHalo(x, y) && !isCore(x, y) && inRect(x, y, 22, 39, 30, 46);
const isProduct = (x: number, y: number) => inRect(x, y, 36, 16, 56, 48);

function workingMask(test: (x: number, y: number) => boolean): Uint8Array {
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) mask[y * W + x] = 255;
  return mask;
}

function colourAt(x: number, y: number): readonly number[] {
  if (isProduct(x, y)) return PRODUCT;
  if (isCore(x, y)) return MARK;
  if (isHalo(x, y)) return HALO;
  if (isShadow(x, y)) return SHADOW;
  return BG;
}

function nativeSource() {
  const width = W * SCALE, height = H * SCALE, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...colourAt(x >> 1, y >> 1), 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function zone(): PaidRemovalZone {
  const built = buildRemovalZone({
    width: W, height: H, core: workingMask(isCore), castShadow: workingMask(isShadow),
    solidProduct: workingMask(isProduct), nativeScale: SCALE,
  });
  if (!built) throw new Error('zone expected');
  return built;
}

/** A provider return for the whole crop that also (adversarially) redraws the product. */
function paidExecution(z: PaidRemovalZone, alpha: Uint8Array): LayerProgramExecutionResult {
  const { roi } = z;
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      data.set(isProduct(roi.x + x, roi.y + y) ? [0, 255, 0, 255] : [...BG, 255], (y * roi.width + x) * 4);
    }
  }
  const patch: RetainedProgramPatchLayer = {
    section: 'pre', layerId: 'paid', roi, sourceSize: { width: W, height: H },
    patch: { width: roi.width, height: roi.height, data }, workingSource: null,
    alpha, band: new Uint8Array(alpha.length), detail: 'none', preserveAlpha: true,
  };
  const raster = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  return {
    raster, outputDigest: '0'.repeat(64), steerEpoch: 0, target: 'preview', preReframeRaster: raster, postReframeRaster: null,
    retainedPatches: [patch], retainedAdjustments: [], reframeFrame: null, reframeFromCache: false,
    cacheHits: 0, cacheMisses: 0, traces: [], aborted: false,
  };
}

function keep(z: PaidRemovalZone, alpha: Uint8Array, zones?: ReadonlyMap<string, PaidRemovalZone>) {
  const source = nativeSource();
  const operation = buildLayerProgramOperationRaster(paidExecution(z, alpha), 0, { width: source.width, height: source.height }, zones);
  return { source, after: renderLayerProgramPublication(source, operation.programSteps!).after };
}

function audit(source: { data: Uint8Array; width: number }, after: { data: Uint8Array }, z: PaidRemovalZone) {
  let ringLeft = 0, shadowLeft = 0, coreMaxDeltaFromPaid = 0, protectChanged = 0, outsideChanged = 0;
  for (let i = 0; i < source.data.length / 4; i++) {
    const nx = i % source.width, ny = (i - nx) / source.width, x = nx >> 1, y = ny >> 1;
    const o = i * 4;
    const same = [0, 1, 2, 3].every(c => source.data[o + c] === after.data[o + c]);
    const local = inRect(x, y, z.roi.x, z.roi.y, z.roi.x + z.roi.width, z.roi.y + z.roi.height)
      ? (y - z.roi.y) * z.roi.width + x - z.roi.x : -1;
    const inZone = local >= 0 && z.zone[local]! > 0;
    if (isHalo(x, y) && after.data[o] === HALO[0]) ringLeft++;
    if (isShadow(x, y) && after.data[o] === SHADOW[0]) shadowLeft++;
    if (isCore(x, y)) {
      for (let c = 0; c < 3; c++) coreMaxDeltaFromPaid = Math.max(coreMaxDeltaFromPaid, Math.abs(after.data[o + c]! - BG[c]!));
    }
    if (local >= 0 && z.protect[local]! > 0 && !same) protectChanged++;
    if (!inZone && !same) outsideChanged++;
  }
  return { ringLeft, shadowLeft, coreMaxDeltaFromPaid, protectChanged, outsideChanged };
}

describe('paid removal zone', () => {
  it('covers the halo ring and the cast shadow, never the eroded product, and the crop holds the whole zone', () => {
    const z = zone();
    const at = (x: number, y: number) => z.zone[(y - z.roi.y) * z.roi.width + x - z.roi.x]!;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (isHalo(x, y) || isShadow(x, y) || isCore(x, y)) expect(at(x, y)).toBe(255);
        // 2 native px = 1 working px of product rim stays writable; the rest is protected.
        if (inRect(x, y, 37, 17, 55, 47)) expect(at(x, y)).toBe(0);
      }
    }
    // The halo dilation reaches the product rim but not its interior.
    expect(at(36, 30)).toBe(255);
    for (let i = 0; i < z.zone.length; i++) expect(z.zone[i]! && z.protect[i]!).toBe(0);
    const { roi, bounds } = z;
    expect(bounds.x).toBeGreaterThanOrEqual(roi.x);
    expect(bounds.y).toBeGreaterThanOrEqual(roi.y);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(roi.x + roi.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(roi.y + roi.height);
    // Anchor margin on every side that the frame allows.
    expect(bounds.x - roi.x).toBe(Math.min(bounds.x, 24));
    expect(roi.x + roi.width - bounds.x - bounds.width).toBe(Math.min(W - bounds.x - bounds.width, 24));
  });

  it('registers the zone as the paid write footprint', () => {
    const z = zone();
    const source: Source = { generative: { prompt: 'Remove the sticker.', refs: [] } } as Source;
    registerPaidRemovalZone(source, z);
    expect(paidMarkSourceScope(source)).toEqual({ roi: z.roi, alpha: z.zone });
    expect(paidRemovalZone(source)).toBe(z);
  });

  it('red: a tight-matte paste leaves the halo ring and the shadow', () => {
    const z = zone();
    const { source, after } = keep(z, z.core);
    const result = audit(source, after, z);
    expect(result.ringLeft).toBeGreaterThan(0);
    expect(result.shadowLeft).toBeGreaterThan(0);
  });

  it('native Keep replaces ring and shadow, writes the core exactly, and never touches protect or the exterior', () => {
    const z = zone();
    // An over-wide alpha (the whole crop) stands for a carrier blend that leaked: Keep alone must hold the line.
    const wide = new Uint8Array(z.roi.width * z.roi.height).fill(255);
    const { source, after } = keep(z, wide, new Map([['paid', z]]));
    expect(audit(source, after, z)).toEqual({
      ringLeft: 0, shadowLeft: 0, coreMaxDeltaFromPaid: 0, protectChanged: 0, outsideChanged: 0,
    });
  });

  it('without the zone the same over-wide paste redraws the product and the exterior', () => {
    const z = zone();
    const wide = new Uint8Array(z.roi.width * z.roi.height).fill(255);
    const { source, after } = keep(z, wide);
    const result = audit(source, after, z);
    expect(result.protectChanged).toBeGreaterThan(0);
    expect(result.outsideChanged).toBeGreaterThan(0);
  });
});

describe('relight band near an interior crop side', () => {
  // Live check 10 (cable photo): the band was cut along the crop line less a margin, so the zone ended in a long straight
  // side; the plug's shadow ran across it and the removal left a rectangular step there.
  it('follows the zone shape inward instead of ending in a straight cut along the crop side', () => {
    const w = 400, h = 400;
    const core = new Uint8Array(w * h);
    for (let y = 150; y < 250; y++) for (let x = 150; x < 250; x++) if (Math.hypot(x - 200, y - 200) <= 40) core[y * w + x] = 255;
    const built = buildRemovalZone({ width: w, height: h, core, haloPx: 4, anchorPx: 24, relightPer1024Px: 400 });
    expect(built?.relightPx).toBeGreaterThan(24);
    const z = built!, rw = z.roi.width;
    // Longest run of zone pixels on any row or column, among the rows/columns within 2 px of the zone's outer extent.
    let maxY = -1, maxX = -1;
    for (let i = 0; i < z.zone.length; i++) if (z.zone[i]) { maxY = Math.max(maxY, Math.floor(i / rw)); maxX = Math.max(maxX, i % rw); }
    const run = (cells: number[]) => { let best = 0, cur = 0; for (const c of cells) { cur = c ? cur + 1 : 0; best = Math.max(best, cur); } return best; };
    const row = run(Array.from({ length: rw }, (_, x) => z.zone[(maxY - 1) * rw + x]!));
    const col = run(Array.from({ length: z.roi.height }, (_, y) => z.zone[y * rw + maxX - 1]!));
    // A round zone's extreme rows are short arcs; the straight cut made them the band's full width (> 100 px).
    expect(row).toBeLessThan(40);
    expect(col).toBeLessThan(40);
  });
});
