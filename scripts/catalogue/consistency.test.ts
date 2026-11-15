import { describe, expect, it } from 'vitest';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { correct, findings, measure, setTarget, summarizeMeasurements, validatePolicy } from './consistency';

const policy = { width: 100, height: 80, margin: 0.1 };
function photo(background = [250, 244, 240], colour = [100, 60, 40], x0 = 15): DecodedSource {
  const width = 100, height = 80, rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([...background, 255], i * 4);
  for (let y = 20; y < 60; y++) for (let x = x0; x < x0 + 30; x++) rgba.set([...colour, 255], (y * width + x) * 4);
  return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
}
describe('catalogue source consistency and correction', () => {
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
    const source = photo(), m = measure(source), target = { ...setTarget([m, m]), exposure: m.exposure! + 1 };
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
  it('withholds uncertain cutouts and rejects unbounded target allocations', () => {
    const shadow = photo([255, 255, 255]);
    for (let y = 60; y < 66; y++) for (let x = 15; x < 45; x++) shadow.rgba.set([230, 230, 230, 255], (y * 100 + x) * 4);
    expect(correct(shadow, setTarget([measure(shadow)]), policy).image).toBeNull();
    const source = photo(); source.rgba.fill(255);
    const result = correct(source, { exposure: null, whiteBalance: null, images: 0 }, policy);
    expect(result.image).toBeNull(); expect(result.withheld.length).toBeGreaterThan(0);
    expect(() => validatePolicy({ width: 5000, height: 5000, margin: 0.1 })).toThrow();
    expect(() => validatePolicy({ width: 100, height: 100, margin: NaN })).toThrow();
  });
});
