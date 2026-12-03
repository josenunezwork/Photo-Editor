import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson, sha256Bytes } from '@/lib/automation/core/digest';
import { estimateStudioSweepField, type StudioSweepField } from './plainBackgroundCutout';
import { linearLuma709, percentileSorted, SRGB8_TO_LINEAR } from './color';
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
  TONE_KEPT_FOLDER_UNVERIFIED,
  TONE_KEPT_NO_PEERS,
  toneAdjustmentToShaderControls,
} from './toneMatch';
import type { ToneSamplingPass } from './toneSampling';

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

function folderToneSample(id: string, foreground: number, background = 255) {
  const scene = makeSyntheticScene({ id, bgRgb: [background, background, background], fgRgb: [foreground, foreground, foreground] });
  return { ...measureProductToneSample(scene), productGroup: productToneGroup(id) };
}

describe('shared set tone matching', () => {
  it('keeps subject tone for an unverified clipped-white folder and records why', () => {
    const scenes = [85, 104, 155, 166].map((foreground, i) => {
      const cast = i % 2 === 0 ? 2 : -2;
      return makeSyntheticScene({
        id: `lockers/${i}.jpg`, bgRgb: [255, 255, 255], fgRgb: [foreground + cast, foreground, foreground - cast],
        highlightRgb: [222, 218, 212],
      });
    });
    const samples = scenes.map(scene => ({ ...measureProductToneSample(scene), productGroup: productToneGroup(scene.id) }));
    const skuControl = planSetToneMatch(samples.map(sample => ({ ...sample, productGroup: 'sku:abc123' })));
    expect(skuControl.adjustments.get(scenes[0]!.id)?.wbGains).not.toEqual([1, 1, 1]);
    const abstained: string[] = [];
    const bounds = { onFolderAbstain: (group: string) => abstained.push(group) };
    const plan = planSetToneMatch(samples, bounds);
    expect(plan.groups.get('folder:lockers')?.referenceCount).toBe(4);
    expect(plan.backdropTarget).toBeNull();
    for (const { id, width, height, sweep, subjectAlpha } of scenes) {
      const adjustment = plan.adjustments.get(id)!;
      expect(adjustment).toMatchObject({
        exposureEv: 0, wbGains: [1, 1, 1], identity: true, notes: [TONE_KEPT_FOLDER_UNVERIFIED, CLIPPED_BACKDROP],
      });
      expect(adjustment.backdrop).toBeUndefined();
      expect(toneRegionMasks(width, height, sweep, adjustment, subjectAlpha)).toEqual({ subject: null, backdrop: null });
      expect(toneAdjustmentToShaderControls(adjustment)).toEqual({ exposureMilliEv: 0, temperaturePermille: 0, tintPermille: 0 });
    }
    expect(abstained).toEqual(['folder:lockers']);
  });

  it('keeps exposure matching for SKU views, comparable views and unclipped folders', () => {
    const samples = [
      folderToneSample('lockers/abc123_1.jpg', 104), folderToneSample('lockers/abc123_2.jpg', 166),
      ...[104, 166].map((foreground, i) => ({ ...folderToneSample(`labelled/${i}.jpg`, foreground), comparableView: 'front/matte' })),
      folderToneSample('studio/1.jpg', 165, 228), folderToneSample('studio/2.jpg', 110, 202),
    ];
    const abstained: string[] = [];
    const bounds = { onFolderAbstain: (group: string) => abstained.push(group) };
    const plan = planSetToneMatch(samples, bounds);
    expect(plan.groups.size).toBe(3);
    for (const adjustment of plan.adjustments.values()) {
      expect(Math.abs(adjustment.exposureEv)).toBeGreaterThanOrEqual(0.15);
      expect(adjustment.notes).not.toContain(TONE_KEPT_FOLDER_UNVERIFIED);
    }
    expect(abstained).toEqual([]);
  });

  it('checks every folder member for backdrop evidence and keeps singletons on the no-peer path', () => {
    const samples = [85, 166].map((foreground, i) => folderToneSample(`lockers/${i}.jpg`, foreground));
    const evidence = { ...folderToneSample('lockers/3.jpg', 148, 228), subjectMeasured: false };
    const abstained: string[] = [];
    const bounds = { onFolderAbstain: (group: string) => abstained.push(group) };
    expect(evidence.neutralSource).toBe('backdrop');
    const withEvidence = planSetToneMatch([...samples, evidence], bounds);
    expect(withEvidence.adjustments.get(samples[0]!.id)?.exposureEv).toBe(0.45);
    const singleton = planSetToneMatch(samples.slice(0, 1), bounds);
    expect(singleton.adjustments.get(samples[0]!.id)?.notes).toEqual([TONE_KEPT_NO_PEERS, CLIPPED_BACKDROP]);
    expect(abstained).toEqual([]);
  });

  it('matches the qualified whole-set plan for the same clipped-white photos', async () => {
    const samples = [85, 104, 155, 166].map((foreground, i) => folderToneSample(`lockers/${i}.jpg`, foreground));
    const abstained: string[] = [];
    const bounds = { scope: 'whole-set' as const, onFolderAbstain: (group: string) => abstained.push(group) };
    const { groups, adjustments, ...summary } = planSetToneMatch(samples, bounds);
    expect(abstained).toEqual([]);
    await expect(digestCanonicalJson({ ...summary, groups: [...groups], adjustments: [...adjustments] }, AUTOMATION_CORE_BUDGETS.parser))
      .resolves.toBe('fb48eef036c801f53f47c56808947455eb204d1fd607fe4a0b6f027a52454886');
  });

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

  it.each([
    [1000, 1000, 'vertical'], [1024, 1024, 'vertical'], [2048, 2048, 'vertical'],
    [1023, 1024, 'horizontal'], [1023, 1024, 'diagonal'], [1024, 1023, 'diagonal'],
  ] as const)('matches the eligible histogram across translated %i × %i %s patterns', (width, height, axis) => {
    const medians: (number | null)[] = [];
    for (const phase of [0, 1]) {
      const rgba = new Uint8Array(width * height * 4);
      const counts = [0, 0];
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
        const band = axis === 'vertical' ? x : axis === 'horizontal' ? y : x + y;
        const tone = (band + phase) % 2;
        const code = tone === 0 ? 92 : 164;
        rgba.fill(code, 4 * i, 4 * i + 3);
        rgba[4 * i + 3] = 255;
        counts[tone]++;
      }
      const grey = [92, 164].map(code => SRGB8_TO_LINEAR[code]!);
      const valueAtRank = (rank: number) => grey[rank < counts[0]! ? 0 : 1]!;
      const count = width * height;
      const luma = (rank: number) => {
        const value = valueAtRank(rank);
        return linearLuma709(value, value, value);
      };
      const passes: ToneSamplingPass[] = [];
      const sample = measureProductToneSample({ id: 'periodic', width, height, rgba, onSampling: (_, pass) => passes.push(pass) });
      expect(passes).toEqual(['full']);
      expect(sample.subjectLuminance).toBeCloseTo((luma(Math.floor((count - 1) / 2)) + luma(Math.floor(count / 2))) / 2, 12);
      expect(sample.p99ChannelLinear).toBe(valueAtRank(Math.ceil(0.99 * count) - 1));
      medians.push(sample.subjectLuminance);
    }
    expect(medians[0]).toBe(medians[1]);
  });

  it('finds a sparse highlight phase even when the legacy median is correct', () => {
    const width = 1024, height = 256;
    const count = width * height;
    for (const phase of [0, 1]) {
      const rgba = new Uint8Array(count * 4);
      for (let i = 0; i < count; i++) {
        const code = (i + phase) % 32 === 0 ? 255 : 120;
        rgba.fill(code, i * 4, i * 4 + 3);
        rgba[i * 4 + 3] = 255;
      }
      const ranks = new Float64Array(count).fill(SRGB8_TO_LINEAR[120]!);
      ranks.fill(1, count - count / 32);
      const passes: ToneSamplingPass[] = [];
      const sample = measureProductToneSample({ id: 'highlights', width, height, rgba, onSampling: (_, pass) => passes.push(pass) });
      expect(sample.subjectLuminance).toBeCloseTo(SRGB8_TO_LINEAR[120]!, 12);
      expect(sample.p99ChannelLinear).toBe(percentileSorted(ranks, 0.99));
      expect(passes).toEqual([phase === 0 ? 'legacy' : 'stratified']);
    }
  });

  it('keeps white balance at identity when shifted highlights expose a tiny neutral patch', () => {
    const width = 1024, height = 512;
    for (const phase of [0, 1]) {
      const rgba = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        rgba.set((i + phase) % 16 === 0 ? [255, 255, 255, 255] : [180, 50, 45, 255], i * 4);
      }
      for (let y = 301; y < 309; y++) for (let x = 301 + phase; x < 309 + phase; x++) {
        rgba.set([125, 120, 118, 255], (y * width + x) * 4);
      }
      const passes: ToneSamplingPass[] = [];
      const sample = measureProductToneSample({ id: 'sparse-neutral', width, height, rgba,
        onSampling: (_, pass) => passes.push(pass) });
      expect.soft(sample.neutralSource).toBe('identity');
      expect.soft(sample.neutralPoint).toEqual([1, 1, 1]);
      expect(sample.p99ChannelLinear).toBe(1);
      expect(passes).toEqual([phase === 0 ? 'legacy' : 'stratified']);
    }
  });

  it('uses the same matte, glass and clipping rules on the full fallback, including neutral evidence', async () => {
    const width = 1024, height = 512;
    const scene = makeSyntheticScene({ id: 'sweep', bgRgb: [220, 220, 220], fgRgb: [92, 94, 96] });
    expect(scene.sweep).not.toBeNull();
    const product = [[92, 94, 96], [164, 162, 160]] as const;
    for (const phase of [0, 1]) {
      const rgba = new Uint8Array(width * height * 4);
      const subjectAlpha = new Uint8Array(width * height);
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
        const inProduct = x >= 128 && x < 896 && y >= 64 && y < 448;
        const row = y % 8;
        const rgb = !inProduct ? [200, 200, 200] : row === 2 ? [207, 207, 207] : row === 3 ? [255, 0, 255]
          : row === 4 ? [0, 0, 0] : row === 5 ? [255, 255, 255] : product[(x + phase) % 2]!;
        rgba.set(rgb, i * 4);
        subjectAlpha[i] = rgba[i * 4 + 3] = !inProduct ? 0 : row === 3 ? 180 : 255;
      }
      const original = await Promise.all([sha256Bytes(rgba), sha256Bytes(subjectAlpha)]);
      const passes: string[] = [];
      const sample = measureProductToneSample({ id: 'mixed', width, height, rgba, subjectAlpha, sweep: scene.sweep,
        onSampling: (surface, pass) => passes.push(`${surface}:${pass}`) });
      const eligible = product.map(rgb => rgb.map(code => SRGB8_TO_LINEAR[code]!) as [number, number, number]);
      const normalized = eligible.map(rgb => {
        const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
        return rgb.map(channel => channel / mean);
      });
      expect(passes).toEqual(['subject:full', 'backdrop:legacy']);
      expect(sample.sampledPixels).toBe(768 * 384 * 6 / 8);
      expect(sample.subjectLuminance).toBeCloseTo((linearLuma709(...eligible[0]!) + linearLuma709(...eligible[1]!)) / 2, 12);
      expect(sample.p99ChannelLinear).toBe(1);
      expect(sample.neutralSource).toBe('backdrop');
      for (let channel = 0; channel < 3; channel++) {
        expect(sample.subjectNeutralPoint?.[channel]).toBeCloseTo((normalized[0]![channel]! + normalized[1]![channel]!) / 2, 12);
      }
      expect(await Promise.all([sha256Bytes(rgba), sha256Bytes(subjectAlpha)])).toEqual(original);
    }
  });

  it('measures backdrop white point only on clean sweep phases and retains a clipped-sweep warning', () => {
    const width = 1024, height = 64;
    const xPhase = Int32Array.from({ length: width }, (_, x) => x % 2);
    const sweep: StudioSweepField = {
      width, height, borderRgb: [241, 239, 237], fieldRms: 0, noiseSigma: 0, sweepThreshold: 10,
      gw: 2, gh: 1, grid: Float64Array.of(250, 248, 246, 232, 230, 228),
      x0T: xPhase, x1T: xPhase, fxT: new Float64Array(width),
      y0T: new Int32Array(height), y1T: new Int32Array(height), fyT: new Float64Array(height),
      cleanSweep: Uint8Array.from({ length: width * height }, (_, i) => Number(Math.floor(i / width) % 3 !== 0)),
      sweepShadow: new Uint8Array(width * height),
    };
    const input = { id: 'paper', width: 1, height: 1, rgba: new Uint8Array(4) };
    for (const grid of [sweep.grid, Float64Array.from(sweep.grid).reverse()]) {
      const passes: string[] = [];
      const sample = measureProductToneSample({ ...input, sweep: { ...sweep, grid },
        onSampling: (surface, pass) => passes.push(`${surface}:${pass}`) });
      expect(passes).toEqual(['subject:legacy', 'backdrop:full']);
      const median = grid === sweep.grid ? [241, 239, 237] : [237, 239, 241];
      expect(sample.backdropRgb).toEqual(median.map(code => SRGB8_TO_LINEAR[code]));
    }
    const clipped = measureProductToneSample({ ...input, sweep: { ...sweep, grid: new Float64Array(6).fill(254) } });
    expect(clipped.clippedBackdrop).toBe(true);
    expect(clipped.neutralSource).toBe('identity');
  });

  it('matches lighting inside a view and finish while sharing paper across the entire batch', () => {
    const setup = [
      ['front-light', 'front/matte', 178, 238],
      ['front-dark', 'front/matte', 158, 222],
      ['rear-light', 'rear/matte', 99, 232],
      ['rear-dark', 'rear/matte', 88, 226],
      ['open-light', 'open/matte', 121, 229],
      ['open-dark', 'open/matte', 112, 234],
      ['closed-light', 'closed/matte', 154, 230],
      ['closed-dark', 'closed/matte', 140, 233],
      ['front-gloss', 'front/gloss', 205, 220],
      ['unlabelled', undefined, 130, 218],
    ] as const;
    const samples = setup.map(([id, comparableView, fg, bg]) => ({
      ...measureProductToneSample({ ...makeSyntheticScene({ id, bgRgb: [bg, bg, bg], fgRgb: [fg, fg, fg] }), comparableView }),
      productGroup: 'product', captureIdentity: id,
    }));
    const legacy = planSetToneMatch(samples.map(({ comparableView: _view, ...sample }) => sample));
    const plan = planSetToneMatch(samples);
    expect(plan.groups.size).toBe(4);
    const adjusted = samples.map(sample => sample.subjectLuminance! * 2 ** plan.adjustments.get(sample.id)!.exposureEv);
    for (const index of [0, 2, 4, 6]) {
      expect(Math.abs(Math.log2(adjusted[index]! / adjusted[index + 1]!))).toBeLessThan(0.001);
      expect(plan.adjustments.get(samples[index]!.id)?.identity).toBe(false);
      expect(adjusted[index]).toBeCloseTo((samples[index]!.subjectLuminance! + samples[index + 1]!.subjectLuminance!) / 2, 4);
    }
    expect(adjusted[0]! / adjusted[2]!).toBeGreaterThan(2);
    expect(adjusted[6]! / adjusted[4]!).toBeGreaterThan(1.5);
    expect(plan.backdropTarget).toEqual(legacy.backdropTarget);
    for (const sample of samples) {
      expect(plan.adjustments.get(sample.id)?.backdrop).toEqual(legacy.adjustments.get(sample.id)?.backdrop);
    }
    for (const id of ['front-gloss', 'unlabelled']) {
      expect(plan.adjustments.get(id)).toMatchObject({ identity: true, notes: [TONE_KEPT_NO_PEERS], backdrop: { identity: false } });
    }
    const copies = [{ ...samples[0]!, id: 'copy-matte' }, { ...samples[8]!, id: 'copy-gloss' }];
    const repeated = planSetToneMatch([...samples, ...copies]);
    expect(repeated.groups).toEqual(plan.groups);
    expect(repeated.backdropTarget).toEqual(plan.backdropTarget);
    for (const copy of copies) {
      expect(repeated.adjustments.get(copy.id)).toEqual({ ...plan.adjustments.get(copy.captureIdentity), id: copy.id });
    }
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
