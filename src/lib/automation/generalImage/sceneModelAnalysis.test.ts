import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, Raster } from './layerProgramTypes';
import { detectNeutralOverlayStrokes } from './neutralOverlayGrounding';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox } from './sceneModel';
import {
  extractContainedSolidBodyCore,
  extractMarkComponentMask,
  extractSurroundContrastMarkMask,
  normalizedBoxToPixelBox,
} from './sceneModelAnalysis';
import { fillMatchRing } from './sources/fillSource';

function makePanel(width: number, height: number, base: number, gx: number, gy: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = Math.max(0, Math.min(255, Math.round(base + gx * x + gy * y)));
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function upscale2x(raster: Raster): Raster {
  const width = raster.width * 2;
  const height = raster.height * 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = ((y >> 1) * raster.width + (x >> 1)) * 4;
      data.set(raster.data.subarray(src, src + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function paintRect(
  raster: Raster,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
  mask?: Uint8Array,
): void {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      if (x < 0 || x >= raster.width || y < 0 || y >= raster.height) continue;
      const idx = y * raster.width + x;
      raster.data.set([rgb[0], rgb[1], rgb[2], 255], idx * 4);
      if (mask) mask[idx] = 255;
    }
  }
}

function countChangedInMask(before: Raster, after: Raster, mask: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const o = i * 4;
    if (
      before.data[o] !== after.data[o]
      || before.data[o + 1] !== after.data[o + 1]
      || before.data[o + 2] !== after.data[o + 2]
    ) {
      changed += 1;
    }
  }
  return changed;
}

describe('extractSurroundContrastMarkMask solid-body preservation', () => {
  it('recovers full solid badge interior when a border-hugging hardware strip trips compFlooded, with 0 writes to adjacent hardware at preview and native Keep', async () => {
    const working = makePanel(240, 160, 145, 0.25, 0.15);
    const badgeTruth = new Uint8Array(working.width * working.height);
    // Solid opaque red badge (84x52) with compact white lettering; wide flat interior (> 18 px) is missed by twin-rail alone.
    paintRect(working, 76, 54, 84, 52, [198, 28, 32], badgeTruth);
    paintRect(working, 84, 72, 5, 16, [248, 248, 248]);
    paintRect(working, 102, 72, 5, 16, [248, 248, 248]);
    paintRect(working, 128, 72, 5, 16, [248, 248, 248]);
    paintRect(working, 146, 72, 5, 16, [248, 248, 248]);

    // Adjacent dark lock/seam strip hugging the right edge of the seed box (pushes whole-box borderRatio > 0.16).
    const protectedHardware = new Uint8Array(working.width * working.height);
    paintRect(working, 170, 44, 18, 72, [22, 22, 24], protectedHardware);

    const box = { x: 64, y: 44, width: 112, height: 72 };
    const comp = extractMarkComponentMask(working, box, 14);
    const twin = detectNeutralOverlayStrokes(working, { box, allowChromatic: true });
    expect(comp).not.toBeNull();
    expect(twin).not.toBeNull();

    let compPx = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        if (comp!.core[y * working.width + x]! >= 128) compPx += 1;
      }
    }
    const solid = extractContainedSolidBodyCore(comp!.core, twin!.core, working.width, working.height, box, compPx);
    expect(solid).not.toBeNull();
    expect(solid!.stats.reached).toBeGreaterThanOrEqual(2);
    expect(solid!.stats.triggered).toBe(1);
    expect(solid!.stats.adversarialRejected).toBeGreaterThanOrEqual(1);

    // Twin-rail alone misses the solid badge interior; extractSurroundContrastMarkMask covers 100% of the badge.
    let badgeTotal = 0;
    let twinHits = 0;
    let finalHits = 0;
    const extracted = extractSurroundContrastMarkMask(working, box);
    expect(extracted).not.toBeNull();
    for (let i = 0; i < badgeTruth.length; i += 1) {
      if (!badgeTruth[i]) continue;
      badgeTotal += 1;
      if (twin!.alpha[i]! >= 128) twinHits += 1;
      if (extracted!.mask[i]! >= 128) finalHits += 1;
    }
    expect(twinHits / badgeTotal).toBeLessThan(0.85);
    expect(finalHits / badgeTotal).toBeGreaterThanOrEqual(0.99);

    // Zero overlap with the border-hugging dark hardware strip inside and outside the seed box.
    let hardwareMaskHits = 0;
    for (let i = 0; i < protectedHardware.length; i += 1) {
      if (protectedHardware[i] && extracted!.mask[i]! >= 128) hardwareMaskHits += 1;
    }
    expect(hardwareMaskHits).toBe(0);

    // Verify end-to-end mark-stroke grounding + execution writes 0 pixels on protectedHardware at preview and 2x native Keep.
    const native = upscale2x(working);
    const protectedNative = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        if (protectedHardware[(y >> 1) * working.width + (x >> 1)]) protectedNative[y * native.width + x] = 255;
      }
    }
    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'solid-body-hardware' })!;
    const near = pixelBoxToNormalizedBox(box, working);
    const grounded = await scene.groundPartQuery('badge', { kind: 'mark-stroke', near });
    expect(grounded.status).toBe('resolved');

    const program: LayerProgram = {
      programId: 'solid-body-test',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the badge.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'badge' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program,
      atlas: scene.toPartAtlas(native),
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: working,
      goal: 'Remove the badge.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;

    expect(countChangedInMask(working, execution.raster, protectedHardware)).toBe(0);
    expect(countChangedInMask(native, kept, protectedNative)).toBe(0);
    expect(countChangedInMask(working, execution.raster, badgeTruth)).toBeGreaterThan(badgeTotal * 0.95);
  });

  it('writes 0 pixels to an adversarial same-colour product trim touching the seed border at preview and native Keep', async () => {
    const working = makePanel(240, 160, 145, 0.2, 0.15);
    const badgeTruth = new Uint8Array(working.width * working.height);
    paintRect(working, 74, 56, 80, 48, [198, 28, 32], badgeTruth);
    paintRect(working, 92, 70, 6, 20, [245, 245, 245]);
    paintRect(working, 118, 70, 6, 20, [245, 245, 245]);

    // Same red colour as the badge on an adjacent product trim hugging the left border of the seed box.
    const protectedTrim = new Uint8Array(working.width * working.height);
    paintRect(working, 46, 44, 21, 72, [198, 28, 32], protectedTrim);

    const box = { x: 62, y: 44, width: 108, height: 72 };
    const native = upscale2x(working);
    const protectedNative = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        if (protectedTrim[(y >> 1) * working.width + (x >> 1)]) protectedNative[y * native.width + x] = 255;
      }
    }

    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'solid-body-same-colour' })!;
    const grounded = await scene.groundPartQuery('badge', {
      kind: 'mark-stroke',
      near: pixelBoxToNormalizedBox(box, working),
    });
    expect(grounded.status).toBe('resolved');

    const program: LayerProgram = {
      programId: 'solid-body-same-colour',
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the badge.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'badge' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program,
      atlas: scene.toPartAtlas(native),
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: working,
      goal: 'Remove the badge.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;

    expect(countChangedInMask(working, execution.raster, protectedTrim)).toBe(0);
    expect(countChangedInMask(native, kept, protectedNative)).toBe(0);
    expect(countChangedInMask(working, execution.raster, badgeTruth)).toBeGreaterThan(3600);
  });

  it('rejects shading floods and small interior hardware next to thin strokes, keeping twin-rail output exact', () => {
    const working = makePanel(260, 160, 60, 0.7, 0.25);
    // Thin white strokes across the box.
    for (let x = 70; x < 180; x += 22) {
      paintRect(working, x, 64, 4, 24, [246, 246, 246]);
    }
    // Small dark interior hardware lock (occupies < 5% of box area).
    const lockMask = new Uint8Array(working.width * working.height);
    paintRect(working, 118, 96, 14, 18, [16, 16, 18], lockMask);

    const box = { x: 50, y: 40, width: 160, height: 84 };
    const comp = extractMarkComponentMask(working, box, 14);
    const twin = detectNeutralOverlayStrokes(working, { box, allowChromatic: true });
    expect(twin).not.toBeNull();
    if (comp) {
      let compPx = 0;
      for (let y = box.y; y < box.y + box.height; y += 1) {
        for (let x = box.x; x < box.x + box.width; x += 1) {
          if (comp.core[y * working.width + x]! >= 128) compPx += 1;
        }
      }
      expect(extractContainedSolidBodyCore(comp.core, twin!.core, working.width, working.height, box, compPx)).toBeNull();
    }

    const extracted = extractSurroundContrastMarkMask(working, box);
    expect(extracted).not.toBeNull();
    expect(extracted!.mask).toEqual(twin!.alpha);
    expect(extracted!.core).toEqual(twin!.core);
  });

  it('separates an opaque badge bridged to a dark multi-surface seam via surround-novel colour distance and fills enclosed white lettering', async () => {
    const working = makePanel(240, 160, 175, 0.1, 0.05);
    // Two-tone surround: wide dark locker recess running across the top/bottom border (borderRatio > 0.16)
    // and bridging directly into the badge, plus a white studio edge in the surround ring so white printed
    // letters inside the badge are not surround-novel.
    const protectedDark = new Uint8Array(working.width * working.height);
    paintRect(working, 102, 0, 36, 160, [34, 36, 40], protectedDark);
    paintRect(working, 0, 0, 56, 160, [246, 246, 246]);

    // Solid opaque orange badge bridging across the dark seam, with white printed letters inside.
    const badgeTruth = new Uint8Array(working.width * working.height);
    paintRect(working, 76, 54, 84, 52, [216, 118, 28], badgeTruth);
    paintRect(working, 84, 72, 5, 16, [246, 246, 246]);
    paintRect(working, 102, 72, 5, 16, [246, 246, 246]);
    paintRect(working, 128, 72, 5, 16, [246, 246, 246]);
    paintRect(working, 146, 72, 5, 16, [246, 246, 246]);
    // Exclude badge interior from protectedDark (the badge occludes that portion of the seam).
    for (let i = 0; i < protectedDark.length; i += 1) {
      if (badgeTruth[i]) protectedDark[i] = 0;
    }

    // Keep an extra 4 px collar clearance around the badge when checking untouched seam preservation.
    const farSeam = new Uint8Array(working.width * working.height);
    for (let y = 0; y < working.height; y += 1) {
      for (let x = 0; x < working.width; x += 1) {
        const idx = y * working.width + x;
        if (!protectedDark[idx]) continue;
        if (y < 48 || y >= 112) farSeam[idx] = 255;
      }
    }

    const box = { x: 64, y: 44, width: 112, height: 72 };
    const comp = extractMarkComponentMask(working, box, 14);
    const twin = detectNeutralOverlayStrokes(working, { box, allowChromatic: true });
    expect(comp).not.toBeNull();
    expect(twin).not.toBeNull();
    let compPx = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        if (comp!.core[y * working.width + x]! >= 128) compPx += 1;
      }
    }
    // Without surround-novel separation, the bridged seam merges into the badge component and fails border checks.
    expect(extractContainedSolidBodyCore(comp!.core, twin!.core, working.width, working.height, box, compPx)).toBeNull();
    // With surround-novel separation, the badge body is isolated cleanly and enclosed white letters are filled.
    const novelSolid = extractContainedSolidBodyCore(comp!.core, twin!.core, working.width, working.height, box, compPx, working);
    expect(novelSolid).not.toBeNull();
    expect(novelSolid!.stats.triggered).toBe(1);

    const extracted = extractSurroundContrastMarkMask(working, box);
    expect(extracted).not.toBeNull();

    let badgeTotal = 0;
    let badgeCovered = 0;
    for (let i = 0; i < badgeTruth.length; i += 1) {
      if (!badgeTruth[i]) continue;
      badgeTotal += 1;
      if (extracted!.mask[i]! >= 128) badgeCovered += 1;
    }
    expect(badgeCovered / badgeTotal).toBeGreaterThanOrEqual(0.99);

    const native = upscale2x(working);
    const farSeamNative = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        if (farSeam[(y >> 1) * working.width + (x >> 1)]) farSeamNative[y * native.width + x] = 255;
      }
    }
    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'solid-body-bridged-seam' })!;
    const grounded = await scene.groundPartQuery('badge', {
      kind: 'mark-stroke',
      near: pixelBoxToNormalizedBox(box, working),
    });
    expect(grounded.status).toBe('resolved');

    const program: LayerProgram = {
      programId: 'solid-body-bridged',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the badge.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'badge' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program,
      atlas: scene.toPartAtlas(native),
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: working,
      goal: 'Remove the badge.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;

    expect(countChangedInMask(working, execution.raster, farSeam)).toBe(0);
    expect(countChangedInMask(native, kept, farSeamNative)).toBe(0);
  });

  it('produces zero sham drift on clean shaded and seamed panels with no mark', () => {
    const gradientSham = makePanel(220, 140, 80, 0.5, 0.35);
    expect(extractSurroundContrastMarkMask(gradientSham, { x: 50, y: 35, width: 120, height: 70 })).toBeNull();

    const seamSham = makePanel(220, 140, 120, 0, 0);
    paintRect(seamSham, 110, 0, 110, 140, [185, 185, 185]);
    expect(extractSurroundContrastMarkMask(seamSham, { x: 50, y: 35, width: 120, height: 70 })).toBeNull();
  });
});

function paintGlyph(
  raster: Raster,
  x: number,
  y: number,
  size: number,
  rows: readonly string[],
  rgb: readonly [number, number, number],
  mask?: Uint8Array,
): void {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      if (row[dx] === '#') paintRect(raster, x + dx * size, y + dy * size, size, size, rgb, mask);
    }
  });
}

const THREE = ['####.', '....#', '..##.', '....#', '####.'];

function tightSticker(withTag: boolean, rounded = false) {
  const raster = makePanel(240, 160, 165, 0.1, 0);
  const box = { x: 75, y: 56, width: 89, height: 47 };
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      const diagonal = Math.abs((x % 18) - 9) + Math.abs((y % 12) - 6);
      if (diagonal <= 5) paintRect(raster, x, y, 1, 1, diagonal === 5 ? [235, 235, 235] : [34, 34, 34]);
    }
  }
  const truth = new Uint8Array(raster.width * raster.height);
  const letters = new Uint8Array(truth.length);
  const tag = new Uint8Array(truth.length);
  for (let y = 0; y < box.height; y++) {
    const inset = rounded ? Math.max(0, 6 - Math.min(y, box.height - y - 1)) : 0;
    paintRect(raster, box.x + inset, box.y + y, box.width - 2 * inset, 1, [198, 28, 32], truth);
  }
  const glyphs = [
    ['.###', '#...', '.##.', '...#', '###.'],
    ['.##.', '#..#', '####', '#..#', '#..#'],
    ['#...', '#...', '#...', '#...', '####'],
    ['####', '#...', '###.', '#...', '####'],
  ];
  glyphs.forEach((rows, index) => paintGlyph(raster, 97 + index * 12, 74, 2, rows, [246, 246, 246], letters));
  if (withTag) {
    paintRect(raster, 170, 70, 14, 17, [231, 231, 231], tag);
    paintGlyph(raster, 172, 73, 2, THREE, [24, 24, 24]);
  }
  if (rounded) paintRect(raster, box.x, box.y + box.height - 2, 3, 2, [34, 34, 34], tag);
  return { raster, box, truth, letters, tag };
}

function greyStrokeOverDigits() {
  const raster = makePanel(260, 180, 52, 0.45, 0.3);
  const glyphs = [
    ['.###.', '#...#', '...#.', '.##..', '#####'],
    THREE,
    ['#..#.', '#..#.', '#####', '...#.', '...#.'],
  ];
  glyphs.forEach((rows, index) => {
    paintGlyph(raster, 83 + index * 27, 69, 4, rows, [30, 30, 30]);
    paintGlyph(raster, 82 + index * 27, 68, 4, rows, [244, 244, 246]);
  });
  for (let x = 32; x < 224; x++) {
    const y = 111 - Math.floor((x - 32) * 0.27);
    paintRect(raster, x, y, 1, 6, [132, 132, 132]);
  }
  return { raster, box: { x: 28, y: 56, width: 200, height: 65 } };
}

function maskHits(mask: Uint8Array, truth: Uint8Array): number {
  return truth.reduce((count, value, index) => count + Number(value > 0 && mask[index]! >= 128), 0);
}

function maskDigest(extracted: NonNullable<ReturnType<typeof extractSurroundContrastMarkMask>>): string {
  return createHash('sha256').update(extracted.mask).update(extracted.core).digest('hex');
}

describe('tight-seed retry for solid marks', () => {
  it.each([false, true])('covers a tight SALE sticker on diamond vents, with adjacent tag %s', withTag => {
    const { raster, box, truth, letters, tag } = tightSticker(withTag);
    const counters = { executedCount: 0, tightSeedReached: 0, tightSeedTriggered: 0 };
    const extracted = extractSurroundContrastMarkMask(raster, box, counters)!;
    expect(maskHits(extracted.mask, truth) / (box.width * box.height)).toBeGreaterThanOrEqual(0.98);
    expect(maskHits(extracted.core, letters)).toBe(letters.filter(Boolean).length);
    expect(maskHits(extracted.mask, tag)).toBe(0);
    expect(extracted.mask.some((value, index) => value > 0 && !truth[index])).toBe(false);
    expect(extracted.core.some((value, index) => value > 0 && !truth[index])).toBe(false);
    expect(counters).toEqual({ executedCount: 1, tightSeedReached: 1, tightSeedTriggered: 1 });
  });

  it('keeps product detail within a rounded seed corner at preview and native Keep', async () => {
    const { raster, box, truth, tag } = tightSticker(true, true);
    const counters = { executedCount: 0, tightSeedReached: 0, tightSeedTriggered: 0 };
    const extracted = extractSurroundContrastMarkMask(raster, box, counters)!;
    expect(counters.tightSeedTriggered).toBe(1);
    expect(maskHits(extracted.mask, truth)).toBeGreaterThanOrEqual(truth.filter(Boolean).length * 0.98);
    expect(maskHits(extracted.mask, tag)).toBe(0);

    const native = upscale2x(raster);
    const nativeTag = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        nativeTag[y * native.width + x] = tag[(y >> 1) * raster.width + (x >> 1)]!;
      }
    }
    const pixels = encodeGeneralImagePixels(raster.width, raster.height, raster.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'tight-rounded-sticker' })!;
    const outward = pixelBoxToNormalizedBox(box, raster);
    // Inset the fractional right and bottom edges so the round trip gives an exact seed.
    const near = { ...outward, right: outward.right - 1, bottom: outward.bottom - 1 };
    expect(normalizedBoxToPixelBox(near, raster)).toEqual(box);
    const grounded = await scene.groundPartQuery('sticker', { kind: 'mark-stroke', near });
    expect(grounded.status).toBe('resolved');
    if (grounded.status !== 'resolved') throw new Error('Expected a resolved mark');
    expect(grounded.parts[0]?.markCore).toEqual(extracted.core);

    const program: LayerProgram = {
      programId: 'tight-rounded-sticker',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the sticker.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'sticker' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const preview = await executeLayerProgram({
      program, atlas: scene.toPartAtlas(native), cache: createLayerRenderCache(),
      target: 'preview', workingSource: raster, goal: 'Remove the sticker.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps ?? []).after;
    expect(countChangedInMask(raster, preview.raster, truth)).toBeGreaterThan(truth.filter(Boolean).length * 0.95);
    expect(countChangedInMask(raster, preview.raster, tag)).toBe(0);
    expect(countChangedInMask(native, kept, nativeTag)).toBe(0);
  });

  it('retains the baseline masks for a grey stroke and stickers with margins', () => {
    const grey = greyStrokeOverDigits();
    const { raster, box } = tightSticker(true);
    const marginal = createHash('sha256');
    for (let margin = 1; margin <= 30; margin++) {
      const expanded = {
        x: box.x - margin, y: box.y - margin, width: box.width + 2 * margin, height: box.height + 2 * margin,
      };
      marginal.update(maskDigest(extractSurroundContrastMarkMask(raster, expanded)!));
    }
    expect([
      maskDigest(extractSurroundContrastMarkMask(grey.raster, grey.box)!),
      marginal.digest('hex'),
    ]).toEqual([
      '2a3bee9693833a6d138ee36079d57717015a574ecb7ea6105c66083972614fb8',
      '24a34df0ac5e938fa68159627ead3c1cda11857d4f1fcc28ed9ab929e138a958',
    ]);
  });
});
