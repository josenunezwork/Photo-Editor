import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { analyzeOldPhoto, buildDustRepairLayer } from './analyzeOldPhoto';
import {
  buildRestoreKeepPlan,
  cropSparseLayer,
  renderRestorePreview,
  RESTORE_LAYER_NAMES,
} from './applyOldPhotoRestore';
import {
  angledPrintOutputQuad,
  detectAngledPrint,
  pixelToPrintHomography,
  printToPixelHomography,
} from './detectAngledPrint';
import { initialRestoreSettings, type RestoreImage } from './restoreTypes';

function makeCleanColorPhoto(width: number, height: number): RestoreImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const u = x / (width - 1);
      const v = y / (height - 1);
      const sharpEdge = ((x >> 4) + (y >> 4)) % 2 === 0 ? 22 : -22;
      const base = Math.round(v * 235 + 10);
      data[at] = Math.max(0, Math.min(255, base + Math.round((u - 0.5) * 60) + sharpEdge));
      data[at + 1] = Math.max(0, Math.min(255, base + sharpEdge));
      data[at + 2] = Math.max(0, Math.min(255, base - Math.round((u - 0.5) * 60) + sharpEdge));
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeHighKeyStudioPhoto(width: number, height: number): RestoreImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const u = x / (width - 1);
      const v = y / (height - 1);
      // Bright neutral studio backdrop (220..248) with a soft pastel object (115..195) and crisp edge
      const inObj = Math.hypot((u - 0.5) * 2.2, (v - 0.52) * 1.8) < 0.55;
      const base = inObj ? Math.round(122 + u * 72) : Math.round(226 + v * 20);
      data[at] = Math.min(255, base + (inObj ? 10 : 2));
      data[at + 1] = Math.min(255, base);
      data[at + 2] = Math.min(255, base - (inObj ? 12 : 4));
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeYellowedBwPrint(width: number, height: number): RestoreImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const u = x / (width - 1);
      const v = y / (height - 1);
      const sharp = ((x >> 3) + (y >> 3)) % 2 === 0 ? 24 : -24;
      const trueGray = Math.max(0, Math.min(255, Math.round(u * 140 + v * 115 + sharp)));
      const faded = 48 + trueGray * 0.62;
      data[at] = Math.min(255, Math.round(faded * 1.06));
      data[at + 1] = Math.min(255, Math.round(faded * 0.99));
      data[at + 2] = Math.min(255, Math.round(faded * 0.78));
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeAngledPrintPhoto(width: number, height: number, narrowPortrait = false): RestoreImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 44; data[i + 1] = 42; data[i + 2] = 40; data[i + 3] = 255;
  }
  const tl = narrowPortrait ? { x: width * 0.30, y: height * 0.12 } : { x: width * 0.16, y: height * 0.14 };
  const tr = narrowPortrait ? { x: width * 0.68, y: height * 0.09 } : { x: width * 0.86, y: height * 0.10 };
  const br = narrowPortrait ? { x: width * 0.72, y: height * 0.88 } : { x: width * 0.92, y: height * 0.86 };
  const bl = narrowPortrait ? { x: width * 0.26, y: height * 0.85 } : { x: width * 0.10, y: height * 0.84 };
  const cross = (a: { x: number; y: number }, b: { x: number; y: number }, px: number, py: number) =>
    (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (cross(tl, tr, x, y) >= 0 && cross(tr, br, x, y) >= 0 && cross(br, bl, x, y) >= 0 && cross(bl, tl, x, y) >= 0) {
        const at = (y * width + x) * 4;
        const tone = 160 + ((x + y) % 40);
        data[at] = tone; data[at + 1] = tone - 8; data[at + 2] = tone - 18; data[at + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

describe('Restore Old Photo', () => {
  it('leaves clean full-range and high-key studio photos with zero faults', () => {
    expect(analyzeOldPhoto(makeCleanColorPhoto(240, 180)).faults).toEqual([]);
    expect(analyzeOldPhoto(makeHighKeyStudioPhoto(240, 180)).faults).toEqual([]);
  });

  it('keeps a yellowed black-and-white print strictly monochrome unless toning is enabled', () => {
    const aged = makeYellowedBwPrint(240, 180);
    const analysis = analyzeOldPhoto(aged);
    expect(analysis.isMonochrome).toBe(true);
    expect(analysis.faults.some((f) => f.id === 'yellowing')).toBe(true);
    expect(analysis.faults.some((f) => f.id === 'contrast')).toBe(true);
    expect(analysis.faults.some((f) => f.id === 'faded')).toBe(false);

    const settings = initialRestoreSettings(analysis);
    expect(settings.toningEnabled).toBe(false);
    const cache = {
      width: aged.width,
      height: aged.height,
      printWidth: aged.width,
      printHeight: aged.height,
      baseRaw: new Uint8Array(aged.data),
      baseRectified: new Uint8Array(aged.data),
      dustLayer: null,
      scratchesLayer: null,
      stainsLayer: null,
    };

    const neutral = renderRestorePreview(analysis, settings, cache);
    let maxChroma = 0;
    for (let i = 0; i < neutral.length; i += 4) {
      const c = Math.max(neutral[i]!, neutral[i + 1]!, neutral[i + 2]!) - Math.min(neutral[i]!, neutral[i + 1]!, neutral[i + 2]!);
      if (c > maxChroma) maxChroma = c;
    }
    expect(maxChroma).toBe(0);

    const toned = renderRestorePreview(analysis, { ...settings, toningEnabled: true, toningStrength: 0.6 }, cache);
    let warmDelta = 0;
    for (let i = 0; i < toned.length; i += 4) warmDelta += toned[i]! - toned[i + 2]!;
    expect(warmDelta / (toned.length / 4)).toBeGreaterThan(8);
  });

  it('preserves natural print aspect ratio and aligns localized repairs when Print angle is off or partial', () => {
    const portraitAngled = makeAngledPrintPhoto(260, 180, true);
    const angle = detectAngledPrint(portraitAngled);
    expect(angle).not.toBeNull();
    expect(angle!.skewDegrees).toBeGreaterThan(2);
    expect(angle!.aspectRatio).toBeLessThan(0.9);

    // Output quad at 100% must preserve portrait aspect ratio instead of stretching to 260×180 landscape!
    const quadFull = angledPrintOutputQuad(angle!, 260, 180, 1);
    const outW = (quadFull[1].x - quadFull[0].x) * 260;
    const outH = (quadFull[3].y - quadFull[0].y) * 180;
    expect(Math.abs(outW / outH - angle!.aspectRatio)).toBeLessThan(0.03);

    // Preview with Print angle OFF must still apply print-space dust repair onto the tilted print (not zero it out or hit desk!)
    const analysis = analyzeOldPhoto(portraitAngled);
    expect(analysis.angle).not.toBeNull();
    const dustLayer = new Uint8Array(100 * 140 * 4);
    // Paint a bright repair patch near print center (0.5, 0.5)
    for (let y = 60; y < 80; y += 1) {
      for (let x = 40; x < 60; x += 1) {
        const at = (y * 100 + x) * 4;
        dustLayer[at] = 250; dustLayer[at + 1] = 250; dustLayer[at + 2] = 250; dustLayer[at + 3] = 255;
      }
    }
    const baseSettings = initialRestoreSettings(analysis);
    const offSettings = {
      ...baseSettings,
      enabled: { ...baseSettings.enabled, angle: false, dust: true },
      strength: { ...baseSettings.strength, dust: 1 },
    };
    const renderedOff = renderRestorePreview(analysis, offSettings, {
      width: portraitAngled.width,
      height: portraitAngled.height,
      printWidth: 100,
      printHeight: 140,
      baseRaw: new Uint8Array(portraitAngled.data),
      baseRectified: new Uint8Array(portraitAngled.data),
      dustLayer,
      scratchesLayer: null,
      stainsLayer: null,
    });
    // Center of print changed, while dark desk corner (x < 40) stayed completely untouched!
    let changedOnPrint = 0;
    let changedOnDesk = 0;
    for (let y = 0; y < 180; y += 1) {
      for (let x = 0; x < 260; x += 1) {
        const at = (y * 260 + x) * 4;
        const diff = Math.abs(renderedOff[at]! - portraitAngled.data[at]!);
        if (diff > 5) {
          if (x < 40) changedOnDesk += 1;
          else changedOnPrint += 1;
        }
      }
    }
    expect(changedOnPrint).toBeGreaterThan(50);
    expect(changedOnDesk).toBe(0);

    // Projecting a print-space speck mask to source coordinates at angleStrength = 0 must never touch the dark desk.
    const fwd = printToPixelHomography(angle!, portraitAngled.width, portraitAngled.height, 0);
    const inv = pixelToPrintHomography(angle!, portraitAngled.width, portraitAngled.height, 0);
    const cornerSpeck = {
      kind: 'speck' as const,
      x: 5,
      y: 5,
      halfLength: 2,
      halfWidth: 2,
      angle: 0,
      score: 0.95,
      left: 2,
      top: 2,
      width: 6,
      height: 6,
      mask: new Uint8Array(36).fill(1),
    };
    const projectedDust = buildDustRepairLayer(portraitAngled, [cornerSpeck], 100, 140, null, undefined, fwd, inv);
    let deskAlpha = 0;
    for (let y = 0; y < 180; y += 1) {
      for (let x = 0; x < 40; x += 1) {
        if (projectedDust[(y * 260 + x) * 4 + 3]! > 0) deskAlpha += 1;
      }
    }
    expect(deskAlpha).toBe(0);
  });

  it('builds a pass-through group above any clipped run attached to the photo and crops sparse layers tightly', () => {
    const aged = makeYellowedBwPrint(240, 180);
    const analysis = analyzeOldPhoto(aged);
    const settings = initialRestoreSettings(analysis);

    const baseDoc = createBlankDocument(240, 180, 'Old Print');
    const photoLayer = createRasterLayer({ name: 'Photo', width: 240, height: 180 });
    const clippedOverlay = createRasterLayer({ name: 'Clipped Tint', width: 240, height: 180, clipToBelow: true });
    const doc = { ...baseDoc, layers: [photoLayer, clippedOverlay], activeLayerId: photoLayer.id };

    // Create a sparse dust layer with opaque pixels only in [50..69, 40..54]
    const fullSparse = new Uint8Array(240 * 180 * 4);
    for (let y = 40; y < 55; y += 1) {
      for (let x = 50; x < 70; x += 1) {
        const at = (y * 240 + x) * 4;
        fullSparse[at] = 200; fullSparse[at + 1] = 200; fullSparse[at + 2] = 200; fullSparse[at + 3] = 255;
      }
    }
    const cropped = cropSparseLayer(fullSparse, 240, 180);
    expect(cropped).not.toBeNull();
    expect({ x: cropped!.x, y: cropped!.y, width: cropped!.width, height: cropped!.height }).toEqual({
      x: 50, y: 40, width: 20, height: 15,
    });
    expect(cropSparseLayer(new Uint8Array(64), 4, 4)).toBeNull();

    const withDustAnalysis = {
      ...analysis,
      faults: [{ id: 'dust' as const, severity: 0.5, defaultStrength: 1, count: 1, overlay: { kind: 'spots' as const, spots: [] } }, ...analysis.faults],
    };
    const withDustSettings = {
      ...settings,
      enabled: { ...settings.enabled, dust: true },
      strength: { ...settings.strength, dust: 1 },
    };

    const plan = buildRestoreKeepPlan(doc, photoLayer, withDustAnalysis, withDustSettings, [
      { id: 'dust', x: cropped!.x, y: cropped!.y, width: cropped!.width, height: cropped!.height, pixels: cropped!.pixels },
    ]);
    expect(plan).not.toBeNull();
    // Original photo stays untouched and `clippedOverlay` remains directly clipped to `photoLayer`!
    expect(plan!.after.layers[0]).toBe(photoLayer);
    expect(plan!.after.layers[1]).toBe(clippedOverlay);
    expect(clippingBaseForLayer(plan!.after.layers, clippedOverlay.id)?.id).toBe(photoLayer.id);

    const group = plan!.after.layers.find((l) => l.id === plan!.groupId);
    expect(group?.type).toBe('group');
    expect(group?.blendMode).toBe('pass-through');
    expect(group?.name).toBe(RESTORE_LAYER_NAMES.group);

    const children = plan!.after.layers.filter((l) => l.parentId === plan!.groupId);
    expect(children.map((c) => c.name)).toEqual([
      RESTORE_LAYER_NAMES.dust,
      RESTORE_LAYER_NAMES.yellowing,
      RESTORE_LAYER_NAMES.contrast,
    ]);
    const dustLayer = children[0]!;
    expect(dustLayer.offset).toEqual({ x: 50, y: 40 });
    expect(dustLayer.size).toEqual({ w: 20, h: 15 });
    expect(dustLayer.sourceSize).toEqual({ w: 20, h: 15 });
  });
});
