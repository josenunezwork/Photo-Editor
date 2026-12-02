import { describe, expect, it } from 'vitest';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { evaluateRemovalFloorTrigger, measureRemovalFloorSignals } from './removalFloorTrigger';

function makeUniformRaster(width: number, height: number, rgb: readonly [number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    data[p] = rgb[0];
    data[p + 1] = rgb[1];
    data[p + 2] = rgb[2];
    data[p + 3] = 255;
  }
  return { width, height, data };
}

function makeMatte(width: number, height: number, box: PixelRect): ResolvedMatte {
  const alpha = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  const adjacent = computeRing(alpha, width, height, 1);
  const band = computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX)
    .map((v, i) => (adjacent[i] ? 0 : v));
  return { roi: { x: 0, y: 0, width, height }, alpha, band, reliable: true };
}

function paintRect(raster: Raster, box: PixelRect, rgb: readonly [number, number, number]): void {
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const p = (y * raster.width + x) * 4;
      raster.data[p] = rgb[0];
      raster.data[p + 1] = rgb[1];
      raster.data[p + 2] = rgb[2];
    }
  }
}

describe('evaluateRemovalFloorTrigger', () => {
  it('never triggers on a clean sham with no mark anomaly and unchanged incumbent', () => {
    const clean = makeUniformRaster(160, 160, [145, 148, 152]);
    // Add realistic panel seam across the photo, identical in before and incumbent.
    for (let y = 0; y < 160; y += 1) {
      for (let x = 78; x <= 82; x += 1) {
        const p = (y * 160 + x) * 4;
        clean.data[p] = 85;
        clean.data[p + 1] = 88;
        clean.data[p + 2] = 90;
      }
    }
    const matte = makeMatte(160, 160, { x: 56, y: 56, width: 48, height: 32 });
    const decision = evaluateRemovalFloorTrigger({
      before: clean,
      incumbent: clean,
      matte,
      core: matte.alpha,
    });
    expect(decision.signals.isLikelySham).toBe(true);
    expect(decision.trigger).toBe(false);
    expect(decision.reasons).toEqual([]);
  });

  it('does not trigger when a mark on a plain uniform surface is cleanly removed locally', () => {
    const clean = makeUniformRaster(160, 160, [160, 162, 165]);
    const marked: Raster = { width: 160, height: 160, data: clean.data.slice() };
    const box: PixelRect = { x: 60, y: 64, width: 44, height: 22 };
    paintRect(marked, box, [220, 42, 46]);
    const matte = makeMatte(160, 160, box);
    const decision = evaluateRemovalFloorTrigger({
      before: marked,
      incumbent: clean,
      matte,
      core: matte.alpha,
    });
    expect(decision.signals.isLikelySham).toBe(false);
    expect(decision.trigger).toBe(false);
  });

  it('triggers on periodic grille or vent structure occluded by a mark', () => {
    const base = makeUniformRaster(180, 180, [188, 186, 182]);
    // Repeating horizontal louver bars every 10 px across the surface.
    for (let y = 0; y < 180; y += 1) {
      const darkBar = y % 10 < 4;
      for (let x = 0; x < 180; x += 1) {
        const p = (y * 180 + x) * 4;
        const v = darkBar ? 48 : 196;
        base.data[p] = v;
        base.data[p + 1] = v;
        base.data[p + 2] = v;
      }
    }
    const marked: Raster = { width: 180, height: 180, data: base.data.slice() };
    const box: PixelRect = { x: 62, y: 66, width: 56, height: 42 };
    paintRect(marked, box, [222, 34, 42]);
    // Local inpainting smears the grille into a flat gray patch.
    const incumbent: Raster = { width: 180, height: 180, data: base.data.slice() };
    paintRect(incumbent, box, [132, 132, 132]);

    const matte = makeMatte(180, 180, box);
    const decision = evaluateRemovalFloorTrigger({
      before: marked,
      incumbent,
      matte,
      core: matte.alpha,
    });
    expect(decision.signals.surroundPeriodicity).toBeGreaterThanOrEqual(0.5);
    expect(decision.trigger).toBe(true);
    expect(decision.reasons).toContain('periodic-surround-structure');
  });

  it('triggers on a thick opaque badge occluding high-contrast door seams and dark hardware', () => {
    const base = makeUniformRaster(180, 180, [170, 174, 178]);
    // Vertical panel seam + dark recessed lock bezel crossing the mark region.
    for (let y = 0; y < 180; y += 1) {
      for (let x = 86; x <= 94; x += 1) {
        const p = (y * 180 + x) * 4;
        base.data[p] = 28;
        base.data[p + 1] = 30;
        base.data[p + 2] = 32;
      }
    }
    paintRect(base, { x: 68, y: 24, width: 44, height: 132 }, [62, 66, 70]);
    const marked: Raster = { width: 180, height: 180, data: base.data.slice() };
    const box: PixelRect = { x: 56, y: 58, width: 68, height: 54 };
    paintRect(marked, box, [224, 30, 44]);
    const incumbent: Raster = { width: 180, height: 180, data: base.data.slice() };
    paintRect(incumbent, box, [140, 144, 148]);

    const matte = makeMatte(180, 180, box);
    const decision = evaluateRemovalFloorTrigger({
      before: marked,
      incumbent,
      matte,
      core: matte.alpha,
    });
    expect(decision.signals.maxInscribedRadius).toBeGreaterThanOrEqual(24);
    expect(decision.trigger).toBe(true);
    expect(decision.reasons).toContain('thick-opaque-occlusion');
  });

  it('fails closed and never triggers when the incumbent violates outside-matte scope', () => {
    const base = makeUniformRaster(160, 160, [150, 150, 150]);
    const marked: Raster = { width: 160, height: 160, data: base.data.slice() };
    const box: PixelRect = { x: 56, y: 56, width: 48, height: 40 };
    paintRect(marked, box, [220, 30, 40]);
    const leaked: Raster = { width: 160, height: 160, data: base.data.slice() };
    // Mutate an exterior pixel outside the matte.
    leaked.data[0] = 10;
    const matte = makeMatte(160, 160, box);
    const decision = evaluateRemovalFloorTrigger({
      before: marked,
      incumbent: leaked,
      matte,
      core: matte.alpha,
    });
    expect(decision.signals.outsideMatteViolatedPixels).toBeGreaterThan(0);
    expect(decision.trigger).toBe(false);
  });

  it('handles empty mattes cleanly with zero signals', () => {
    const raster = makeUniformRaster(64, 64, [120, 120, 120]);
    const empty = new Uint8Array(64 * 64);
    const signals = measureRemovalFloorSignals({
      before: raster,
      incumbent: raster,
      matte: { roi: { x: 0, y: 0, width: 64, height: 64 }, alpha: empty, band: empty, reliable: true },
    });
    expect(signals.maskPixels).toBe(0);
    expect(signals.isLikelySham).toBe(true);
  });
});
