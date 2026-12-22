import { MARK_FRAME_REASON } from './consistencyMarks';
import { createHash } from 'node:crypto';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { describe, expect, it } from 'vitest';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { KEEP_TONE_UNSURE_REASON, consistencyBackdropTarget, correct, cutout, findings, measure, setTarget, summarizeMeasurements, validatePolicy, type CutoutCandidate } from './consistency';

const policy = { width: 100, height: 80, margin: 0.1 };
const marketplacePolicy = { width: 1000, height: 1000, margin: 0.075 };
function enlargementPhoto(size: number, height: number) {
  const rgba = new Uint8Array(size * size * 4).fill(255);
  const alpha = new Uint8Array(size * size);
  const top = (size - height) / 2, left = (size - 120) / 2;
  for (let y = Math.floor(top); y < Math.floor(top) + height; y++) {
    for (let x = left; x < left + 120; x++) {
      alpha[y * size + x] = 255;
      rgba.set([70, 85, 100, 255], (y * size + x) * 4);
    }
  }
  const source: DecodedSource = { width: size, height: size, rgba, orientation: 1, format: 'png', alphaInput: false };
  const matte: CutoutCandidate = { alpha, foreground: rgba, route: 'rendered-output-matte', reasons: [], usable: true };
  return { source, matte };
}
const rgbaHash = (rgba: Uint8Array) => createHash('sha256').update(rgba).digest('hex');

describe('catalogue Fix enlargement', () => {
  it('withholds size above the marketplace enlargement ceiling but still renders the candidate', () => {
    const { source, matte } = enlargementPhoto(320, 300);
    const inputHash = rgbaHash(source.rgba), matteHash = rgbaHash(matte.alpha);
    const result = correct(source, setTarget([]), marketplacePolicy, matte);
    const reason = 'Source too small: 2.83x enlargement exceeds 2.00x (needs-clean-source)';
    expect(result.operations.transform.scale).toBeCloseTo(850 / 300);
    expect(result.image?.size).toEqual({ width: 1000, height: 1000 });
    expect.soft(rgbaHash(result.image!.rgba)).toBe('2991cd33e7cea855772c8a8f5576294b64c7aff9c610fa7939af810f70d51164');
    expect(rgbaHash(source.rgba)).toBe(inputHash);
    expect(rgbaHash(matte.alpha)).toBe(matteHash);
    expect.soft(result.grades.size).toEqual({ confidence: 'high', applied: false, reason });
    expect.soft(result.withheld).toContain(reason);
    expect(result.operations).toMatchObject({ enlargement: result.operations.transform.scale });
  });

  it('records an allowed enlargement without changing RGBA', () => {
    const { source, matte } = enlargementPhoto(1000, 544);
    const result = correct(source, setTarget([]), marketplacePolicy, matte);
    expect(result.operations.transform.scale).toBeCloseTo(1.5625, 12);
    expect(result.grades.size.applied).toBe(true);
    expect(result.withheld.join(' ')).not.toContain('needs-clean-source');
    expect.soft(rgbaHash(result.image!.rgba)).toBe('a86983065ecb3db9051dbe5ab63e09d550f78e5c12d131517b70cd1055bf79a9');
    expect(result.operations).toMatchObject({ enlargement: result.operations.transform.scale });
  });

  it('uses an exclusive enlargement ceiling before rounding the scale for display', () => {
    const { source, matte } = enlargementPhoto(1000, 425);
    const target = setTarget([]);
    const exact = correct(source, target, marketplacePolicy, matte);
    const above = correct(source, target, { ...marketplacePolicy, width: 1001, height: 1001 }, matte);
    expect(exact.operations.transform.scale).toBe(2);
    expect(exact.grades.size.applied).toBe(true);
    expect(above.operations.transform.scale).toBeGreaterThan(2);
    expect(above.grades.size).toMatchObject({ applied: false, reason: 'Source too small: 2.00x enlargement exceeds 2.00x (needs-clean-source)' });
  });
});

function photo(background = [250, 244, 240], colour = [100, 60, 40], x0 = 15): DecodedSource {
  const width = 100, height = 80, rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([...background, 255], i * 4);
  for (let y = 20; y < 60; y++) for (let x = x0; x < x0 + 30; x++) rgba.set([...colour, 255], (y * width + x) * 4);
  return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
}
describe('catalogue source consistency and correction', () => {
  it('reports why clipped folder exposure is withheld and keeps product detail at identity', () => {
    const white = [255, 255, 255], source = photo(white, [88, 85, 80]);
    for (let x = 37; x < 45; x++) {
      source.rgba.set([190, 188, 184, 255], (39 * source.width + x) * 4);
      source.rgba.set([55, 53, 51, 255], (40 * source.width + x) * 4);
    }
    const items = [measure(source), measure(photo(white, [166, 169, 173]))];
    const baseline = setTarget(items);
    const options = { exposureEvidence: 'required' } as const;
    const target = setTarget(items, 'product-groups', options);
    expect(baseline).toEqual({
      exposure: (items[0]!.exposure! + items[1]!.exposure!) / 2,
      images: 2, whiteBalance: null, frameExposure: null, frameImages: 0, scope: 'product-groups',
    });
    expect(Math.abs(correct(source, baseline, policy).operations.exposureEv)).toBe(0.5);
    expect(target).toEqual({ ...baseline, exposure: null, exposureReason: TONE_KEPT_FOLDER_UNVERIFIED });
    expect(findings(items[0]!, target, policy)).toContainEqual(expect.objectContaining({ metric: 'exposure-unmeasurable', reason: TONE_KEPT_FOLDER_UNVERIFIED }));
    const fixed = correct(source, target, policy);
    expect(fixed.operations.exposureEv).toBe(0);
    expect(fixed.grades.exposure).toEqual({ applied: false, confidence: 'unavailable', reason: TONE_KEPT_FOLDER_UNVERIFIED });
    expect(fixed.withheld).toContain(TONE_KEPT_FOLDER_UNVERIFIED);
    expect(fixed.image?.rgba).toEqual(correct(source, { ...baseline, exposure: null }, policy).image?.rgba);
  });

  it('reserves the folder reason for all-clipped product groups with multiple subject measurements', () => {
    const white = [255, 255, 255];
    const a = measure(photo(white, [85, 85, 85]));
    const b = measure(photo(white, [166, 166, 166]));
    const neutral = measure(photo([228, 228, 228], [150, 150, 150]));
    const options = { exposureEvidence: 'required' } as const;
    for (const items of [[a, neutral], [a, b, { ...neutral, exposure: null }], [a]]) {
      expect(setTarget(items, 'product-groups', options)).toEqual(setTarget(items));
    }
    expect(setTarget([a, b], 'whole-set', options)).toEqual(setTarget([a, b], 'whole-set'));
  });

  it('requires unclipped subject or neutral evidence even when a folder contains a textured frame', () => {
    const clipped = [85, 125, 166].map(value => measure(photo([255, 255, 255], [value, value, value])));
    const neutral = measure(photo([228, 228, 228], [150, 150, 150]));
    const textured = { ...neutral, clippedBackdrop: false, neutralReference: false, whiteBalance: null, exposureBasis: 'frame' } as const;
    const mixed = [...clipped, textured];
    const options = { exposureEvidence: 'required' } as const;
    expect(setTarget(mixed, 'product-groups', options)).toMatchObject({
      exposure: null, exposureReason: TONE_KEPT_FOLDER_UNVERIFIED, frameImages: 1, images: 3,
    });
    expect(setTarget([...mixed, neutral], 'product-groups', options)).toEqual(setTarget([...mixed, neutral]));
    const subject = { ...neutral, neutralReference: false, whiteBalance: null };
    expect(setTarget([...mixed, subject], 'product-groups', options)).toEqual(setTarget([...mixed, subject]));
  });

  it('measures the same masked exposure across phases while retaining the legacy correction policy', () => {
    const width = 1024, height = 256;
    for (const phase of [0, 1]) {
      const rgba = new Uint8Array(width * height * 4);
      const alpha = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const subject = x >= 40 && x < 984 && y >= 24 && y < 232;
        const code = subject ? ((x + phase) % 2 === 0 ? 92 : 164) : 245;
        rgba.fill(code, 4 * i, 4 * i + 3);
        alpha[i] = rgba[4 * i + 3] = subject ? 255 : 0;
      }
      const source = { ...photo(), width, height, rgba, alphaInput: true };
      const result = measure(source, { ...cutout(source), alpha });
      expect(result.exposureBasis).toBe('subject');
      expect(result.whiteBalance).toBeNull();
      expect(result.exposure).toBeCloseTo(Math.log2((SRGB8_TO_LINEAR[92]! + SRGB8_TO_LINEAR[164]!) / 2), 12);
    }
  });

  it('measures background, cutout margins, aspect, size, neutral cast and relative exposure with numbers', () => {
    const a = measure(photo()), b = measure(photo([255, 255, 255], [150, 90, 60], 35));
    expect(a.background.rgb).toEqual([250, 244, 240]);
    expect(a.background.rms).toBe(0);
    expect(a.subject?.margins).toEqual([0.15, 0.25, 0.55, 0.25]);
    expect(a.whiteBalance?.[0]).toBeGreaterThan(0);
    expect(a.exposure).toBeLessThan(b.exposure!);
    const target = setTarget([a, b]);
    expect(summarizeMeasurements([a, b])).toMatchObject({ measuredImages: 2, backgroundRgbMedian: [252.5, 249.5, 247.5], aspectRange: [1.25, 1.25], pixelSizes: ['100x80'] });
    const flags = findings(a, target, policy);
    for (const metric of ['background-colour', 'subject-fill', 'subject-position', 'neutral-cast', 'exposure-against-set']) expect(flags.map(f => f.metric)).toContain(metric);
    expect(flags.every(f => Object.hasOwn(f, 'measured') && Object.hasOwn(f, 'tolerance'))).toBe(true);
  });
  it('makes exact white, centred fixed-size candidates and bounded linear tone operations deterministically', () => {
    const source = photo(), m = measure(source), target = { ...setTarget([m, m]), whiteBalance: [0, 0], exposure: m.exposure! + 1 };
    const a = correct(source, target, policy), b = correct(source, target, policy);
    expect(a.image?.rgba).toEqual(b.image?.rgba);
    expect(a.image?.size).toEqual({ width: 100, height: 80 });
    expect(a.operations?.exposureEv).toBe(0.5);
    expect(a.withheld).toContain('Exposure match limited to 0.5 EV');
    expect(a.operations?.whiteBalanceLinearGains[0]).toBeLessThan(1);
    expect(a.operations?.whiteBalanceLinearGains[2]).toBeGreaterThan(1);
    const after = measure({ ...source, rgba: a.image!.rgba }, { alpha: Uint8Array.from(a.image!.alpha, v => Math.round(v * 255)), foreground: a.image!.rgba, route: 'rendered-output-matte', reasons: [], usable: true });
    expect(after.background.rgb).toEqual([255, 255, 255]);
    expect(after.subject?.centre[0]).toBeCloseTo(0.5, 1);
    expect(after.subject?.centre[1]).toBeCloseTo(0.5, 1);
    expect(after.subject?.fill).toBeCloseTo(0.8, 1);
  });
  it('keeps pale product detail and uses source alpha without inferring white balance from product colour', () => {
    const source = photo([255, 255, 255]);
    for (let y = 30; y < 45; y++) for (let x = 20; x < 35; x++) source.rgba.set([255, 255, 255, 255], (y * 100 + x) * 4);
    const result = correct(source, setTarget([measure(source)]), policy);
    expect(result.image).not.toBeNull();
    expect(result.operations?.sourceBox.width).toBe(30);
    const alpha = photo();
    for (let y = 0; y < 80; y++) for (let x = 0; x < 100; x++) if (x < 15 || x >= 45 || y < 20 || y >= 60) alpha.rgba[(y * 100 + x) * 4 + 3] = 0;
    const m = measure({ ...alpha, alphaInput: true });
    expect(m.separation).toBe('source-alpha'); expect(m.whiteBalance).toBeNull();
  });
  it('preserves uncertain edges while correcting bounds, tone and size, and rejects unbounded allocations', () => {
    const shadow = photo([255, 255, 255]);
    for (let y = 60; y < 66; y++) for (let x = 15; x < 45; x++) shadow.rgba.set([230, 230, 230, 255], (y * 100 + x) * 4);
    const matte = { ...cutout(photo()), usable: false, boundsUsable: true };
    const m = measure(shadow, matte);
    const partial = correct(shadow, setTarget([m, m]), policy, { ...matte, usable: false, boundsUsable: true }, m);
    expect(partial.image).not.toBeNull();
    expect(partial.status).toBe('corrected-partly');
    expect(partial.grades.background.applied).toBe(false);
    expect(partial.grades.framing.confidence).toBe('medium');
    expect(partial.grades.whiteBalance.applied).toBe(false);
    expect(partial.grades.exposure.applied).toBe(true);
    expect(partial.operations.background).toBe('source-preserved');
    const source = photo(); source.rgba.fill(255);
    const result = correct(source, { exposure: null, whiteBalance: null, images: 0 }, policy);
    expect(result.image).not.toBeNull(); expect(result.operations.mode).toBe('tone-and-size-only'); expect(result.withheld.length).toBeGreaterThan(0);
    expect(() => validatePolicy({ width: 5000, height: 5000, margin: 0.1 })).toThrow();
    expect(() => validatePolicy({ width: 100, height: 100, margin: NaN })).toThrow();
  });
  it('handles lifestyle photographs as tone and size only, with a separate frame exposure target', () => {
    const source = photo();
    for (let i = 0; i < source.width * source.height; i++) source.rgba.set(i % 2 ? [130, 100, 50, 255] : [40, 100, 150, 255], i * 4);
    const m = measure(source), target = setTarget([m, m], 'whole-set');
    expect(m.subject).toBeNull();
    expect(m.exposureBasis).toBe('frame');
    expect(target.images).toBe(0);
    const result = correct(source, { ...target, frameExposure: m.exposure! + 1 }, policy);
    expect(result.operations.mode).toBe('tone-and-size-only');
    expect(result.operations.exposureEv).toBe(0.25);
    expect(result.grades.exposure.confidence).toBe('low');
    expect(result.grades.whiteBalance.applied).toBe(false);
    expect(result.image!.size).toEqual({ width: 100, height: 80 });
    expect(result.image!.rgba).toEqual(correct(source, { ...target, frameExposure: m.exposure! + 1 }, policy).image!.rgba);
  });
  it('keeps singleton subject tone and measures a shared backdrop independently', () => {
    const a = photo([230, 218, 213], [34, 31, 30]), b = photo([240, 239, 238], [175, 180, 184]);
    const ma = measure(a), mb = measure(b);
    const backdrop = consistencyBackdropTarget([ma, mb]);
    expect(backdrop?.referenceCount).toBe(2);
    const solo = setTarget([ma]);
    expect(solo).toMatchObject({ exposure: null, whiteBalance: null, images: 1 });
    expect(findings(ma, solo, policy)).toContainEqual(expect.objectContaining({ reason: 'tone kept: no comparable photos' }));
    expect(correct(a, solo, policy, cutout(a), ma, backdrop).operations?.exposureEv).toBe(0);
    expect(setTarget([ma, mb]).exposure).not.toBeNull();
  });
  it('skips fully transparent inputs with an exact reason', () => {
    const source = photo(); source.rgba.fill(0);
    const result = correct({ ...source, alphaInput: true }, { exposure: null, whiteBalance: null, images: 0 }, policy);
    expect(result.status).toBe('skipped');
    expect(result.image).toBeNull();
    expect(result.withheld).toContain('No visible pixels in source alpha');
    expect(Object.values(result.grades).every(grade => !grade.applied)).toBe(true);
  });

  it('reuses conservative enclosed-background recovery without erasing rectangular pale labels', () => {
    const source = photo([255, 255, 255]);
    for (let y = 20; y < 60; y++) for (let x = 15; x < 45; x++) {
      if ((x - 30) ** 2 + (y - 40) ** 2 < 64) source.rgba.set([255, 255, 255, 255], (y * 100 + x) * 4);
    }
    const matte = cutout(source);
    expect(matte.usable).toBe(true);
    expect(matte.alpha[40 * 100 + 30]).toBe(0);
    const label = photo([255, 255, 255]);
    for (let y = 30; y < 45; y++) for (let x = 20; x < 35; x++) label.rgba.set([255, 255, 255, 255], (y * 100 + x) * 4);
    expect(cutout(label).alpha[35 * 100 + 25]).toBe(255);
  });

  it('does not turn a retained white backdrop grey when partially lowering product exposure', () => {
    const source = photo([255, 255, 255]);
    const matte = { ...cutout(source), usable: false, boundsUsable: true };
    const m = measure(source, matte);
    const result = correct(source, { ...setTarget([m, m]), exposure: m.exposure! - 0.5 }, policy, matte, m);
    expect(result.operations.exposureEv).toBe(-0.5);
    expect(result.operations.exposureBackgroundProtection).toMatchObject({ unchangedDistance: 12, fullCorrectionDistance: 48 });
    expect([...result.image!.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(result.image!.rgba[(40 * 100 + 50) * 4]).toBeLessThan(100);
  });

  it('pads uncertain plain-background frames with their measured background instead of white bars', () => {
    const source = photo([240, 238, 236]);
    const matte = { ...cutout(source), usable: false, boundsUsable: false };
    const m = measure(source, matte);
    const result = correct(source, setTarget([m, m]), { ...policy, width: 100, height: 100 }, matte, m);
    expect(result.operations.paddingRgb).toEqual([240, 238, 236]);
    expect([...result.image!.rgba.slice(0, 4)]).toEqual([240, 238, 236, 255]);
    expect(result.grades.framing.applied).toBe(false);
  });

  it('preserves white highlights when a textured border cannot supply a plain reference', () => {
    const source = photo();
    for (let i = 0; i < source.width * source.height; i++) source.rgba.set(i % 2 ? [130, 100, 50, 255] : [40, 100, 150, 255], i * 4);
    for (let y = 30; y < 50; y++) for (let x = 40; x < 60; x++) source.rgba.set([255, 255, 255, 255], (y * 100 + x) * 4);
    const m = measure(source);
    const result = correct(source, { ...setTarget([m, m]), frameExposure: m.exposure! - 0.25 }, policy);
    expect(m.neutralReference).toBe(false);
    expect(result.operations.mode).toBe('tone-and-size-only');
    expect(result.operations.exposureEv).toBe(-0.25);
    expect([...result.image!.rgba.slice((40 * 100 + 50) * 4, (40 * 100 + 50) * 4 + 4)]).toEqual([255, 255, 255, 255]);
    expect(result.image!.rgba[0]).toBeLessThan(source.rgba[0]!);
  });

  it('flattens plain and gradient studio sweeps to white while preserving contact shadows and multi-piece subjects', () => {
    const source = photo([242, 240, 236], [90, 55, 40], 20);
    // Add a second product piece and a soft contact shadow under both pieces.
    for (let y = 25; y < 55; y++) for (let x = 58; x < 78; x++) source.rgba.set([90, 55, 40, 255], (y * 100 + x) * 4);
    for (let y = 60; y < 65; y++) for (let x = 20; x < 50; x++) source.rgba.set([220, 218, 214, 255], (y * 100 + x) * 4);
    const matte = cutout(source);
    expect(matte.usable).toBe(false);
    expect(matte.route).toBe('plain-background-field');
    const m = measure(source, matte);
    const result = correct(source, setTarget([m, m]), policy, matte, m);
    expect(result.status).toBe('corrected-fully');
    expect(result.operations.mode).toBe('plain-background');
    expect(result.operations.background).toBe('#ffffff');
    expect(result.operations.backgroundMethod).toBe('shadow-preserving-field');
    expect(result.grades.background).toMatchObject({ applied: true, confidence: 'medium' });
    expect([...result.image!.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    // Verify the contact shadow remains darker than white underneath the placed first piece rather than being erased.
    let darkestShadow = 255;
    for (let y = 60; y < 76; y++) for (let x = 15; x < 45; x++) {
      const r = result.image!.rgba[(y * 100 + x) * 4]!;
      if (r > 180 && r < darkestShadow) darkestShadow = r;
    }
    expect(darkestShadow).toBeLessThan(248);

    // Smooth warm lighting falloff exceeding global border threshold is recognized as a plain sweep and flattened to white.
    const gradient = photo([252, 240, 226], [85, 110, 65], 32);
    for (let y = 0; y < 80; y++) for (let x = 0; x < 100; x++) {
      if (x >= 32 && x < 62 && y >= 20 && y < 60) continue;
      const drop = Math.round((x / 100) * 26 + (y / 80) * 10);
      gradient.rgba.set([254 - drop, 242 - drop, 228 - drop, 255], (y * 100 + x) * 4);
    }
    const gradMatte = cutout(gradient);
    expect(gradMatte.route).toBe('plain-background-field');
    const gradM = measure(gradient, gradMatte);
    const gradFixed = correct(gradient, setTarget([gradM, gradM]), policy, gradMatte, gradM);
    expect(gradFixed.status).toBe('corrected-fully');
    expect([...gradFixed.image!.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...gradFixed.image!.rgba.slice((79 * 100 + 99) * 4, (79 * 100 + 99) * 4 + 4)]).toEqual([255, 255, 255, 255]);
  });

  it('clears an unevenly lit corner of the backdrop and keeps the shadow, a pale label and lettering below the product', () => {
    const size = 400, rgba = new Uint8Array(size * size * 4);
    const put = (x: number, y: number, v: number) => rgba.set([v, v, v, 255], (y * size + x) * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dim = 40 * Math.exp(-(((x - 400) / 70) ** 2) - ((y - 60) / 60) ** 2);
      const shade = y >= 260 ? Math.max(0, 60 - (y - 260) * 1.5) * Math.max(0, 1 - Math.abs(x - 170) / 110) : 0;
      let v = 232 - shade - dim;
      if (x >= 100 && x < 215 && y >= 110 && y < 260) v = x >= 125 && x < 190 && y >= 150 && y < 210 ? 222 : 60;
      if (y >= 380 && y < 388 && x >= 120 && x < 260 && x % 10 < 3) v = 40;
      put(x, y, Math.round(v));
    }
    const source: DecodedSource = { width: size, height: size, rgba, orientation: 1, format: 'png', alphaInput: false };
    const matte = cutout(source), m = measure(source, matte);
    const { image, operations } = correct(source, setTarget([m, m]), { width: size, height: size, margin: 0.17 }, matte, m);
    const at = (x: number, y: number) => {
      const { scale, translateX, translateY } = operations.transform;
      return image!.rgba[(Math.round(y * scale + translateY) * size + Math.round(x * scale + translateX)) * 4]!;
    };
    expect(operations.mode).toBe('plain-background');
    expect(at(370, 60)).toBeGreaterThanOrEqual(253);
    expect(at(395, 100)).toBeGreaterThanOrEqual(253);
    expect(at(157, 180)).toBeLessThan(250);
    expect(at(170, 266)).toBeLessThan(225);
    expect(388 * operations.transform.scale + operations.transform.translateY).toBeLessThanOrEqual(size);
    expect(operations).toHaveProperty('mendedBackdrop');
  });

  it('leaves a pale tinted garment alone while clearing the dark backdrop beside it', () => {
    const size = 400, rgba = new Uint8Array(size * size * 4), smooth = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dim = 40 * Math.exp(-(((x - 360) / 70) ** 2) - ((y - 220) / 80) ** 2);
      // White cloth between dark parts; its right side melts into the darker backdrop.
      const cloth = y >= 180 && y < 300 && x >= 110 ? smooth((290 - x) / 30) : 0;
      const dark = x >= 110 && x < 270 && y >= 90 && y < 350 && (y < 180 || y >= 300);
      rgba.set(dark ? [60, 40, 40, 255] : [Math.round(238 - dim - 16 * cloth), Math.round(239 - dim - 13 * cloth), Math.round(235 - dim - 4 * cloth), 255], (y * size + x) * 4);
    }
    const source: DecodedSource = { width: size, height: size, rgba, orientation: 1, format: 'png', alphaInput: false };
    const matte = cutout(source), m = measure(source, matte);
    const { image, operations } = correct(source, setTarget([m, m]), { width: size, height: size, margin: 0.17 }, matte, m);
    const at = (x: number, y: number) => {
      const { scale, translateX, translateY } = operations.transform;
      return image!.rgba[(Math.round(y * scale + translateY) * size + Math.round(x * scale + translateX)) * 4]!;
    };
    expect(operations).toHaveProperty('mendedBackdrop');
    expect(at(320, 220)).toBeGreaterThanOrEqual(253);
    expect(at(200, 240)).toBeLessThan(248);
  });

  it('keeps a small line of lettering that an exact cutout would erase', () => {
    const size = 400, rgba = new Uint8Array(size * size * 4).fill(250);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const box = x >= 100 && x < 300 && y >= 80 && y < 280, letter = y >= 310 && y < 319 && x >= 110 && x < 290 && (x - 110) % 9 < 3;
      rgba.set(box ? [40 + x % 7 * 3, 90, 150, 255] : letter ? [40, 40, 40, 255] : [250, 250, 250, 255], (y * size + x) * 4);
    }
    const source: DecodedSource = { width: size, height: size, rgba, orientation: 1, format: 'png', alphaInput: false };
    const matte = cutout(source), m = measure(source, matte);
    const { image, operations: { transform } } = correct(source, setTarget([m, m]), { width: size, height: size, margin: 0.1 }, matte, m);
    let ink = 0;
    for (let y = Math.round(308 * transform.scale + transform.translateY); y < 321 * transform.scale + transform.translateY; y++) for (let x = 0; x < size; x++) if (image!.rgba[(y * size + x) * 4]! < 128) ink++;
    expect(ink).toBeGreaterThan(300);
  });

  it('normalizes plain-sweep background while retaining full-frame placement when a subject touches the source border', () => {
    const hanging = photo([232, 230, 236], [40, 35, 35], 44);
    // Extend a chain-like stem to the top frame border so shrinking to margin would sever it in mid-air.
    for (let y = 0; y < 20; y++) for (let x = 48; x < 52; x++) hanging.rgba.set([160, 130, 70, 255], (y * 100 + x) * 4);
    const matte = cutout(hanging);
    const m = measure(hanging, matte);
    const result = correct(hanging, setTarget([m, m]), policy, matte, m);
    expect(result.operations.mode).toBe('plain-background');
    expect(result.grades.background.applied).toBe(true);
    expect(result.grades.framing.applied).toBe(false);
    expect(result.status).toBe('corrected-partly');
    expect(result.withheld).toContain('Full frame retained on normalized white background: subject touches source border');
    // This target gives the subject-bounds layout >2x enlargement but the retained frame only 1.5x.
    const larger = correct(hanging, setTarget([m, m]), { ...policy, width: 150, height: 150 }, matte, m);
    expect(larger.operations.transform.scale).toBe(1.5);
    expect(larger.operations).toMatchObject({ enlargement: 1.5 });
    expect(larger.grades.size.applied).toBe(true);
    expect([...result.image!.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
  });

});


type TestMark = { box: { x: number; y: number; width: number; height: number }; corner: 'bottom-right'; backgroundRgb: readonly [number, number, number]; provenance: 'detached' };
const testMark: TestMark = { box: { x: 470, y: 550, width: 110, height: 30 }, corner: 'bottom-right', backgroundRgb: [255, 255, 255], provenance: 'detached' };
function markedPlate(touch = false) {
  const width = 600, height = 600, rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 180; y < 420; y++) for (let x = 180; x < 420; x++) rgba.set([70, 85, 100, 255], (y * width + x) * 4);
  for (let y = 550; y < 580; y++) for (let x = 470; x < 580; x++) {
    if (y < 555 || y >= 575 || x % 18 < 9) rgba.set([35, 65, 95, 255], (y * width + x) * 4);
  }
  if (touch) for (let y = 419; y <= 550; y++) for (let x = 419; x <= 472; x++) rgba.set([70, 85, 100, 255], (y * width + x) * 4);
  return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false } as DecodedSource;
}
const markedCorrect = correct as (...args: [DecodedSource, ReturnType<typeof setTarget>, typeof policy, ReturnType<typeof cutout>, ReturnType<typeof measure>, undefined, undefined, readonly TestMark[]]) => ReturnType<typeof correct>;
function runMarked(source = markedPlate(), output = { width: 1000, height: 1000, margin: 0.1 }, matte = cutout(source)) {
  const measurement = measure(source, matte), target = setTarget([measurement, measurement]);
  return markedCorrect(source, target, output, matte, measurement, undefined, undefined, [testMark]);
}
const pngHash = (result: ReturnType<typeof correct>) => createHash('sha256').update(encodeRgba8Png({ ...result.image!.size, data: result.image!.rgba })).digest('hex');

describe('native vendor marks in catalogue Fix', () => {
  it('keeps the baseline frame and bytes when product-only framing clips detached side content', () => {
    const source = markedPlate();
    for (let y = 300; y < 304; y++) for (let x = 470; x < 530; x++) {
      if (x % 10 < 5) source.rgba.set([35, 65, 95, 255], (y * 600 + x) * 4);
    }
    const matte = cutout(source), measurement = measure(source, matte);
    const target = setTarget([measurement, measurement]);
    const baseline = correct(source, target, { width: 1000, height: 1000, margin: 0.1 }, matte, measurement);
    const result = runMarked(source, undefined, matte);
    expect(matte.sweep?.rawSubject?.[301 * 600 + 472]).toBe(255);
    expect(matte.sweep?.closedSubject?.[301 * 600 + 472]).toBe(0);
    expect(result.withheld).toContain(MARK_FRAME_REASON);
    expect(result.operations.transform).toEqual(baseline.operations.transform);
    expect(pngHash(result)).toBe(pngHash(baseline));
    expect(result.marks?.[0]).toMatchObject({ applied: false, outcome: 'clips-content', frameCheck: { newlyClippedPixels: 120 } });
    expect(result.marks?.[0]?.frameCheck?.checkedPixels).toBeGreaterThan(120);
  });

  it('centres a 600px sweep product and preserves every native ink byte', () => {
    const source = markedPlate(), result = runMarked(source), t = result.operations.transform;
    expect.soft((300 * t.scale + t.translateX) / 1000).toBeCloseTo(0.5, 2);
    expect.soft((300 * t.scale + t.translateY) / 1000).toBeCloseTo(0.5, 2);
    let differing = 0;
    for (let y = 550; y < 580; y++) for (let x = 470; x < 580; x++) {
      const from = (y * 600 + x) * 4, to = ((y + 400) * 1000 + x + 400) * 4;
      if (Math.min(...source.rgba.subarray(from, from + 3)) <= 220 && !source.rgba.subarray(from, from + 4).every((v, c) => v === result.image!.rgba[to + c])) differing++;
    }
    expect(differing).toBe(0);
  });

  it('keeps touching-mark PNG bytes while requiring review', () => {
    const source = markedPlate(true), matte = cutout(source), m = measure(source, matte);
    const baseline = correct(source, setTarget([m, m]), { width: 1000, height: 1000, margin: 0.1 }, matte, m);
    const result = runMarked(source);
    expect(pngHash(result)).toBe(pngHash(baseline));
    expect(result.withheld).toContain('vendor mark touches product: kept in frame for review');
  });

  it('refuses native overlap without shifting the product', () => {
    const result = runMarked(markedPlate(), { width: 300, height: 300, margin: 0.025 });
    expect(result.withheld).toContain('vendor mark cannot stay at source scale: overlaps-product');
    const t = result.operations.transform;
    expect(300 * t.scale + t.translateX).toBe(150);
    expect(300 * t.scale + t.translateY).toBe(150);
  });

  it('refuses full-frame resampling', () => {
    const source = markedPlate(), matte = { ...cutout(source), usable: false, boundsUsable: false, sweep: null };
    expect(runMarked(source, { width: 1000, height: 1000, margin: 0.1 }, matte).withheld)
      .toContain('vendor mark cannot stay at source scale: full-frame-resample');
  });

  it('refuses a mark that cannot fit without resizing it', () => {
    expect(runMarked(markedPlate(), { width: 100, height: 100, margin: 0.1 }).withheld)
      .toContain('vendor mark cannot stay at source scale: does-not-fit');
  });
});

describe('vendor mark neighbourhood and native-layer guards', () => {
  it('detects detached marks only when the cohort has a learned set', async () => {
    const { detectConsistencyMarks } = await import('./consistencyMarks');
    const source = markedPlate();
    expect(detectConsistencyMarks(source)).toEqual([]);
    const marks = detectConsistencyMarks(source, { templates: [], photos: 3 });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ provenance: 'detached', corner: 'bottom-right' });
    const result = correct(source, setTarget([]), { width: 1000, height: 1000, margin: 0.1 }, undefined, undefined, undefined, undefined, marks);
    expect(result.marks?.map(mark => mark.outcome)).toEqual(['placed']);
  });

  it('protects small pieces, thin connections and pale closed interiors before erasure', async () => {
    const { prepareConsistencyMarks } = await import('./consistencyMarks');
    for (const kind of ['small-piece', 'thin-connection', 'closed-interior']) {
      const source = markedPlate(), matte = cutout(source), before = source.rgba.slice();
      const support = (matte.sweep?.closedSubject ?? matte.alpha).slice();
      if (kind === 'small-piece') support[549 * 600 + 500] = 255;
      if (kind === 'thin-connection') for (let x = 465; x < 475; x++) support[550 * 600 + x] = 255;
      if (kind === 'closed-interior') for (let y = 540; y < 570; y++) for (let x = 450; x < 480; x++) support[y * 600 + x] = 255;
      const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], support);
      expect(prepared.admitted, kind).toBe(false);
      expect(prepared.evidence[0]?.reason).toBe('vendor mark touches product: kept in frame for review');
      expect(source.rgba).toEqual(before);
    }
  });

  it('keeps source and matte storage unchanged on admitted rendering', () => {
    const source = markedPlate(), matte = cutout(source), before = source.rgba.slice(), alpha = matte.alpha.slice();
    const result = runMarked(source, undefined, matte);
    expect(result.marks?.[0]?.outcome).toBe('placed');
    expect(source.rgba).toEqual(before);
    expect(matte.alpha).toEqual(alpha);
  });

  it('retains pale antialias ink and enclosed light details in all four corners', async () => {
    const { extractNativeMarkLayer, planConsistencyMarks, prepareConsistencyMarks, pasteConsistencyMarks } = await import('./consistencyMarks');
    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const width = 100, height = 100, rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
      for (let i = 0; i < width * height; i++) rgba.set([240, 240, 240, 255], i * 4);
      for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) { alpha[y * width + x] = 255; rgba.set([60, 60, 60, 255], (y * width + x) * 4); }
      const box = { x: corner.endsWith('right') ? 80 : 5, y: corner.startsWith('bottom') ? 85 : 5, width: 15, height: 10 };
      for (let y = 1; y < 9; y++) for (let x = 1; x < 14; x++) {
        const ink = y === 1 || y === 8 || x === 1 || x === 13;
        rgba.set(ink ? [236, 236, 236, 255] : [240, 240, 240, 255], ((box.y + y) * width + box.x + x) * 4);
        alpha[(box.y + y) * width + box.x + x] = 255;
      }
      const source = { width, height, rgba }, mark = { box, corner, backgroundRgb: [240, 240, 240] as const, provenance: 'detached' as const };
      const layer = extractNativeMarkLayer(source, mark);
      expect(layer[(2 * box.width + 2) * 4]).toBe(240);
      expect(layer[(2 * box.width + 2) * 4 + 3]).toBe(255);
      expect(layer[3]).toBe(0);
      const prepared = prepareConsistencyMarks(source, alpha, [mark]);
      expect(prepared.admitted).toBe(true);
      expect(planConsistencyMarks(prepared, { scale: 1, translateX: 50, translateY: 50, canvas: { width: 200, height: 200 }, mode: 'centre', placedBox: { left: 90, top: 90, right: 110, bottom: 110 } }, false)).toBe(true);
      const output = new Uint8Array(200 * 200 * 4).fill(255), target = prepared.evidence[0]!.targetBox!;
      pasteConsistencyMarks(output, 200, prepared);
      for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) {
        const i = (y * 200 + x) * 4;
        if (x >= target.x + 1 && x < target.x + 14 && y >= target.y + 1 && y < target.y + 9) {
          const sourceI = ((box.y + y - target.y) * 100 + box.x + x - target.x) * 4;
          expect(output.subarray(i, i + 4)).toEqual(rgba.subarray(sourceI, sourceI + 4));
        } else expect(output.subarray(i, i + 4)).toEqual(new Uint8Array([255, 255, 255, 255]));
      }
    }
  });

  it('keeps full-frame decisions for border-touch sweeps and uncropped bounds', () => {
    const source = markedPlate(), original = cutout(source);
    expect(original.sweep).toBeTruthy();
    for (const matte of [
      { ...original, sweep: { ...original.sweep!, touchesBorder: true } },
      { ...original, sweep: null, usable: false, boundsUsable: true },
    ]) {
      const result = runMarked(source, { width: 300, height: 1000, margin: 0.4 }, matte);
      expect(result.withheld).toContain('vendor mark cannot stay at source scale: full-frame-resample');
    }
  });
});


it('does not mistake compressed backdrop noise or closed logo whitespace for product contact', async () => {
  const { prepareConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), matte = cutout(source);
  source.rgba.set([249, 250, 251, 255], (548 * source.width + 480) * 4);
  const closed = (matte.sweep?.closedSubject ?? matte.alpha).slice();
  for (let y = 550; y < 580; y++) closed.fill(255, y * 600 + 470, y * 600 + 580);
  const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], closed);
  expect(prepared.admitted).toBe(true);
});

it('protects translucent cutout parts and keeps all marks unplaced when one placement fails', async () => {
  const { prepareConsistencyMarks, planConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), matte = cutout(source), alpha = matte.alpha.slice();
  alpha[549 * 600 + 500] = 32;
  const protectedMark = prepareConsistencyMarks(source, alpha, [testMark], undefined, true);
  expect(protectedMark.admitted).toBe(false);
  expect(protectedMark.evidence[0]?.diagnostic).toBe('product-in-padding');
  const two = [{ ...testMark }, { ...testMark, corner: 'top-left' as const, box: { x: 10, y: 10, width: 30, height: 20 } }];
  for (let y = 10; y < 30; y++) for (let x = 10; x < 40; x++) source.rgba.set([50, 50, 50, 255], (y * 600 + x) * 4);
  const prepared = prepareConsistencyMarks(source, cutout(source).alpha, two);
  expect(prepared.admitted).toBe(true);
  expect(planConsistencyMarks(prepared, { scale: 0.1, translateX: 0, translateY: 0, canvas: { width: 100, height: 100 }, mode: 'centre', placedBox: { left: 18, top: 18, right: 42, bottom: 42 } }, false)).toBe(false);
  expect(prepared.evidence.every(mark => !mark.applied && mark.outcome !== 'placed' && mark.reason)).toBe(true);
});

it('carries antialias fringe from the removal ring and leaves destination shadows between ink intact', async () => {
  const { prepareConsistencyMarks, planConsistencyMarks, pasteConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), matte = cutout(source);
  source.rgba.set([245, 246, 247, 255], (549 * 600 + 480) * 4);
  const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], matte.sweep?.closedSubject);
  expect(prepared.admitted).toBe(true);
  expect(planConsistencyMarks(prepared, { scale: 1, translateX: 200, translateY: 200, canvas: { width: 1000, height: 1000 }, mode: 'centre', placedBox: { left: 380, top: 380, right: 620, bottom: 620 } }, false)).toBe(true);
  const rgba = new Uint8Array(1000 * 1000 * 4).fill(255);
  rgba.set([230, 230, 230, 255], (948 * 1000 + 880) * 4);
  pasteConsistencyMarks(rgba, 1000, prepared);
  expect(Array.from(rgba.subarray((949 * 1000 + 880) * 4, (949 * 1000 + 880) * 4 + 4))).toEqual([245, 246, 247, 255]);
  expect(Array.from(rgba.subarray((948 * 1000 + 880) * 4, (948 * 1000 + 880) * 4 + 4))).toEqual([230, 230, 230, 255]);
});


it('includes retained fringe in the eight-pixel destination product clearance', async () => {
  const { prepareConsistencyMarks, planConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), matte = cutout(source);
  source.rgba.set([245, 245, 245, 255], (560 * 600 + 469) * 4);
  const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], matte.sweep?.closedSubject);
  expect(prepared.admitted).toBe(true);
  expect(planConsistencyMarks(prepared, { scale: 1, translateX: 42, translateY: 270, canvas: { width: 600, height: 600 }, mode: 'centre', placedBox: { left: 222, top: 450, right: 462, bottom: 690 } }, false)).toBe(false);
  expect(prepared.evidence[0]?.outcome).toBe('overlaps-product');
});

it('protects an actual small coloured neighbour removed by sweep component cleanup', () => {
  const source = markedPlate();
  const i = 548 * 600 + 530;
  source.rgba.set([239, 255, 255, 255], i * 4);
  const matte = cutout(source);
  expect(matte.sweep?.rawSubject?.[i]).toBe(255);
  expect(matte.sweep?.closedSubject?.[i]).toBe(0);
  const result = runMarked(source, undefined, matte);
  expect(result.withheld).toContain('vendor mark touches product: kept in frame for review');
  const m = measure(source, matte);
  expect(pngHash(result)).toBe(pngHash(correct(source, setTarget([m, m]), { width: 1000, height: 1000, margin: 0.1 }, matte, m)));
});

it('refuses a local backdrop mismatch that would paste an opaque rectangle', async () => {
  const { prepareConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), matte = cutout(source);
  const mark = { ...testMark, backgroundRgb: [250, 250, 250] as const };
  const result = prepareConsistencyMarks(source, matte.alpha, [mark], matte.sweep?.closedSubject);
  expect(result.admitted).toBe(false);
  expect(result.evidence[0]?.diagnostic).toBe('unresolved-exterior-fill');
});

it('refuses an almost-full backdrop plate and a diagonal neighbour whose bounds only cross the corner', async () => {
  const { prepareConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate(), mark = { ...testMark, backgroundRgb: [250, 250, 250] as const };
  for (let y = 548; y < 582; y++) source.rgba.set([250, 250, 250, 255], (y * 600 + 468) * 4);
  const matte = cutout(source);
  expect(prepareConsistencyMarks(source, matte.alpha, [mark], matte.sweep?.closedSubject).evidence[0]?.diagnostic).toBe('unresolved-exterior-fill');
  const neighbour = markedPlate();
  for (let y = 550; y < 555; y++) for (let x = 470; x < 475; x++) neighbour.rgba.set([255, 255, 255, 255], (y * 600 + x) * 4);
  for (const [x, y] of [[469, 550], [470, 549]]) neighbour.rgba.set([239, 255, 255, 255], (y! * 600 + x!) * 4);
  expect(runMarked(neighbour).marks?.[0]?.diagnostic).toBe('unexplained-component-in-padding');
});

it('allows real frame-clipped mark fringe when an exterior fill remains', async () => {
  const { prepareConsistencyMarks } = await import('./consistencyMarks');
  const source = markedPlate();
  for (let y = 550; y < 580; y++) for (let x = 470; x < 580; x++) source.rgba.set([255, 255, 255, 255], (y * 600 + x) * 4);
  const mark = { ...testMark, box: { x: 490, y: 570, width: 110, height: 30 } };
  for (let y = 570; y < 600; y++) for (let x = 490; x < 600; x++) source.rgba.set([50, 50, 50, 255], (y * 600 + x) * 4);
  source.rgba.set([251, 251, 251, 255], (575 * 600 + 488) * 4);
  source.rgba.set([251, 251, 251, 255], (575 * 600 + 489) * 4);
  const matte = cutout(source);
  expect(prepareConsistencyMarks(source, matte.alpha, [mark], matte.sweep?.closedSubject, matte.usable, matte.sweep?.rawSubject).admitted).toBe(true);
});


describe('non-mark foreground frame containment', () => {
  it('checks every edge, fractional clipping, partial baseline visibility and low-alpha content', async () => {
    const { checkConsistencyFrame, prepareConsistencyMarks } = await import('./consistencyMarks');
    const source = markedPlate(), matte = cutout(source);
    const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], matte.sweep?.closedSubject, false, matte.sweep?.rawSubject);
    expect(prepared.admitted).toBe(true);
    const transform = (translateX = 0, translateY = 0) => ({ scale: 1, translateX, translateY,
      canvas: { width: 600, height: 600 }, mode: 'centre' as const, placedBox: { left: 180, top: 180, right: 420, bottom: 420 } });
    expect(checkConsistencyFrame(source, { alpha: matte.alpha, usable: true }, prepared, transform(), transform(), [255, 255, 255]))
      .toEqual({ checkedPixels: 0, newlyClippedPixels: 0, unchangedFrame: true });
    let reached = 0;
    for (const [x, y, tx, ty] of [[0, 300, -0.01, 0], [599, 300, 0.01, 0], [300, 0, 0, -0.01], [300, 599, 0, 0.01]]) {
      const alpha = new Uint8Array(600 * 600); alpha[y! * 600 + x!] = 1;
      const evidence = checkConsistencyFrame(source, { alpha, usable: true }, prepared, transform(), transform(tx, ty), [255, 255, 255]);
      expect(evidence).toEqual({ checkedPixels: 1, newlyClippedPixels: 1 }); reached++;
    }
    const alpha = new Uint8Array(600 * 600); alpha[300 * 600] = 255;
    expect(checkConsistencyFrame(source, { alpha, usable: true }, prepared, transform(-0.5), transform(-0.75), [255, 255, 255]))
      .toEqual({ checkedPixels: 1, newlyClippedPixels: 1 }); reached++;
    expect(checkConsistencyFrame(source, { alpha, usable: true }, prepared, transform(-1), transform(-2), [255, 255, 255]))
      .toEqual({ checkedPixels: 0, newlyClippedPixels: 0 }); reached++;
    expect(checkConsistencyFrame(source, { alpha, usable: true }, prepared, transform(-0.5), transform(-0.25), [255, 255, 255]))
      .toEqual({ checkedPixels: 1, newlyClippedPixels: 0 }); reached++;
    alpha.fill(0); alpha[550 * 600 + 470] = 255;
    expect(checkConsistencyFrame(source, { alpha, usable: true }, prepared, transform(), transform(200), [255, 255, 255]))
      .toEqual({ checkedPixels: 0, newlyClippedPixels: 0 }); reached++;
    expect(reached).toBe(8);
  });

  it('distinguishes uncleaned foreground from uncertain sweep field pixels', async () => {
    const { checkConsistencyFrame, prepareConsistencyMarks } = await import('./consistencyMarks');
    const source = markedPlate(), matte = cutout(source);
    const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], matte.sweep?.closedSubject, false, matte.sweep?.rawSubject);
    const alpha = new Uint8Array(600 * 600), rawSubject = alpha.slice(); alpha[300 * 600 + 599] = 64;
    const before = { scale: 1, translateX: 0, translateY: 0, canvas: { width: 600, height: 600 }, mode: 'centre' as const,
      placedBox: { left: 180, top: 180, right: 420, bottom: 420 } };
    const sweep = { alpha, usable: false, sweep: { rawSubject } }, after = { ...before, translateX: 0.01 };
    expect(checkConsistencyFrame(source, sweep, prepared, before, after, [255, 255, 255]))
      .toEqual({ checkedPixels: 0, newlyClippedPixels: 0 });
    rawSubject[300 * 600 + 599] = 255;
    expect(checkConsistencyFrame(source, sweep, prepared, before, after, [255, 255, 255]))
      .toEqual({ checkedPixels: 1, newlyClippedPixels: 1 });
  });

  it('protects retained bounds-route content even when the cleaned alpha omits it', async () => {
    const { checkConsistencyFrame, prepareConsistencyMarks } = await import('./consistencyMarks');
    const source = markedPlate(), matte = cutout(source);
    const prepared = prepareConsistencyMarks(source, matte.alpha, [testMark], matte.sweep?.closedSubject, false, matte.sweep?.rawSubject);
    source.rgba.set([200, 200, 200, 255], (300 * 600 + 599) * 4);
    const before = { scale: 1, translateX: 0, translateY: 0, canvas: { width: 600, height: 600 }, mode: 'centre' as const,
      placedBox: { left: 180, top: 180, right: 420, bottom: 420 } };
    const result = checkConsistencyFrame(source, { alpha: new Uint8Array(600 * 600), usable: false }, prepared, before,
      { ...before, translateX: 0.01 }, [255, 255, 255]);
    expect(result.checkedPixels).toBe(57601);
    expect(result.newlyClippedPixels).toBe(1);
  });
});

describe('catalogue --keep-tone', () => {
  it('leaves every solid product pixel as it was on a gray sweep, whatever the peers ask for', () => {
    // A mid-gray backdrop, a soft cast shadow that the sweep counts as product, and a crisp pale gray product.
    const size = 200, rgba = new Uint8Array(size * size * 4).fill(255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const inside = x >= 70 && x < 130 && y >= 60 && y < 130;
      const shade = 38 * Math.exp(-(((x - 100) / 45) ** 2) - ((y - 135) / 16) ** 2);
      rgba.set(inside ? [150, 150, 152] : [210 - shade, 210 - shade, 212 - shade], (y * size + x) * 4);
    }
    const source: DecodedSource = { width: size, height: size, rgba, orientation: 1, format: 'png', alphaInput: false };
    const target = { ...setTarget([]), exposure: 0.9, images: 3 };
    const render = (keepTone: boolean) => correct(source, target, { width: 200, height: 200, margin: 0.1 }, cutout(source), undefined, undefined, undefined, [], keepTone);
    const kept = render(true), { translateX, translateY, scale } = kept.operations.transform;
    expect(kept.operations).toMatchObject({ mode: 'plain-background', exposureEv: 0 });
    const at = (x: number, y: number) => [...kept.image!.rgba.slice((Math.round(y * scale + translateY) * 200 + Math.round(x * scale + translateX)) * 4).slice(0, 3)];
    for (const [x, y] of [[80, 70], [100, 95], [120, 120], [100, 122]] as const) expect(at(x, y)).toEqual([150, 150, 152]);
    // On a gray backdrop the switch cannot prove that no pale part went white, so a person is asked to look.
    expect(kept.status).toBe('corrected-partly');
    expect(kept.withheld).toContain(KEEP_TONE_UNSURE_REASON);
    // The shadow still fades into the white backdrop instead of keeping its gray outline.
    expect(at(100, 152)[0]).toBeGreaterThan(rgba[(152 * size + 100) * 4]! + 20);
  });
});
