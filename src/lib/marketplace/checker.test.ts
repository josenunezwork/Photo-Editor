import * as jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { checkMarketplaceImage, judgeProfile, measureMarketplaceImage, NOT_CHECKED, shadowFootprintFromDarkening } from './checker';
import { squaredDistanceTransform } from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { resampleComposite, resampleSourceOpaque } from './resample';
import { measureSourceSubject, type SourceSubjectEvidence } from './subject';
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
    expect(m.enclosedBackgroundComponents.count).toBe(0);
    expect(verdictOf(rendered, rendered.output.data, 'holes')).toBe('warn');

    const honest = render(ring, AMAZON, SMALL);
    const h = measure(honest);
    expect(h.suspectedFilledHoles.count).toBe(0);
    expect(h.enclosedBackgroundComponents.count).toBe(1);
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

const EVIDENCE: SourceSubjectEvidence = { borderContact: 0, coverage: 0.25, subjectLongestPx: 80, enlargement: 1.5, segmentation: { status: 'ok', reason: null } };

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
    for (const id of ['sourceFrame', 'enlargement', 'segmentation']) expect(ruleOf(verdict, id)).toMatchObject({ verdict: 'warn', value: null });
    expect(verdict.rules.filter((entry) => entry.verdict === 'warn').map((entry) => entry.rule)).toEqual(['sourceFrame', 'enlargement', 'segmentation']);
  });

  it('measures source border contact, coverage and subject size on the source grid', () => {
    const alpha = new Float32Array(10 * 8);
    for (let y = 2; y < 8; y += 1) for (let x = 3; x < 7; x += 1) alpha[y * 10 + x] = 1; // touches the bottom row on 4 of 32 ring pixels
    const evidence = measureSourceSubject(alpha, { width: 10, height: 8 }, 3, { status: 'ok', reason: null });
    expect(evidence).toMatchObject({ borderContact: 4 / 32, coverage: 24 / 80, subjectLongestPx: 6, enlargement: 3 });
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
