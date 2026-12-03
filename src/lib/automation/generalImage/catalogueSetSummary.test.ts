import { describe, expect, it } from 'vitest';
import {
  computeRobustSpread,
  detectCatalogueOutliers,
  mad,
  measureCataloguePhoto,
  measureSourceExposureLog2,
  median,
  planCatalogueOutlierEscalation,
  summarizeCatalogueSet,
} from './catalogueSetSummary';
import type { PartAtlas, Raster, Verdict } from './layerProgramTypes';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { CataloguePhotoMeasurement } from './roleProgramTypes';

function makeFramedRaster(
  width: number,
  height: number,
  options?: {
    bg?: readonly [number, number, number];
    fg?: readonly [number, number, number];
    box?: { x: number; y: number; w: number; h: number };
    cornerMark?: boolean;
  },
): Raster {
  const bg = options?.bg ?? [255, 255, 255];
  const fg = options?.fg ?? [90, 110, 130];
  const box = options?.box ?? {
    x: Math.round(width * 0.1),
    y: Math.round(height * 0.1),
    w: Math.round(width * 0.8),
    h: Math.round(height * 0.8),
  };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      const c = inside ? fg : bg;
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = 255;
    }
  }
  if (options?.cornerMark) {
    const cw = Math.max(4, Math.floor(width * 0.06));
    const ch = Math.max(4, Math.floor(height * 0.06));
    for (let y = 0; y < ch; y += 1) {
      for (let x = 0; x < cw; x += 1) {
        const p = (y * width + x) * 4;
        data[p] = 20;
        data[p + 1] = 20;
        data[p + 2] = 20;
      }
    }
  }
  return { width, height, data };
}

function makeAtlas(width: number, height: number, subjectMask: Uint8Array | null, reliable = true): PartAtlas {
  return {
    workingSize: { width, height },
    nativeSize: { width, height },
    getMask: (ref) => ('part' in ref && ref.part === 'subject' ? subjectMask : null),
    isReliable: (ref) => ('part' in ref && ref.part === 'subject' ? reliable : false),
    listPicks: () => [],
    listParts: () => (subjectMask ? ['subject'] : []),
  };
}

function makeCleanMeasurement(photoId: string, overrides?: Partial<CataloguePhotoMeasurement>): CataloguePhotoMeasurement {
  return {
    photoId,
    sourceSha256: 'a'.repeat(64),
    width: 1000,
    height: 1000,
    outputWidth: 1000,
    outputHeight: 1000,
    subjectFound: true,
    subjectReliable: true,
    touchesBorder: false,
    personDetected: false,
    fill: 0.84,
    center: [0.5, 0.5],
    margins: [0.08, 0.08, 0.08, 0.08],
    backgroundRgb: [255, 255, 255],
    backgroundResidualRms: 0.2,
    exposureLog2: -2.0,
    whiteBalanceLog2: [0, 0],
    enlargementScale: 1.0,
    outsideMatteMaxDelta: 0,
    cornerMarkResidual: 0,
    cornerMarksDetected: 0,
    ...overrides,
  };
}

const CLEAN_VERDICT: Verdict = { state: 'clean', doubts: [] };

describe('catalogueSetSummary', () => {
  it('computes median, MAD, and robust spread deterministically', () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(mad([])).toBe(0);
    expect(mad([1, 2, 3, 4, 5])).toBe(1);
    expect(computeRobustSpread([Number.NaN, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeRobustSpread([1, 2, 3, 4, Number.NaN])).toEqual({
      count: 4,
      median: 2.5,
      mad: 1,
    });
  });

  it('measures source exposure log2 and catalogue photo geometry/backdrop/corner residuals', () => {
    const dark = makeFramedRaster(64, 64, { fg: [45, 45, 45] });
    const bright = makeFramedRaster(64, 64, { fg: [180, 180, 180] });
    const mask = new Uint8Array(64 * 64);
    for (let y = 10; y < 54; y += 1) {
      for (let x = 10; x < 54; x += 1) {
        mask[y * 64 + x] = 255;
      }
    }
    const darkExp = measureSourceExposureLog2(dark, mask);
    const brightExp = measureSourceExposureLog2(bright, mask);
    expect(darkExp).not.toBeNull();
    expect(brightExp).not.toBeNull();
    expect(brightExp!).toBeGreaterThan(darkExp!);
    expect(measureSourceExposureLog2(dark, new Uint8Array(64 * 64))).toBeNull();

    const stamped = makeFramedRaster(100, 100, { cornerMark: true });
    const m = measureCataloguePhoto({
      photoId: 'p1.jpg',
      sourceSha256: 'b'.repeat(64),
      source: stamped,
      rendered: stamped,
      atlas: makeAtlas(100, 100, new Uint8Array(100 * 100).fill(255), true),
      expectedBg: [255, 255, 255],
      outsideMatteMaxDelta: 0,
      cornerMarksDetected: 1,
      personDetected: false,
      enlargementScale: 1.25,
    });
    expect(m.subjectFound).toBe(true);
    expect(m.subjectReliable).toBe(true);
    expect(m.cornerMarkResidual).toBeGreaterThan(0.5);
    expect(m.enlargementScale).toBe(1.25);
    expect(m.whiteBalanceLog2).toEqual([0, 0]);
  });

  it.each(['clean', 'outside', 'overlap'] as const)('measures the product around a placed logo with %s pre-placement evidence', kind => {
    const clean = makeFramedRaster(200, 200, { box: { x: 55, y: 28, w: 90, h: 144 } });
    const before = { ...clean, data: clean.data.slice() };
    const paint = (raster: Raster, x: number, y: number, width: number, height: number, value: number) => {
      for (let row = y; row < y + height; row++) for (let col = x; col < x + width; col++) {
        raster.data.set([value, value, value, 255], (row * raster.width + col) * 4);
      }
    };
    if (kind === 'outside') paint(before, 3, 3, 10, 8, 50);
    if (kind === 'overlap') paint(before, 185, 186, 9, 8, 50);
    const rendered = { ...before, data: before.data.slice() };
    const placedMarkBoxes = [{ x: 156, y: 169, width: 36, height: 23 }];
    paint(rendered, 154, 167, 40, 27, 20); // Includes the two-pixel fringe around the placement.
    const input = {
      photoId: 'placed.png', sourceSha256: 'b'.repeat(64), source: clean, rendered,
      atlas: makeAtlas(200, 200, null), expectedBg: [255, 255, 255] as const,
      outsideMatteMaxDelta: 0, cornerMarksDetected: 0, personDetected: false, enlargementScale: null,
    };
    const measurement = measureCataloguePhoto({ ...input, placedMarkBoxes, beforeMarkPlacement: before });
    const pre = measureCataloguePhoto({ ...input, rendered: before });
    expect(measurement.cornerMarkResidual).toBe(pre.cornerMarkResidual);
    if (kind === 'clean') {
      expect(measurement).toMatchObject({ center: [0.5, 0.5], fill: 0.72, exposureLog2: pre.exposureLog2, cornerMarkResidual: 0 });
    } else {
      const template = buildCatalogueFramingRoleProgram({ name: 'Branded', width: 200, height: 200, margin: 0.08, removeCornerMarks: true });
      const photo = { ...input, measurement, verdict: CLEAN_VERDICT };
      const summary = summarizeCatalogueSet({ templateDigest: 'a'.repeat(64), photos: [photo] });
      expect(detectCatalogueOutliers({ template, summary, photos: [photo] })[0]?.reasons).toContain('corner-mark-residual');
    }
  });

  it('summarizes a catalogue set at 0 tokens/calls/spend and detects each outlier reason', () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'Catalogue 1000',
      width: 1000,
      height: 1000,
      margin: 0.08,
      background: [255, 255, 255],
      removeCornerMarks: true,
      shadow: 'remove',
    });

    const peers = [
      { photoId: 'clean-1.jpg', sourceSha256: '1'.repeat(64), measurement: makeCleanMeasurement('clean-1.jpg'), verdict: CLEAN_VERDICT },
      { photoId: 'clean-2.jpg', sourceSha256: '2'.repeat(64), measurement: makeCleanMeasurement('clean-2.jpg'), verdict: CLEAN_VERDICT },
      { photoId: 'clean-3.jpg', sourceSha256: '3'.repeat(64), measurement: makeCleanMeasurement('clean-3.jpg'), verdict: CLEAN_VERDICT },
    ];

    const defectPhotos = [
      { photoId: 'person.jpg', sourceSha256: '4'.repeat(64), measurement: makeCleanMeasurement('person.jpg', { personDetected: true }), verdict: CLEAN_VERDICT },
      { photoId: 'missing.jpg', sourceSha256: '5'.repeat(64), measurement: makeCleanMeasurement('missing.jpg', { subjectFound: false }), verdict: CLEAN_VERDICT },
      { photoId: 'unreliable.jpg', sourceSha256: '6'.repeat(64), measurement: makeCleanMeasurement('unreliable.jpg', { subjectReliable: false }), verdict: CLEAN_VERDICT },
      { photoId: 'wrong-size.jpg', sourceSha256: '7'.repeat(64), measurement: makeCleanMeasurement('wrong-size.jpg', { outputWidth: 800, outputHeight: 800 }), verdict: CLEAN_VERDICT },
      { photoId: 'matte-bleed.jpg', sourceSha256: '8'.repeat(64), measurement: makeCleanMeasurement('matte-bleed.jpg', { outsideMatteMaxDelta: 9 }), verdict: CLEAN_VERDICT },
      { photoId: 'enlarged.jpg', sourceSha256: '9'.repeat(64), measurement: makeCleanMeasurement('enlarged.jpg', { enlargementScale: 5.5 }), verdict: CLEAN_VERDICT },
      { photoId: 'dirty-bg.jpg', sourceSha256: 'a'.repeat(64), measurement: makeCleanMeasurement('dirty-bg.jpg', { backgroundResidualRms: 14 }), verdict: CLEAN_VERDICT },
      { photoId: 'corner-mark.jpg', sourceSha256: 'b'.repeat(64), measurement: makeCleanMeasurement('corner-mark.jpg', { cornerMarkResidual: 0.08 }), verdict: CLEAN_VERDICT },
      { photoId: 'review-fill.jpg', sourceSha256: 'c'.repeat(64), measurement: makeCleanMeasurement('review-fill.jpg', { fill: 0.74 }), verdict: CLEAN_VERDICT },
      { photoId: 'off-center.jpg', sourceSha256: 'd'.repeat(64), measurement: makeCleanMeasurement('off-center.jpg', { center: [0.65, 0.5] }), verdict: CLEAN_VERDICT },
      { photoId: 'crushed.jpg', sourceSha256: 'e'.repeat(64), measurement: makeCleanMeasurement('crushed.jpg', { exposureLog2: -6.2 }), verdict: CLEAN_VERDICT },
      { photoId: 'wb-shift.jpg', sourceSha256: 'f'.repeat(64), measurement: makeCleanMeasurement('wb-shift.jpg', { whiteBalanceLog2: [0.22, -0.05] }), verdict: CLEAN_VERDICT },
      {
        photoId: 'gating-only.jpg',
        sourceSha256: '0'.repeat(64),
        measurement: makeCleanMeasurement('gating-only.jpg'),
        verdict: {
          state: 'partial' as const,
          doubts: [{
            layerId: 'custom',
            primitive: 'seam' as const,
            about: 'where' as const,
            box: null,
            from: 'measured' as const,
            gating: true,
            note: 'Gating doubt from host.',
          }],
        },
      },
    ];

    const all = [...peers, ...defectPhotos];
    const summary = summarizeCatalogueSet({
      templateDigest: 'd'.repeat(64),
      photos: all,
    });
    expect(summary.tokensUsed).toBe(0);
    expect(summary.providerCalls).toBe(0);
    expect(summary.spendMicros).toBe(0);
    expect(summary.count).toBe(all.length);
    expect(summary.cleanCount).toBe(all.length - 1);
    expect(summary.partialCount).toBe(1);

    const outliers = detectCatalogueOutliers({ template, summary, photos: all });
    const byId = new Map(outliers.map(o => [o.photoId, o]));

    expect(byId.has('clean-1.jpg')).toBe(false);
    expect(byId.get('person.jpg')?.reasons).toContain('person-detected');
    expect(byId.get('missing.jpg')?.reasons).toContain('subject-missing');
    expect(byId.get('unreliable.jpg')?.reasons).toContain('subject-unreliable');
    expect(byId.get('wrong-size.jpg')?.reasons).toContain('output-size-mismatch');
    expect(byId.get('matte-bleed.jpg')?.reasons).toContain('outside-matte-delta');
    expect(byId.get('enlarged.jpg')?.reasons).toContain('enlargement-exceeded');
    expect(byId.get('dirty-bg.jpg')?.reasons).toContain('background-residual-outlier');
    expect(byId.get('corner-mark.jpg')?.reasons).toContain('corner-mark-residual');
    expect(byId.get('review-fill.jpg')?.reasons).toContain('fill-outlier');
    expect(byId.get('review-fill.jpg')?.severity).toBe('review');
    expect(byId.get('off-center.jpg')?.reasons).toContain('centering-outlier');
    expect(byId.get('crushed.jpg')?.reasons).toContain('exposure-outlier');
    expect(byId.get('wb-shift.jpg')?.reasons).toContain('white-balance-outlier');
    expect(byId.get('gating-only.jpg')?.reasons).toContain('gating-doubt');

    // Escalation plan excludes review-only outliers by default and includes them when requested.
    const defaultPlan = planCatalogueOutlierEscalation(outliers, 500_000);
    expect(defaultPlan).not.toBeNull();
    expect(defaultPlan!.requests.some(r => r.photo === 'review-fill.jpg')).toBe(false);
    expect(defaultPlan!.requests.some(r => r.photo === 'person.jpg')).toBe(true);
    expect(defaultPlan!.totalCapMicros).toBe(defaultPlan!.requests.length * 500_000);

    const withReview = planCatalogueOutlierEscalation(outliers, 500_000, { includeReview: true });
    expect(withReview!.requests.some(r => r.photo === 'review-fill.jpg')).toBe(true);
    expect(planCatalogueOutlierEscalation([], 500_000)).toBeNull();
  });

  it('flags moderate exposure drift only when toneSync is active and stays silent under preserve', () => {
    const baseTemplate = buildCatalogueFramingRoleProgram({
      name: 'Tone Sync Test',
      width: 1000,
      height: 1000,
      margin: 0.08,
      background: [255, 255, 255],
      removeCornerMarks: false,
      shadow: 'remove',
    });

    const photos = [
      { photoId: 'a.jpg', sourceSha256: '1'.repeat(64), measurement: makeCleanMeasurement('a.jpg', { exposureLog2: -2.0 }), verdict: CLEAN_VERDICT },
      { photoId: 'b.jpg', sourceSha256: '2'.repeat(64), measurement: makeCleanMeasurement('b.jpg', { exposureLog2: -2.0 }), verdict: CLEAN_VERDICT },
      { photoId: 'c.jpg', sourceSha256: '3'.repeat(64), measurement: makeCleanMeasurement('c.jpg', { exposureLog2: -2.0 }), verdict: CLEAN_VERDICT },
      { photoId: 'dark-sku.jpg', sourceSha256: '4'.repeat(64), measurement: makeCleanMeasurement('dark-sku.jpg', { exposureLog2: -3.6 }), verdict: CLEAN_VERDICT },
    ];
    const summary = summarizeCatalogueSet({ templateDigest: 'd'.repeat(64), photos });

    const preserveOutliers = detectCatalogueOutliers({
      template: { ...baseTemplate, policies: { ...baseTemplate.policies, toneSync: 'preserve' } },
      summary,
      photos,
    });
    expect(preserveOutliers).toEqual([]);

    const syncedOutliers = detectCatalogueOutliers({
      template: { ...baseTemplate, policies: { ...baseTemplate.policies, toneSync: 'set-median' } },
      summary,
      photos,
    });
    expect(syncedOutliers.map(o => o.photoId)).toEqual(['dark-sku.jpg']);
    expect(syncedOutliers[0]?.reasons).toContain('exposure-outlier');
    expect(syncedOutliers[0]?.severity).toBe('escalate');
  });
});

it('measures unchanged corner residual math through the exported checker', async () => {
  const { measureCornerMarkResidual } = await import('./catalogueSetSummary');
  const data = new Uint8Array(100 * 100 * 4).fill(255);
  data.set([232, 232, 232, 255], 0);
  expect(measureCornerMarkResidual({ width: 100, height: 100, data }, [255, 255, 255])).toBe(0.0204);
});
