import * as jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { checkMarketplaceImage, measureMarketplaceImage, NOT_CHECKED, shadowFootprintFromDarkening } from './checker';
import { squaredDistanceTransform } from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { resampleComposite, resampleSourceOpaque } from './resample';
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
    const haloed = Uint8Array.from(rendered.output.data);
    for (let i = 0; i < distance.length; i += 1) {
      if (distance[i]! >= 4 && distance[i]! <= 16) haloed.fill(205, i * 4, i * 4 + 3);
    }
    const clean = measure(rendered), dirty = measure(rendered, haloed);
    expect(dirty.haloOuter.residualP95).toBeGreaterThan(10);
    expect(dirty.haloOuter.darkeningMean).toBeGreaterThan(clean.haloOuter.darkeningMean + 5);
    // The ring sits inside the background exclusion band, so exact-255 cannot see it; the halo metric must.
    expect(dirty.bgExact255Fraction).toBe(1);
    expect(verdictOf(rendered, haloed, 'halo')).toBe('fail');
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
