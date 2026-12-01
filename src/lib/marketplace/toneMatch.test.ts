import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson, sha256Bytes } from '@/lib/automation/core/digest';
import { estimateStudioSweepField } from './plainBackgroundCutout';
import {
  applyToneChannelLutsInPlace,
  buildToneChannelLuts,
  blendToneRegion,
  CLIPPED_BACKDROP,
  measureProductToneSample,
  planBackdropToneCorrection,
  planSetToneMatch,
  productToneGroup,
  toneRegionMasks,
  TONE_KEPT_NO_PEERS,
  toneAdjustmentToShaderControls,
} from './toneMatch';

function makeSyntheticScene(options: {
  readonly id: string;
  readonly width?: number;
  readonly height?: number;
  readonly bgRgb: readonly [number, number, number];
  readonly fgRgb: readonly [number, number, number];
  readonly highlightRgb?: readonly [number, number, number];
  readonly withMask?: boolean;
}) {
  const width = options.width ?? 160;
  const height = options.height ?? 160;
  const rgba = new Uint8Array(width * height * 4);
  const subjectAlpha = options.withMask === false ? null : new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const inBox = x >= 40 && x < 120 && y >= 32 && y < 128;
      if (inBox) {
        if (subjectAlpha) subjectAlpha[i] = 255;
        const isHighlight = options.highlightRgb !== undefined && x >= 72 && x < 88 && y >= 48 && y < 64;
        const src = isHighlight ? options.highlightRgb! : options.fgRgb;
        rgba[p] = src[0]; rgba[p + 1] = src[1]; rgba[p + 2] = src[2]; rgba[p + 3] = 255;
      } else {
        rgba[p] = options.bgRgb[0]; rgba[p + 1] = options.bgRgb[1]; rgba[p + 2] = options.bgRgb[2]; rgba[p + 3] = 255;
      }
    }
  }
  const sweep = subjectAlpha ? estimateStudioSweepField({ width, height, data: rgba }) : null;
  return { id: options.id, width, height, rgba, subjectAlpha, sweep };
}

describe('shared set tone matching', () => {
  it.each(['product-groups', 'whole-set'] as const)('gives copies of a capture one vote in %s', scope => {
    const samples = [0.35, 0.40, 0.48].map((subjectLuminance, index) => ({
      id: `view-${index}`, captureIdentity: `capture-${index}`, productGroup: 'product',
      subjectLuminance, neutralPoint: [1, 1, 1] as const, neutralSource: 'backdrop' as const,
      backdropRgb: [0.64 + index * 0.08, 0.64 + index * 0.08, 0.64 + index * 0.08] as const,
      p99ChannelLinear: 0.8, sampledPixels: 500,
    }));
    const main = planSetToneMatch(samples, { scope });
    for (const count of [1, 4, 16]) {
      const copies = Array.from({ length: count }, (_, i) => ({ ...samples[2]!, id: `copy-${i}` }));
      for (const rows of [[...samples, ...copies], [...copies, ...samples].reverse()]) {
        const plan = planSetToneMatch(rows, { scope });
        expect(plan.targetLuminance).toBe(main.targetLuminance);
        expect(plan.groups).toEqual(main.groups);
        expect(plan.backdropTarget).toEqual(main.backdropTarget);
        expect(plan.toneReferences).toEqual({ rowCount: rows.length, captureCount: 3, comparablePeerCount: 3 });
        expect(plan.adjustments.size).toBe(rows.length);
        for (const sample of rows) {
          const original = samples.find(source => source.captureIdentity === sample.captureIdentity)!;
          expect(plan.adjustments.get(sample.id)).toEqual({ ...main.adjustments.get(original.id), id: sample.id });
        }
      }
    }
  });

  it('ignores ineligible evidence before choosing a representative and keeps unidentified rows separate', () => {
    const first = { id: 'b', captureIdentity: 'same', productGroup: 'product', subjectLuminance: 0.4,
      backdropRgb: [0.6, 0.6, 0.6] as const, neutralPoint: [1, 1, 1] as const, neutralSource: 'backdrop' as const,
      p99ChannelLinear: 0.8, sampledPixels: 500 };
    const excluded = { ...first, id: 'a', subjectLuminance: 0.2, excludeFromTargets: true };
    const copy = { ...first, id: 'c' };
    const single = planSetToneMatch([excluded, copy, first]);
    expect(single.groups.size).toBe(0);
    expect(single.backdropTarget).toBeNull();
    expect(single.toneReferences).toEqual({ rowCount: 3, captureCount: 1, comparablePeerCount: 1 });
    const peers = planSetToneMatch([excluded, copy, first, { ...first, id: 'unknown', captureIdentity: undefined, subjectLuminance: 0.36 }]);
    expect(peers.groups.get('product')).toMatchObject({ targetLuminance: 0.38, referenceCount: 2 });
    expect(peers.backdropTarget?.referenceCount).toBe(2);
  });

  it('matches the qualified colour corrections and raster bytes in both tone modes', async () => {
    const scenes = [
      makeSyntheticScene({ id: 'front', bgRgb: [232, 232, 232], fgRgb: [148, 148, 148] }),
      makeSyntheticScene({ id: 'side', bgRgb: [236, 228, 214], fgRgb: [122, 117, 108], highlightRgb: [252, 253, 254] }),
      makeSyntheticScene({ id: 'back', bgRgb: [234, 234, 234], fgRgb: [152, 152, 152] }),
    ];
    const samples = scenes.map(scene => ({ ...measureProductToneSample(scene), productGroup: 'item' }));
    const results = [];
    for (const bounds of [{ scope: 'whole-set' } as const, {}]) {
      const plan = planSetToneMatch(samples, bounds);
      const outputs = await Promise.all(scenes.map(async ({ id, width, height, rgba, sweep, subjectAlpha }) => {
        const adjustment = plan.adjustments.get(id)!;
        const data = rgba.slice();
        const luts = buildToneChannelLuts(adjustment);
        if (adjustment.regional) {
          const masks = toneRegionMasks(width, height, sweep, adjustment, subjectAlpha);
          if (masks.subject) blendToneRegion(data, masks.subject, luts);
          if (masks.backdrop && adjustment.backdrop) {
            blendToneRegion(data, masks.backdrop, buildToneChannelLuts(adjustment.backdrop));
          }
        } else {
          applyToneChannelLutsInPlace(data, luts);
        }
        return { adjustment, shader: toneAdjustmentToShaderControls(adjustment), raster: await sha256Bytes(data) };
      }));
      results.push(outputs);
    }
    await expect(digestCanonicalJson(results, AUTOMATION_CORE_BUDGETS.parser)).resolves
      .toBe('39925e2eec0269daa189d83c7f3db9155a0f6b240745acaba862077239ab0c58');
  });

  it('measures a subject-neutral sample as plain data that canonical JSON can hash', () => {
    // Method proofs hash the tone sample; a shared array between two fields is refused as an alias.
    const sample = measureProductToneSample(makeSyntheticScene({ id: 'neutral', bgRgb: [150, 150, 150], fgRgb: [140, 140, 140], withMask: false }));
    expect(sample.neutralSource).toBe('subject-neutral');
    expect(sample.neutralPoint).toEqual(sample.subjectNeutralPoint);
    expect(() => canonicalStableJson(sample, { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 })).not.toThrow();
  });

  it('hashes a grouped tone plan with brightness-only corrections and a photo without backdrop evidence', async () => {
    const scene = (id: string) => makeSyntheticScene({ id, bgRgb: [230, 229, 229], fgRgb: [140, 140, 140] });
    const samples = [
      ...['front', 'side'].map(id => ({ ...measureProductToneSample(scene(id)), productGroup: 'same-product' })),
      measureProductToneSample(makeSyntheticScene({ id: 'no-backdrop', bgRgb: [150, 150, 150], fgRgb: [140, 140, 140], withMask: false })),
    ];
    const { groups, adjustments, ...summary } = planSetToneMatch(samples, { matchWhiteBalance: false });
    expect(groups.size).toBe(1);
    expect(adjustments.get('front')?.backdrop?.wbGains).toEqual([1, 1, 1]);
    const report = { ...summary, groups: Object.fromEntries(groups), adjustments: Object.fromEntries(adjustments) };
    await expect(digestCanonicalJson(report, AUTOMATION_CORE_BUDGETS.parser)).resolves.toMatch(/^[a-f0-9]{64}$/);
    expect(adjustments.get('no-backdrop')).not.toHaveProperty('backdrop');
  });

  it('hashes separate brightness-only backdrop corrections together', async () => {
    const target = { targetLuminance: 0.7, targetNeutralPoint: [1, 1, 1] as const, referenceCount: 2 };
    const front = planBackdropToneCorrection([0.5, 0.5, 0.5], target, { matchWhiteBalance: false });
    const side = planBackdropToneCorrection([0.6, 0.6, 0.6], target, { matchWhiteBalance: false });
    expect(front?.exposureEv).not.toBe(side?.exposureEv);
    await expect(digestCanonicalJson({ front, side }, AUTOMATION_CORE_BUDGETS.parser)).resolves.toMatch(/^[a-f0-9]{64}$/);
  });

  it('matches exposure and neutral point across foreground subjects without clipping highlights', () => {
    const refA = makeSyntheticScene({ id: 'a', bgRgb: [232, 232, 232], fgRgb: [148, 148, 148], highlightRgb: [252, 253, 254] });
    const refB = makeSyntheticScene({ id: 'b', bgRgb: [234, 234, 234], fgRgb: [152, 152, 152], highlightRgb: [250, 251, 254] });
    const darkWarm = makeSyntheticScene({ id: 'dark-warm', bgRgb: [236, 228, 214], fgRgb: [122, 117, 108], highlightRgb: [252, 253, 254] });

    const samples = [refA, refB, darkWarm].map(measureProductToneSample);
    const plan = planSetToneMatch(samples, { scope: 'whole-set' });
    const adj = plan.adjustments.get('dark-warm')!;
    expect(adj.exposureEv).toBeGreaterThan(0.15);
    expect(adj.wbGains[2]).toBeGreaterThan(adj.wbGains[0]);

    const luts = buildToneChannelLuts(adj);
    const toned = darkWarm.rgba.slice();
    applyToneChannelLutsInPlace(toned, luts);
    const hiIdx = (54 * darkWarm.width + 80) * 4;
    expect(toned[hiIdx]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 1]).toBeLessThanOrEqual(254);
    expect(toned[hiIdx + 2]).toBeLessThanOrEqual(254);
  });

  it('supports brightness-only whole-frame matching and maps adjustments to non-destructive shader controls', () => {
    const bright = measureProductToneSample(makeSyntheticScene({ id: 'bright', bgRgb: [160, 145, 130], fgRgb: [165, 150, 135], withMask: false }));
    const mid = measureProductToneSample(makeSyntheticScene({ id: 'mid', bgRgb: [155, 145, 135], fgRgb: [160, 150, 140], withMask: false }));
    const dim = measureProductToneSample(makeSyntheticScene({ id: 'dim', bgRgb: [110, 100, 90], fgRgb: [115, 105, 95], withMask: false }));

    const brightnessOnly = planSetToneMatch([bright, mid, dim], { scope: 'whole-set', matchWhiteBalance: false });
    const dimAdj = brightnessOnly.adjustments.get('dim')!;
    expect(dimAdj.exposureEv).toBeGreaterThan(0.2);
    expect(dimAdj.wbGains).toEqual([1, 1, 1]);

    const controls = toneAdjustmentToShaderControls({ exposureEv: 0.32, wbGains: [1.06, 1.0, 0.94] });
    expect(controls.exposureMilliEv).toBe(320);
    expect(controls.temperaturePermille).toBeGreaterThan(70);
    expect(Math.abs(controls.tintPermille)).toBeLessThan(20);
  });

  it('keeps unrelated dark and pale products while aligning the measured backdrops', () => {
    const shoe = makeSyntheticScene({ id: 'shoe', bgRgb: [221, 211, 205], fgRgb: [34, 31, 29] });
    const bottle = makeSyntheticScene({ id: 'bottle', bgRgb: [232, 231, 233], fgRgb: [185, 188, 194] });
    const clipped = makeSyntheticScene({ id: 'clipped', bgRgb: [255, 255, 255], fgRgb: [120, 118, 116] });
    const samples = [shoe, bottle, clipped].map(measureProductToneSample);
    const plan = planSetToneMatch(samples);
    expect(plan.groups.size).toBe(0);
    expect(plan.backdropTarget?.referenceCount).toBe(2);
    for (const item of [shoe, bottle]) {
      const adjustment = plan.adjustments.get(item.id)!;
      expect(adjustment).toMatchObject({ exposureEv: 0, wbGains: [1, 1, 1], notes: [TONE_KEPT_NO_PEERS] });
      expect(adjustment.backdrop?.identity).toBe(false);
      const masks = toneRegionMasks(item.width, item.height, item.sweep, adjustment, item.subjectAlpha);
      const output = item.rgba.slice();
      blendToneRegion(output, masks.backdrop!, buildToneChannelLuts(adjustment.backdrop!));
      const subjectPixel = (80 * item.width + 80) * 4;
      expect(output.slice(subjectPixel, subjectPixel + 4)).toEqual(item.rgba.slice(subjectPixel, subjectPixel + 4));
      expect(output.slice(0, 3)).not.toEqual(item.rgba.slice(0, 3));
    }
    expect(plan.adjustments.get('clipped')).toMatchObject({ identity: true, notes: [TONE_KEPT_NO_PEERS, CLIPPED_BACKDROP] });
    expect(plan.adjustments.get('clipped')?.backdrop).toBeUndefined();
  });

  it('pairs SKU views and uses only their own subject neutrals for the subject target', () => {
    const samples = [
      makeSyntheticScene({ id: 'ABC123_1.jpg', bgRgb: [255, 255, 255], fgRgb: [129, 126, 124] }),
      makeSyntheticScene({ id: 'abc123_2.jpeg', bgRgb: [255, 255, 255], fgRgb: [151, 152, 155] }),
      makeSyntheticScene({ id: 'bottle.jpg', bgRgb: [255, 255, 255], fgRgb: [192, 190, 185] }),
    ].map(scene => ({ ...measureProductToneSample(scene), productGroup: productToneGroup(scene.id) }));
    const plan = planSetToneMatch(samples);
    expect(plan.groups.get('sku:abc123')?.referenceCount).toBe(2);
    expect(plan.backdropTarget).toBeNull();
    expect(plan.adjustments.get(samples[0]!.id)!.exposureEv).toBeGreaterThan(0);
    expect(plan.adjustments.get(samples[1]!.id)!.exposureEv).toBeLessThan(0);
    expect(plan.adjustments.get(samples[0]!.id)!.wbGains[2]).toBeGreaterThan(1);
    expect(plan.adjustments.get(samples[2]!.id)?.identity).toBe(true);
    expect(productToneGroup('shoes/side.jpg')).toBe(productToneGroup('shoes/detail.jpg'));
    expect(productToneGroup('inputs/ABC123_1.jpg')).toBe('sku:abc123');
    expect(productToneGroup('IMG_012.jpg')).toBeNull();
  });
});
