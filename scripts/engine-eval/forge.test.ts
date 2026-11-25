import { describe, expect, it } from 'vitest';
import type { ForgeFamily, ForgeSeededDefectKind, MatteExpr, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  applySeededDefect,
  assertDevForgePhotoPath,
  ciede2000Rgb,
  FORGE_FAMILIES,
  FORGE_SEEDED_DEFECTS,
  forge,
  measureForgedError,
} from './forge';
import { buildForgeRecipes } from './forgeCorpus';
import {
  buildTier0MatteAtlas,
  computeMaskIoU,
  countMatteExprTerms,
  evaluateMatteExpr,
  extractRealChangeMask,
  resolveMatteFromAtlas,
  searchBestMatteExpr,
  verifyZeroOutsideMatteDelta,
} from './forgeMatteSearch';
import {
  evaluateKt0Decision,
  evaluateKt1Decision,
  kendallTau,
  spearmanRankCorrelation,
} from './forgeKillTests';

/** Builds a realistic studio product fixture: white backdrop, coloured rectangular cabinet with silver handle & interior holes. */
function makeSyntheticProductPhoto(width = 240, height = 240): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      // Clean studio white backdrop.
      let r = 252;
      let g = 252;
      let b = 252;
      // Painted blue-teal cabinet body in center with gentle vertical shading.
      const inBody = x >= 60 && x < 180 && y >= 32 && y < 208;
      if (inBody) {
        const shade = 0.85 + 0.25 * (1 - (x - 60) / 120);
        r = Math.round(46 * shade);
        g = Math.round(108 * shade);
        b = Math.round(162 * shade);
        // Silver neutral metal handle in the middle.
        if (x >= 112 && x < 128 && y >= 104 && y < 136) {
          r = 196;
          g = 198;
          b = 200;
        }
        // Studio-white interior perforation hole.
        if (x >= 80 && x < 92 && y >= 54 && y < 66) {
          r = 250;
          g = 250;
          b = 250;
        }
      }
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('Truth Factory (forge)', () => {
  it('refuses held-out paths fail-closed', () => {
    expect(() => assertDevForgePhotoPath('/tmp/heldout/photo.jpg')).toThrow(/held-out/i);
    expect(() => assertDevForgePhotoPath('/tmp/tests/fixtures/photos/smb/holdout-fixtures/a.jpg')).toThrow(/held-out/i);
    expect(() => assertDevForgePhotoPath('/tmp/held-out/a.jpg')).toThrow(/held-out/i);
    expect(() => assertDevForgePhotoPath('/tmp/HELD_OUT/a.jpg')).toThrow(/held-out/i);
    expect(() => assertDevForgePhotoPath('/tmp/tests/fixtures/photos/smb/lockers/01.jpg')).not.toThrow();
  });

  it('forges deterministic ground-truth cases across all 12 families', () => {
    const photo = makeSyntheticProductPhoto();
    for (const [idx, family] of FORGE_FAMILIES.entries()) {
      const recipe = {
        id: `test-${family}`,
        family: family as ForgeFamily,
        seed: 1000 + idx,
        photoPath: '/dev/smb/lockers/01-test.jpg',
        params: family === 'corner-badge' ? { corner: 'bottom-right' } : {},
      };
      const first = forge(photo, recipe);
      const second = forge(photo, recipe);
      expect(first.source.data).toEqual(second.source.data);
      expect(first.truth.data).toEqual(second.truth.data);
      expect(first.truthMattes.edit).toEqual(second.truthMattes.edit);
      expect(first.request.length).toBeGreaterThan(10);
      // Every forged edit must introduce a non-zero truth-vs-source difference and non-empty edit matte.
      let editCount = 0;
      for (let i = 0; i < first.truthMattes.edit.length; i++) if (first.truthMattes.edit[i]! > 0) editCount++;
      expect(editCount).toBeGreaterThan(0);
      const errSource = measureForgedError(first.truth, first.source, first.truthMattes);
      const errTruth = measureForgedError(first.truth, first.truth, first.truthMattes);
      expect(errTruth.compositeError).toBe(0);
      expect(errSource.compositeError).toBeGreaterThan(0.5);
    }
  });

  it('injects all 5 seeded defects with measurable inside or outside error', () => {
    const photo = makeSyntheticProductPhoto();
    const forged = forge(photo, {
      id: 'seed-check',
      family: 'corner-badge',
      seed: 42,
      photoPath: '/dev/smb/lockers/02-test.jpg',
      params: { corner: 'bottom-right' },
    });
    for (const kind of FORGE_SEEDED_DEFECTS as readonly ForgeSeededDefectKind[]) {
      const defect = applySeededDefect(forged.truth, forged.source, forged.truthMattes, kind);
      const err = measureForgedError(forged.truth, defect.raster, forged.truthMattes);
      if (kind === 'outside-spill-2px') {
        expect(err.outsideMaxDelta).toBeGreaterThan(15);
      } else if (kind === 'faint-ghost' || kind === 'skipped-target') {
        expect(err.insideRgbMae).toBeGreaterThan(5);
      } else if (kind === 'wrong-margin') {
        expect(err.wholeRgbMae).toBeGreaterThan(1);
      }
    }
  });

  it('builds a balanced ~204-recipe corpus from DEV inventory', () => {
    const inventory = {
      lockers: Array.from({ length: 20 }, (_, i) => `/dev/smb/lockers/l-${i}.jpg`),
      lockers1000: Array.from({ length: 15 }, (_, i) => `/dev/smb/lockers-1000/l1000-${i}.jpg`),
      mailboxes: Array.from({ length: 15 }, (_, i) => `/dev/smb/mailboxes/mb-${i}-vented.jpg`),
      periodic: Array.from({ length: 10 }, (_, i) => `/dev/smb/lockers/92-vented-${i}.jpg`),
      cleanCorner: Array.from({ length: 15 }, (_, i) => `/dev/smb/lockers-1000/l1000-${i}.jpg`),
      all: Array.from({ length: 50 }, (_, i) => `/dev/smb/lockers/all-${i}.jpg`),
    };
    const recipes = buildForgeRecipes(inventory);
    expect(recipes.length).toBeGreaterThanOrEqual(200);
    expect(new Set(recipes.map(r => r.family)).size).toBe(FORGE_FAMILIES.length);
  });

  it('computes accurate CIEDE2000 colour distances', () => {
    expect(ciede2000Rgb(120, 120, 120, 120, 120, 120)).toBe(0);
    expect(ciede2000Rgb(255, 0, 0, 0, 0, 255)).toBeGreaterThan(40);
    expect(ciede2000Rgb(100, 100, 100, 102, 100, 100)).toBeLessThan(2);
  });
});

describe('MatteExpr evaluator and ≤3-term search (KT1 engine)', () => {
  it('enforces clamp01(where - max(protect)) with strictly zero outside-matte delta under a hostile Source', () => {
    const photo = makeSyntheticProductPhoto();
    const forged = forge(photo, {
      id: 'kt1-corner',
      family: 'corner-badge',
      seed: 7,
      photoPath: '/dev/smb/lockers/03-test.jpg',
      params: { corner: 'bottom-right' },
    });
    const atlas = buildTier0MatteAtlas(forged.source, { request: forged.request });
    const search = searchBestMatteExpr(forged.truthMattes.edit, atlas, 3);
    expect(search.terms).toBeLessThanOrEqual(3);
    expect(countMatteExprTerms(search.expr)).toBe(search.terms);
    expect(search.iou).toBeGreaterThanOrEqual(0.88);

    const resolved = resolveMatteFromAtlas(search.expr, { part: 'product' }, atlas);
    expect(verifyZeroOutsideMatteDelta(forged.source, resolved.alpha)).toBe(0);
  });

  it('improves matte reach with oracle near box as detector seed without rasterising rectangles', () => {
    const photo = makeSyntheticProductPhoto();
    const forged = forge(photo, {
      id: 'kt1-sticker',
      family: 'opaque-mark',
      seed: 19,
      photoPath: '/dev/smb/lockers/04-test.jpg',
      params: { mark: 'round-sticker', center: [0.5, 0.36], color: [235, 42, 48] },
    });
    const atlasNoBox = buildTier0MatteAtlas(forged.source, { request: forged.request });
    const atlasOracle = buildTier0MatteAtlas(forged.source, {
      request: forged.request,
      oracleNear: forged.truthMattes.editBox,
    });
    const resNoBox = searchBestMatteExpr(forged.truthMattes.edit, atlasNoBox, 3);
    const resOracle = searchBestMatteExpr(forged.truthMattes.edit, atlasOracle, 3);
    expect(resOracle.iou).toBeGreaterThanOrEqual(resNoBox.iou);
    expect(resOracle.iou).toBeGreaterThanOrEqual(0.85);
    expect(verifyZeroOutsideMatteDelta(forged.source, resOracle.alpha)).toBe(0);
  });

  it('evaluates union, intersect, minus, ring, holesOf, and not cleanly and extracts change masks', () => {
    const photo = makeSyntheticProductPhoto();
    const atlas = buildTier0MatteAtlas(photo);
    const expr: MatteExpr = {
      minus: [
        { union: [{ part: 'product' }, { holesOf: { part: 'product' } }] },
        { part: 'auto_hardware' },
      ],
    };
    const evaluated = evaluateMatteExpr(expr, atlas);
    expect(countMatteExprTerms(expr)).toBe(3);
    expect(computeMaskIoU(evaluated.alpha, evaluated.alpha)).toBe(1);

    const forged = forge(photo, {
      id: 'change-mask-test',
      family: 'corner-badge',
      seed: 11,
      photoPath: '/dev/smb/lockers/05-test.jpg',
      params: { corner: 'bottom-right' },
    });
    const change = extractRealChangeMask(forged.source, forged.truth);
    expect(change.changedPixels).toBeGreaterThan(200);
    expect(computeMaskIoU(change.mask, forged.truthMattes.edit)).toBeGreaterThan(0.9);
  });
});

describe('Kill-test decision rules and rank correlation', () => {
  it('computes Spearman rho and Kendall tau accurately', () => {
    expect(spearmanRankCorrelation([1, 2, 3, 4], [10, 20, 30, 40])).toBe(1);
    expect(spearmanRankCorrelation([1, 2, 3, 4], [40, 30, 20, 10])).toBe(-1);
    expect(kendallTau([1, 2, 3, 4], [10, 20, 30, 40])).toBe(1);
    expect(kendallTau([1, 2, 3, 4], [40, 30, 20, 10])).toBe(-1);
  });

  it('enforces KT0 and KT1 decision thresholds including D1 and zero outside-matte delta', () => {
    expect(evaluateKt0Decision({ familySpearman: 0.8, withinExecutorAgreement: 1.0 }).verdict).toBe('pass');
    expect(evaluateKt0Decision({ familySpearman: 0.1, withinExecutorAgreement: 0.33 }).verdict).toBe('change');

    const kt1PassKeepD1 = evaluateKt1Decision({
      forgedReachNoBox: 0.72,
      forgedReachOracleBox: 0.91,
      realReachNoBox: 0.65,
      realReachOracleBox: 0.82,
      maxOutsideMatteDelta: 0,
    });
    expect(kt1PassKeepD1.verdict).toBe('pass');
    expect(kt1PassKeepD1.d1KeepNearField).toBe(true);

    const kt1DropD1 = evaluateKt1Decision({
      forgedReachNoBox: 0.9,
      forgedReachOracleBox: 0.94,
      realReachNoBox: 0.8,
      realReachOracleBox: 0.84,
      maxOutsideMatteDelta: 0,
    });
    expect(kt1DropD1.verdict).toBe('pass');
    expect(kt1DropD1.d1KeepNearField).toBe(false);

    const kt1OutsideLeak = evaluateKt1Decision({
      forgedReachNoBox: 0.95,
      forgedReachOracleBox: 0.99,
      realReachNoBox: 0.9,
      realReachOracleBox: 0.95,
      maxOutsideMatteDelta: 1,
    });
    expect(kt1OutsideLeak.verdict).toBe('abandon');
  });
});
