import { describe, expect, it } from 'vitest';
import { defaultCurveMap } from '@/engine/ops/registry';
import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { analysePhotoStatistics } from './photoStatistics';
import { deriveReferenceLookProfile, fitReferenceLookToTarget } from './referenceLookDerivation';

function makePhotoSample(options: {
  readonly width?: number;
  readonly height?: number;
  readonly rgb: readonly [number, number, number];
  readonly cornerDrop?: number;
  readonly liftedBlackByte?: number;
  readonly highlightRgb?: readonly [number, number, number];
}) {
  const width = options.width ?? 120;
  const height = options.height ?? 120;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const nx = (x + 0.5) / width - 0.5;
      const ny = (y + 0.5) / height - 0.5;
      const rad2 = nx * nx + ny * ny;
      const vScale = options.cornerDrop && rad2 >= 0.3 ? 1 - options.cornerDrop : 1;
      const isDarkPatch = x < 16 && y < 16 && options.liftedBlackByte !== undefined;
      const isHiPatch = x >= width - 16 && y >= height - 16 && options.highlightRgb !== undefined;
      if (isDarkPatch) {
        const b = options.liftedBlackByte!;
        rgba[p] = b; rgba[p + 1] = b; rgba[p + 2] = b;
      } else if (isHiPatch) {
        rgba[p] = options.highlightRgb![0];
        rgba[p + 1] = options.highlightRgb![1];
        rgba[p + 2] = options.highlightRgb![2];
      } else {
        rgba[p] = Math.round(options.rgb[0] * vScale);
        rgba[p + 1] = Math.round(options.rgb[1] * vScale);
        rgba[p + 2] = Math.round(options.rgb[2] * vScale);
      }
      rgba[p + 3] = 255;
    }
  }
  const statistics = analysePhotoStatistics(rgba, undefined, { width, height })!;
  return { width, height, rgba, statistics };
}

describe('referenceLookDerivation', () => {
  it('derives white balance, tone curve, saturation, grain and vignette from a styled reference document', () => {
    const base = createBlankDocument(1600, 1200, 'Portrait Ref');
    const lookLayer = createAdjustmentLayer({
      name: 'Warm Matte Film',
      width: 1600,
      height: 1200,
      effects: [
        {
          id: 'wb-1',
          type: 'color-temperature',
          enabled: true,
          opacity: 1,
          params: { temperature: 0.28, tint: 0.04 },
        },
        {
          id: 'curve-1',
          type: 'curves',
          enabled: true,
          opacity: 1,
          params: {
            space: 'perceptual',
            curves: {
              ...defaultCurveMap(),
              value: [
                { x: 0, y: 0.06 },
                { x: 0.22, y: 0.2 },
                { x: 0.5, y: 0.52 },
                { x: 0.78, y: 0.81 },
                { x: 1, y: 0.95 },
              ],
            },
          },
        },
        {
          id: 'vib-1',
          type: 'vibrance',
          enabled: true,
          opacity: 1,
          params: { vibrance: 0.18, saturation: 0.06 },
        },
        {
          id: 'grain-1',
          type: 'film-grain',
          enabled: true,
          opacity: 1,
          params: { intensity: 0.22, size: 1, monochrome: true },
        },
        {
          id: 'vig-1',
          type: 'vignette',
          enabled: true,
          opacity: 1,
          params: { amount: -0.3, midpoint: 0.5, roundness: 0.5, feather: 0.4 },
        },
      ],
    });
    const refDoc = { ...base, layers: [...base.layers, lookLayer] };
    const refSample = makePhotoSample({ rgb: [165, 142, 120] });

    const profile = deriveReferenceLookProfile({
      document: refDoc,
      statistics: refSample.statistics,
      width: refDoc.width,
      height: refDoc.height,
    });

    expect(profile.temperatureOffsetPermille).toBe(280);
    expect(profile.tintOffsetPermille).toBe(40);
    expect(profile.toneCurve).toMatchObject({
      blackPermille: 60,
      toePermille: -20,
      midPermille: 20,
      shoulderPermille: 30,
      whitePermille: -50,
    });
    expect(profile.vibranceDeltaPermille).toBe(180);
    expect(profile.grainPermille).toBe(220);
    expect(profile.vignettePermille).toBe(-300);

    // Fit to a cool, darker target with an off-centre subject vs a bright warm target.
    const coolDark = makePhotoSample({ rgb: [108, 118, 134], highlightRgb: [215, 218, 220] });
    const coolStatsWithSubject = {
      ...coolDark.statistics,
      subjectBounds: { x: 0.55, y: 0.2, width: 0.3, height: 0.5 },
    };
    const fittedCool = fitReferenceLookToTarget(profile, coolStatsWithSubject, {
      targetSample: coolDark,
    });

    const warmBright = makePhotoSample({ rgb: [188, 162, 136], highlightRgb: [252, 252, 252] });
    const fittedWarm = fitReferenceLookToTarget(profile, warmBright.statistics, {
      targetSample: warmBright,
    });

    const coolExp = fittedCool.find(op => op.kind === 'exposure');
    const warmExp = fittedWarm.find(op => op.kind === 'exposure');
    expect(coolExp?.kind === 'exposure' ? coolExp.exposureMilliEv : 0).toBeGreaterThan(200);
    expect(warmExp?.kind === 'exposure' ? warmExp.exposureMilliEv : 0).toBeLessThan(0);

    const coolTemp = fittedCool.find(op => op.kind === 'temperature');
    const warmTemp = fittedWarm.find(op => op.kind === 'temperature');
    expect(coolTemp?.kind === 'temperature' && coolTemp.temperaturePermille).toBeGreaterThan(
      warmTemp?.kind === 'temperature' ? warmTemp.temperaturePermille : 0,
    );

    expect(fittedCool.find(op => op.kind === 'curves')).toMatchObject({
      kind: 'curves',
      blackPermille: 60,
      whitePermille: -50,
    });
    expect(fittedCool.find(op => op.kind === 'film-grain')).toEqual({
      kind: 'film-grain',
      grainPermille: 220,
    });
    const vig = fittedCool.find(op => op.kind === 'vignette');
    expect(vig).toMatchObject({
      kind: 'vignette',
      vignettePermille: -300,
      centerXPermille: 700,
    });
  });

  it('derives matte black lift and radial vignette directly from a flat reference photograph', () => {
    const flatRef = makePhotoSample({
      rgb: [172, 144, 116],
      liftedBlackByte: 22,
      cornerDrop: 0.35,
    });
    const profile = deriveReferenceLookProfile({
      name: 'First photo',
      rgba: flatRef.rgba,
      width: flatRef.width,
      height: flatRef.height,
      statistics: flatRef.statistics,
    });

    expect(profile.toneCurve?.blackPermille).toBeGreaterThanOrEqual(60);
    expect(profile.vignettePermille).toBeLessThan(-100);
    expect(profile.targetColorBalance[0]).toBeGreaterThan(profile.targetColorBalance[2]);
  });
});
