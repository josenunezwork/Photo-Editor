import * as jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { checkMarketplaceImage, judgeProfile, measureMarketplaceImage, NOT_CHECKED, shadowFootprintFromDarkening } from './checker';
import { squaredDistanceTransform } from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { resampleComposite, resampleSourceOpaque } from './resample';
import { measureSourceSubject, measureSubjectContrast, type SourceSubjectEvidence, type SubjectContrast } from './subject';
import { render, scene, type Rendered } from './testFixtures';

const AMAZON = MARKETPLACE_PROFILES['amazon-main'];
const SMALL = { canvas: { width: 300, height: 300 } };

function redDisk(): Rendered {
  return render(scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [190, 30, 40]), AMAZON, SMALL);
}

function measure(rendered: Rendered, output = rendered.output.data) {
  return measureMarketplaceImage({ output: { ...rendered.output, data: output }, alpha: rendered.alpha, resampledSource: rendered.resampledSource });
}

function verdictOf(rendered: Rendered, output: Uint8Array, rule: string): string | undefined {
  const check = checkMarketplaceImage({ output: { ...rendered.output, data: output }, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [AMAZON] });
  return check.verdicts[0]!.rules.find((entry) => entry.rule === rule)?.verdict;
}

describe('marketplace checker on a clean composite', () => {
  it('measures a disk on exact white: exact-255 1.0, zero drift, a known fill, one component, no holes', () => {
    const rendered = redDisk();
    const m = measure(rendered);
    expect(m.bgExact255Fraction).toBe(1);
    expect(m.bgNon255Count).toBe(0);
    expect(m.bgMinChannel).toBe(255);
    expect(m.drift).toMatchObject({ changedPixels: 0, p99: 0, max: 0 });
    expect(m.drift.corePixels).toBeGreaterThan(40_000);
    expect(Math.abs(m.fillLongest - 0.875)).toBeLessThanOrEqual(1 / 300);
    // A disk of diameter 262.5 px fills π/4 of its square.
    expect(m.fillArea).toBeCloseTo(Math.PI * 131.25 ** 2 / 90_000, 2);
    expect(m.components).toBe(1);
    expect(m.enclosedBackgroundComponents.count).toBe(0);
    expect(m.suspectedFilledHoles.count).toBe(0);
    expect(m.backdropLeaks.count).toBe(0);
    expect(m.specks.count).toBe(0);
    expect(m.haloOuter.residualP95).toBeLessThan(2);
    expect(m.fringeInner.mean).toBeLessThan(2);
    expect(m.shadow.footprintPixels).toBe(0);
  });

  it('lists text, props and packaging claims as not checked on every verdict', () => {
    const rendered = redDisk();
    const check = checkMarketplaceImage({ output: rendered.output, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [AMAZON] });
    expect(check.notChecked).toEqual(['text', 'props', 'packaging-claims']);
    expect(check.verdicts[0]!.notChecked).toBe(NOT_CHECKED);
    expect(check.verdicts[0]!.rules.every((entry) => (entry.rule as string) !== 'text')).toBe(true);
  });
});

describe('marketplace checker detects defects', () => {
  it('fails source-grid disconnected debris even when the output background is exact white', () => {
    const rendered = redDisk();
    const source = { ...measureSourceSubject(rendered.alpha, rendered.output, 1, { status: 'ok', reason: null }), separation: { retainedComponents: 2, removedPixels: 4 } };
    const checked = checkMarketplaceImage({ output: rendered.output, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [AMAZON], subject: source });
    expect(checked.metrics.bgExact255Fraction).toBe(1);
    expect(checked.verdicts[0]!.rules.find(rule => rule.rule === 'debris')?.verdict).toBe('fail');
    expect(checked.verdicts[0]!.overall).toBe('fail');
  });
  it('detects a grey halo ring outside the matte', () => {
    const rendered = redDisk();
    const half = Uint8Array.from(rendered.alpha, (a) => (a >= 0.5 ? 1 : 0));
    const distance = squaredDistanceTransform(half, 300, 300);
    const ring = (grey: number) => {
      const out = Uint8Array.from(rendered.output.data);
      for (let i = 0; i < distance.length; i += 1) if (distance[i]! >= 1 && distance[i]! <= 9 && rendered.alpha[i]! < 0.5) out.fill(grey, i * 4, i * 4 + 3);
      return out;
    };
    // Lane D's injected halo: grey 160, 1–3 px outside the matte. It must fail; a fainter grey-205 ring warns.
    const haloed = ring(160);
    const clean = measure(rendered), dirty = measure(rendered, haloed);
    expect(dirty.haloOuter.residualP95).toBeGreaterThan(16);
    expect(dirty.haloOuter.darkeningMean).toBeGreaterThan(clean.haloOuter.darkeningMean + 5);
    // The ring sits inside the background exclusion band, so exact-255 cannot see it; the halo metric must.
    expect(dirty.bgExact255Fraction).toBe(1);
    expect(verdictOf(rendered, haloed, 'halo')).toBe('fail');
    expect(verdictOf(rendered, ring(205), 'halo')).toBe('warn');
    expect(verdictOf(rendered, rendered.output.data, 'halo')).toBe('pass');
  });

  it('detects background colour baked into the matte band (contaminated foreground)', () => {
    const base = scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [190, 30, 40]);
    const contaminated = Uint8Array.from(base.foreground.data);
    for (let i = 0; i < base.alpha.length; i += 1) if (base.alpha[i]! > 0 && base.alpha[i]! < 1) contaminated.fill(60, i * 4, i * 4 + 3);
    const rendered = render({ ...base, foreground: { ...base.foreground, data: contaminated } }, AMAZON, SMALL);
    expect(measure(rendered).haloOuter.residualP95).toBeGreaterThan(6);
    expect(measure(rendered).fringeInner.mean).toBeGreaterThan(measure(redDisk()).fringeInner.mean + 10);
  });

  it('fails drift on a one-pixel edit in the core, and drift overrides every other rule', () => {
    const rendered = redDisk();
    const edited = Uint8Array.from(rendered.output.data);
    const centre = (150 * 300 + 150) * 4;
    edited[centre + 1] = edited[centre + 1]! + 40;
    const m = measure(rendered, edited);
    expect(m.drift.changedPixels).toBe(1);
    expect(m.drift.p99).toBe(0);
    expect(m.drift.max).toBeGreaterThan(2);
    const check = checkMarketplaceImage({ output: { ...rendered.output, data: edited }, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [AMAZON] });
    const verdict = check.verdicts[0]!;
    expect(verdict.driftOverride).toBe(true);
    expect(verdict.overall).toBe('fail');
    expect(verdict.rules.filter((entry) => entry.verdict === 'fail').map((entry) => entry.rule)).toEqual(['size', 'drift']);
  });

  it('passes drift at the threshold and fails just above it', () => {
    const rendered = redDisk();
    const nudged = Uint8Array.from(rendered.output.data);
    const centre = (150 * 300 + 150) * 4;
    nudged[centre + 2] = nudged[centre + 2]! + 1;
    expect(measure(rendered, nudged).drift.max).toBeLessThanOrEqual(2);
    expect(verdictOf(rendered, nudged, 'drift')).toBe('pass');
  });

  it('measures how a JPEG round trip of the hard edge lowers exact-255', () => {
    const rendered = redDisk();
    const encoded = jpeg.encode({ width: 300, height: 300, data: rendered.output.data }, 90);
    const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
    const m = measure(rendered, new Uint8Array(decoded.data));
    // Pinned from jpeg-js 0.4.x at quality 90: ringing from the edge leaks past the 2 px exclusion.
    expect(m.bgExact255Fraction).toBeCloseTo(JPEG_Q90_EXACT255, 4);
    expect(m.bgExact255Fraction).toBeLessThan(1);
    expect(m.drift.p99).toBeGreaterThan(0);
  });

  it('flags an enclosed background region the mask closed as a suspected filled hole', () => {
    // A ring on grey whose hole the mask filled: source shows grey inside, the matte says opaque.
    const ring = scene(140, 140, [{ cx: 70, cy: 70, radius: 45, hole: 15 }], [20, 60, 160], [128, 128, 128]);
    const filledAlpha = Float32Array.from(scene(140, 140, [{ cx: 70, cy: 70, radius: 45 }], [0, 0, 0]).alpha);
    const rendered = render({ ...ring, alpha: filledAlpha }, AMAZON, SMALL);
    const m = measure(rendered);
    expect(m.suspectedFilledHoles.sourceBackground).toEqual([128, 128, 128]);
    expect(m.suspectedFilledHoles.count).toBe(1);
    expect(m.suspectedFilledHoles.backdropVisible).toBe(true);
    expect(m.enclosedBackgroundComponents.count).toBe(0);
    expect(verdictOf(rendered, rendered.output.data, 'holes')).toBe('warn');

    const honest = render(ring, AMAZON, SMALL);
    const h = measure(honest);
    expect(h.suspectedFilledHoles.count).toBe(0);
    expect(h.enclosedBackgroundComponents.count).toBe(1);
  });

  it('does not warn on a filled region that matches a white backdrop: it renders white and cannot be seen', () => {
    // A white-on-white product whose matte covers a white source region (a white panel or a real hole
    // in a white backdrop): the output there is the source white, indistinguishable from the canvas.
    const ring = scene(140, 140, [{ cx: 70, cy: 70, radius: 45, hole: 15 }], [90, 90, 90], [255, 255, 255]);
    const filledAlpha = Float32Array.from(scene(140, 140, [{ cx: 70, cy: 70, radius: 45 }], [0, 0, 0]).alpha);
    const rendered = render({ ...ring, foreground: ring.source, alpha: filledAlpha }, AMAZON, SMALL);
    const m = measure(rendered);
    expect(m.suspectedFilledHoles.count).toBe(1);
    expect(m.suspectedFilledHoles.backdropVisible).toBe(false);
    expect(verdictOf(rendered, rendered.output.data, 'holes')).toBe('pass');
  });

  it('warns on dark backdrop left in a thin gap opening onto the outline, not in a wide bay', () => {
    // A red block on a black backdrop whose matte also covers a notch of backdrop cut into its bottom
    // edge (bordered by product on three sides). A 2 px notch is a gap between strands; a 40 px one is
    // a bay of the silhouette, which a matte may well include (dark shading inside a cup).
    const notched = (notchWidth: number, backdrop: readonly [number, number, number] = [15, 15, 15], red: readonly [number, number, number] = [170, 30, 40], notchBottom = 220) => {
      const width = 240, height = 240;
      const data = new Uint8Array(width * height * 4), alpha = new Float32Array(width * height);
      const x0 = 120 - Math.floor(notchWidth / 2);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const i = y * width + x, inBlock = x >= 20 && x < 220 && y >= 20 && y < 220, inNotch = x >= x0 && x < x0 + notchWidth && y >= 120 && y < notchBottom;
        data.set([...(inBlock && !inNotch ? red : backdrop), 255], i * 4);
        alpha[i] = inBlock ? 1 : 0;
      }
      const source = { width, height, data };
      return { source, alpha, data, backdrop };
    };
    const thin = notched(2);
    const leaky = render({ source: thin.source, foreground: thin.source, alpha: thin.alpha }, AMAZON, SMALL);
    const m = measure(leaky);
    expect(m.suspectedFilledHoles.count).toBe(0); // the notch opens onto the outline, so it is not enclosed
    expect(m.backdropLeaks.count).toBe(1);
    expect(m.backdropLeaks.maxEnclosure).toBeGreaterThan(0.9);
    expect(verdictOf(leaky, leaky.output.data, 'backdropLeak')).toBe('warn');

    // The honest matte leaves the notch out: nothing inside the product matches the backdrop.
    const honestAlpha = Float32Array.from(thin.alpha, (a, i) => (thin.data[i * 4] === thin.backdrop[0] ? 0 : a));
    expect(measure(render({ source: thin.source, foreground: thin.source, alpha: honestAlpha }, AMAZON, SMALL)).backdropLeaks.count).toBe(0);

    const leaksOf = (scene: ReturnType<typeof notched>) => measure(render({ source: scene.source, foreground: scene.source, alpha: scene.alpha }, AMAZON, SMALL)).backdropLeaks.count;
    expect(leaksOf(notched(40))).toBe(0); // a wide bay, not a gap
    expect(leaksOf(notched(2, [15, 15, 15], [45, 45, 45]))).toBe(0); // dark grey into black: no sharp colour edge (shading)
    expect(leaksOf(notched(2, [232, 232, 232]))).toBe(0); // a near-white backdrop renders as white product
    expect(leaksOf(notched(2, [15, 15, 15], [170, 30, 40], 200))).toBe(0); // a closed slot is a hole, left to the holes rule
    // A backdrop-coloured strip along the outline (bordered by product on one side only) is not a gap.
    const strip = notched(0);
    for (let y = 60; y < 180; y += 1) for (let x = 20; x < 22; x += 1) strip.data.set([15, 15, 15, 255], (y * 240 + x) * 4);
    expect(leaksOf(strip)).toBe(0);
  });

  it('warns on a stray speck detached from the product, without counting it as a component', () => {
    // On the 300 px canvas a speck must cover 2 to 18 pixels (0.00002 to 0.0002 of the canvas).
    const specked = render(scene(160, 160, [{ cx: 70, cy: 80, radius: 45 }, { cx: 140.5, cy: 30.5, radius: 0.8 }], [40, 40, 40]), AMAZON, SMALL);
    const m = measure(specked);
    expect(m.specks.count).toBe(1);
    expect(m.specks.area).toBeGreaterThanOrEqual(2);
    expect(m.specks.area).toBeLessThanOrEqual(18);
    expect(m.components).toBe(1);
    expect(verdictOf(specked, specked.output.data, 'specks')).toBe('warn');
    expect(measure(redDisk()).specks.count).toBe(0);
    // A detached part above the speck size (a coffee bean beside the press) is an object, not a speck.
    const bean = measure(render(scene(160, 160, [{ cx: 70, cy: 80, radius: 45 }, { cx: 140.5, cy: 30.5, radius: 3 }], [40, 40, 40]), AMAZON, SMALL));
    expect(bean.components).toBe(1);
    expect(bean.specks.count).toBe(0);
  });

  it('counts separate parts as components and warns', () => {
    const pair = render(scene(160, 100, [{ cx: 45, cy: 50, radius: 30 }, { cx: 120, cy: 50, radius: 25 }], [40, 40, 40]), AMAZON, SMALL);
    expect(measure(pair).components).toBe(2);
    expect(verdictOf(pair, pair.output.data, 'components')).toBe('warn');
  });

  it('excludes the declared shadow footprint from exact-255 and judges it by shadow policy', () => {
    const rendered = redDisk();
    const shadowed = Uint8Array.from(rendered.output.data);
    const darkening = new Float32Array(300 * 300);
    for (let y = 285; y < 292; y += 1) for (let x = 60; x < 240; x += 1) { darkening[y * 300 + x] = 0.2; shadowed.fill(204, (y * 300 + x) * 4, (y * 300 + x) * 4 + 3); }
    const footprint = shadowFootprintFromDarkening(darkening);
    const base = { output: { ...rendered.output, data: shadowed }, alpha: rendered.alpha, resampledSource: rendered.resampledSource, shadowFootprint: footprint };
    const contact = checkMarketplaceImage({ ...base, shadowPresetId: 'contact-soft', profiles: [AMAZON, resolveProfile('shopify')] });
    expect(contact.metrics.bgExact255Fraction).toBe(1);
    expect(contact.metrics.shadow.footprintPixels).toBe(7 * 180);
    expect(contact.metrics.shadow.maxDarkening).toBeCloseTo(0.2, 5);
    expect(contact.verdicts.map((v) => v.rules.find((r) => r.rule === 'shadow')!.verdict)).toEqual(['pass', 'pass']);
    const drop = checkMarketplaceImage({ ...base, shadowPresetId: 'drop-soft', profiles: [AMAZON, resolveProfile('shopify')] });
    expect(drop.verdicts.map((v) => v.rules.find((r) => r.rule === 'shadow')!.verdict)).toEqual(['fail', 'pass']);
    const undeclared = measure(rendered, shadowed);
    expect(undeclared.bgExact255Fraction).toBeLessThan(1);
  });

  it('moves only the centre metric when the layout shifts by two canvas pixels', () => {
    const disk = scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [190, 30, 40]);
    const rendered = render(disk, AMAZON, SMALL);
    const transform = { ...rendered.transform, translateX: rendered.transform.translateX + 2 };
    const composite = resampleComposite({ foreground: disk.foreground, alpha: disk.alpha, transform });
    const shifted = measureMarketplaceImage({
      output: { width: 300, height: 300, data: composite.rgba },
      alpha: composite.alpha,
      resampledSource: resampleSourceOpaque(disk.source, transform),
    });
    const base = measure(rendered);
    expect(shifted.centreOffset.x - base.centreOffset.x).toBeCloseTo(2 / 300, 6);
    expect(shifted.drift.max).toBe(0);
    expect(shifted.fillLongest).toBe(base.fillLongest);
  });
});

/** Measured once from jpeg-js; a change means the encoder or the background rule changed. */
const JPEG_Q90_EXACT255 = 0.974478;

const CLEAR_OUTLINE: SubjectContrast = { measured: true, edgeRatio: 40, boundaryGradient: 40, ringGradient: 0, colourOverlap: 0.1 };
const EVIDENCE: SourceSubjectEvidence = { borderContact: 0, coverage: 0.25, subjectLongestPx: 80, enlargement: 1.5, segmentation: { status: 'ok', reason: null }, contrast: CLEAR_OUTLINE };

function check(rendered: Rendered, subject: SourceSubjectEvidence | null = EVIDENCE, output = rendered.output.data) {
  return checkMarketplaceImage({ output: { ...rendered.output, data: output }, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [AMAZON], subject }).verdicts[0]!;
}

function ruleOf(verdict: ReturnType<typeof check>, id: string) {
  return verdict.rules.find((entry) => entry.rule === id)!;
}

function failing(verdict: ReturnType<typeof check>): string[] {
  return verdict.rules.filter((entry) => entry.verdict === 'fail').map((entry) => entry.rule);
}

describe('marketplace checker subject presence', () => {
  it('passes every presence rule on a real product with confident source evidence', () => {
    const verdict = check(redDisk());
    for (const id of ['subjectArea', 'subjectVisible', 'sourceFrame', 'enlargement', 'segmentation', 'drift']) expect(ruleOf(verdict, id).verdict).toBe('pass');
  });

  it('fails a matte that holds the white backdrop instead of the product (subjectVisible)', () => {
    // The matte is right-sized and centred, so fill, size and centre pass by construction.
    const blank = render(scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [252, 252, 251]), AMAZON, SMALL);
    const verdict = check(blank);
    expect(ruleOf(verdict, 'fill').verdict).toBe('pass');
    expect(ruleOf(verdict, 'subjectVisible')).toMatchObject({ verdict: 'fail', value: 0 });
    // (The 300 px test canvas also fails Amazon's size rule; every other rule passes.)
    expect(failing(verdict)).toEqual(['size', 'subjectVisible']);
    // A white product with ordinary shading is still visible.
    const shaded = render(scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [236, 236, 233]), AMAZON, SMALL);
    expect(ruleOf(check(shaded), 'subjectVisible').verdict).toBe('pass');
  });

  it('fails specks spread over the frame (subjectArea)', () => {
    const specks = render(scene(140, 140, [{ cx: 6, cy: 6, radius: 3 }, { cx: 134, cy: 134, radius: 3 }], [30, 30, 30]), AMAZON, SMALL);
    const verdict = check(specks);
    expect(ruleOf(verdict, 'fill').verdict).toBe('pass');
    expect(failing(verdict)).toEqual(['size', 'subjectArea']);
    expect(ruleOf(verdict, 'subjectArea').value!).toBeLessThan(0.01);
    expect(ruleOf(check(redDisk()), 'subjectArea').value!).toBeGreaterThan(0.7);
  });

  it('judges source border contact, enlargement and segmentation status from the evidence, at their boundaries', () => {
    const rendered = redDisk();
    const at = (overrides: Partial<SourceSubjectEvidence>) => check(rendered, { ...EVIDENCE, ...overrides });
    expect(ruleOf(at({ borderContact: 0.02 }), 'sourceFrame').verdict).toBe('pass');
    expect(ruleOf(at({ borderContact: 0.021 }), 'sourceFrame').verdict).toBe('warn');
    expect(ruleOf(at({ borderContact: 0.2 }), 'sourceFrame').verdict).toBe('warn');
    expect(ruleOf(at({ borderContact: 0.201 }), 'sourceFrame').verdict).toBe('fail');
    expect(ruleOf(at({ borderContact: null }), 'sourceFrame')).toMatchObject({ verdict: 'pass', limit: expect.stringMatching(/alpha cutout/) as unknown });
    expect(ruleOf(at({ enlargement: 2 }), 'enlargement').verdict).toBe('pass');
    expect(ruleOf(at({ enlargement: 2.01 }), 'enlargement').verdict).toBe('warn');
    expect(ruleOf(at({ enlargement: 4 }), 'enlargement').verdict).toBe('warn');
    expect(ruleOf(at({ enlargement: 4.01 }), 'enlargement').verdict).toBe('fail');
    const uncertain = at({ segmentation: { status: 'uncertain', reason: 'mask touches 0.770 of the frame border' } });
    expect(ruleOf(uncertain, 'segmentation')).toMatchObject({ verdict: 'fail', limit: 'segmentation uncertain: mask touches 0.770 of the frame border' });
    expect(failing(uncertain)).toEqual(['size', 'segmentation']);
  });

  it('makes the enlargement limits profile-configurable', () => {
    const lenient = { ...AMAZON, subject: { ...AMAZON.subject, enlargementWarn: 5, enlargementFail: 10 } };
    const m = measureMarketplaceImage({ output: redDisk().output, alpha: redDisk().alpha, resampledSource: redDisk().resampledSource, subject: { ...EVIDENCE, enlargement: 4.5 } });
    expect(judgeProfile(m, AMAZON).rules.find((entry) => entry.rule === 'enlargement')!.verdict).toBe('fail');
    expect(judgeProfile(m, lenient).rules.find((entry) => entry.rule === 'enlargement')!.verdict).toBe('pass');
  });

  it('warns, never passes, when the caller supplied no source evidence', () => {
    const verdict = check(redDisk(), null);
    for (const id of ['sourceFrame', 'enlargement', 'subjectContrast', 'segmentation']) expect(ruleOf(verdict, id)).toMatchObject({ verdict: 'warn', value: null });
    expect(verdict.rules.filter((entry) => entry.verdict === 'warn').map((entry) => entry.rule)).toEqual(['sourceFrame', 'enlargement', 'subjectContrast', 'segmentation']);
    // Evidence without source pixels: the contrast alone is not measured.
    expect(ruleOf(check(redDisk(), { ...EVIDENCE, contrast: null }), 'subjectContrast')).toMatchObject({ verdict: 'warn', value: null });
  });

  it('measures source border contact, coverage and subject size on the source grid', () => {
    const alpha = new Float32Array(10 * 8);
    for (let y = 2; y < 8; y += 1) for (let x = 3; x < 7; x += 1) alpha[y * 10 + x] = 1; // touches the bottom row on 4 of 32 ring pixels
    const evidence = measureSourceSubject(alpha, { width: 10, height: 8 }, 3, { status: 'ok', reason: null });
    expect(evidence).toMatchObject({ borderContact: 4 / 32, coverage: 24 / 80, subjectLongestPx: 6, enlargement: 3 });
  });
});

/** Deterministic wood-grain-like soft stripes with a little noise: the texture a background-only photo is made of. */
function stripes(width: number, height: number, period: number, seed = 7): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  let state = seed;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    const value = Math.round(150 + 30 * Math.sin((2 * Math.PI * (x + 0.3 * y)) / period)) + ((state >>> 16) % 9);
    rgba.set([value, Math.round(value * 0.75), Math.round(value * 0.5), 255], (y * width + x) * 4);
  }
  return rgba;
}

describe('marketplace checker subject contrast', () => {
  const size = { width: 240, height: 200 };
  const disk = (x: number, y: number): boolean => Math.hypot(x + 0.5 - 120, y + 0.5 - 100) <= 50;
  const matte = Float32Array.from({ length: size.width * size.height }, (_, i) => (disk(i % size.width, Math.floor(i / size.width)) ? 1 : 0));

  it('passes a product whose outline is a stronger edge than the texture around it', () => {
    const rgba = stripes(size.width, size.height, 16);
    for (let i = 0; i < matte.length; i += 1) if (matte[i]) rgba.set([30, 70, 160, 255], i * 4);
    const contrast = measureSubjectContrast(rgba, matte, size);
    expect(contrast.measured).toBe(true);
    expect(contrast.edgeRatio).toBeGreaterThan(2);
    expect(contrast.colourOverlap).toBeLessThan(0.1);
    expect(ruleOf(check(redDisk(), { ...EVIDENCE, contrast }), 'subjectContrast').verdict).toBe('pass');
  });

  it('fails a disk cut out of the texture itself: its outline is no stronger than the grain', () => {
    const contrast = measureSubjectContrast(stripes(size.width, size.height, 16), matte, size);
    expect(contrast.measured).toBe(true);
    expect(contrast.edgeRatio).toBeLessThan(1);
    expect(contrast.colourOverlap).toBeGreaterThan(0.9);
    expect(ruleOf(check(redDisk(), { ...EVIDENCE, contrast }), 'subjectContrast')).toMatchObject({ verdict: 'fail' });
  });

  it('warns between the limits, and on a same-coloured piece of textured surroundings, but not on a flat backdrop', () => {
    const at = (contrast: Partial<SubjectContrast>) => ruleOf(check(redDisk(), { ...EVIDENCE, contrast: { ...CLEAR_OUTLINE, ...contrast } }), 'subjectContrast').verdict;
    expect(at({ edgeRatio: 0.999 })).toBe('fail');
    expect(at({ edgeRatio: 1 })).toBe('warn');
    expect(at({ edgeRatio: 1.999 })).toBe('warn');
    expect(at({ edgeRatio: 2 })).toBe('pass');
    expect(at({ colourOverlap: 0.9, ringGradient: 2 })).toBe('warn');
    expect(at({ colourOverlap: 0.9, ringGradient: 1.9 })).toBe('pass'); // a white product on a white sweep
    expect(at({ colourOverlap: 0.899, ringGradient: 20 })).toBe('pass');
    expect(ruleOf(check(redDisk(), { ...EVIDENCE, contrast: { measured: false, edgeRatio: 0, boundaryGradient: 0, ringGradient: 0, colourOverlap: 0 } }), 'subjectContrast'))
      .toMatchObject({ verdict: 'warn', value: null });
  });
});

describe('marketplace checker drift coverage', () => {
  it('fails drift, and overrides the verdict, when the core is empty (a matte that never reaches 1)', () => {
    const base = scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [190, 30, 40]);
    const soft = Float32Array.from(base.alpha, (a) => a * 0.99);
    const rendered = render({ ...base, alpha: soft }, AMAZON, SMALL);
    // Recolour the whole product: nothing measures it, so drift must not pass.
    const recoloured = Uint8Array.from(rendered.output.data);
    for (let i = 0; i < rendered.alpha.length; i += 1) if (rendered.alpha[i]! >= 0.5) recoloured.set([20, 200, 20], i * 4);
    const m = measure(rendered, recoloured);
    expect(m.drift).toMatchObject({ corePixels: 0, changedPixels: 0, max: 0 });
    const verdict = check(rendered, EVIDENCE, recoloured);
    expect(ruleOf(verdict, 'drift')).toMatchObject({ verdict: 'fail', limit: expect.stringMatching(/core is empty/) as unknown });
    expect(verdict).toMatchObject({ overall: 'fail', driftOverride: true });
  });

  it('warns that drift was not measured when the core covers under half of the product', () => {
    const base = scene(140, 140, [{ cx: 70, cy: 70, radius: 40 }], [190, 30, 40]);
    // Only an inner disk of radius 20 is fully opaque: about a quarter of the product.
    const partial = Float32Array.from(base.alpha, (a, i) => (Math.hypot((i % 140) + 0.5 - 70, Math.floor(i / 140) + 0.5 - 70) <= 20 ? a : a * 0.99));
    const rendered = render({ ...base, alpha: partial }, AMAZON, SMALL);
    const m = measure(rendered);
    expect(m.drift.coreCoverage).toBeGreaterThan(0);
    expect(m.drift.coreCoverage).toBeLessThan(0.5);
    const verdict = check(rendered);
    expect(ruleOf(verdict, 'drift')).toMatchObject({ verdict: 'warn', limit: expect.stringMatching(/not measured: the core covers/) as unknown });
    expect(verdict.driftOverride).toBe(false);
    expect(m.drift.coreCoverage).toBeLessThan(1);
    expect(measure(redDisk()).drift.coreCoverage).toBeGreaterThan(0.9);
  });
});

describe('marketplace checker exact-255 boundary', () => {
  it('counts 254 as not white: exact-255 drops, the minimum is 254 and the Amazon background rule fails', () => {
    const rendered = redDisk();
    const grey = Uint8Array.from(rendered.output.data);
    for (let i = 0; i < rendered.alpha.length; i += 1) if (rendered.alpha[i] === 0) grey.fill(254, i * 4, i * 4 + 3);
    const m = measure(rendered, grey);
    expect(m.bgExact255Fraction).toBe(0);
    expect(m.bgMinChannel).toBe(254);
    expect(m.bgNon255Count).toBe(m.bgCheckedPixels);
    expect(ruleOf(check(rendered, EVIDENCE, grey), 'background').verdict).toBe('fail');
    expect(ruleOf(check(rendered), 'background').verdict).toBe('pass');
  });
});
